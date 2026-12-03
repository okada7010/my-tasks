import { RepoError, type GitHubClient, type TasksSnapshot } from './github';
import type { Member } from './members';
import { applyOps, isOp, type Op, type Task } from './tasks';

export type SyncStatus = 'loading' | 'ready' | 'saving' | 'pending' | 'offline' | 'rate-limited' | 'unauthorized' | 'corrupt';

export type StoreState = {
  tasks: Task[];
  /** 読めなければ null */
  members: Member[] | null;
  status: SyncStatus;
  /** まだ保存できていない操作の数 */
  pendingCount: number;
  error: string | null;
  /** 読み込めていない／壊れている間は true（編集を受け付けない） */
  readOnly: boolean;
  /** 最後にサーバーと一致を確認した時刻（ms） */
  lastSyncAt: number | null;
};

/**
 * 未送信の操作を端末に残すキーの頭（後ろにタブの ID を付ける）。
 * タブごとに分けるのは、別のタブの保存で自分の分を消されないようにするため。
 */
export const PENDING_PREFIX = 'my-tasks:v2:pending:';
/** この時間 生存の記録が無いタブは、閉じられたものとして未送信データを引き継ぐ */
export const ORPHAN_MS = 5 * 60_000;
/** 生存を記録する間隔（裏に回ったタブはタイマーが1分ごとに間引かれるため、余裕をとる） */
const HEARTBEAT_MS = 30_000;

type PendingEntry = { repo: string; at: number; closed: boolean; ops: Op[] };

function newTabId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export const SAVE_IDLE_MS = 5000;
export const SAVE_MAX_MS = 20000;
const BACKOFF_START_MS = 5000;
const BACKOFF_MAX_MS = 60000;
const RATE_WAIT_START_MS = 60000;
const RATE_WAIT_MAX_MS = 600000;

/** 残りの通信回数に応じた問い合わせ間隔（回数はボードと分け合うため控えめにする） */
export function pollInterval(remaining: number | null): number {
  if (remaining === null || remaining >= 1500) return 60000;
  if (remaining >= 500) return 120000;
  return 300000;
}

/**
 * 画面に見せるデータ＝サーバーの内容＋未保存の操作。
 * 操作はまとめて保存し、他の端末の変更は定期的に取り込む（行動予定ボードの方式を簡略化）。
 */
export class TaskStore {
  private snapshot: TasksSnapshot | null = null;
  private members: Member[] | null = null;
  private queue: Op[] = [];
  private listeners = new Set<() => void>();
  private state: StoreState = { tasks: [], members: null, status: 'loading', pendingCount: 0, error: null, readOnly: true, lastSyncAt: null };
  private chain: Promise<unknown> = Promise.resolve();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private firstPendingAt: number | null = null;
  private saving = false;
  private visible = true;
  private stopped = false;
  private blocked: Extract<SyncStatus, 'offline' | 'rate-limited' | 'unauthorized' | 'corrupt'> | null = null;
  private retryAt: number | null = null;
  private backoff = BACKOFF_START_MS;
  private rateWait = RATE_WAIT_START_MS;
  private error: string | null = null;
  private lastSyncAt: number | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private readonly pendingKey: string;

  constructor(
    private client: GitHubClient,
    private device: string,
    private storage: Storage | null = null,
    /** データの置き場（owner/repo@branch）。別の置き場向けの未送信データを送らないため */
    private repoId = '',
    tabId: string = newTabId(),
  ) {
    this.pendingKey = PENDING_PREFIX + tabId;
    this.queue = this.readEntry(this.pendingKey)?.ops ?? [];
    if (this.queue.length > 0) this.firstPendingAt = Date.now();
  }

  /** ページを閉じるときに呼ぶ。未送信データを他のタブがすぐ引き継げるようにする */
  markClosed(): void {
    this.writePending(true);
  }

  /** ページが（戻る操作などで）再表示されたときに呼ぶ。閉じた印を取り消す */
  markOpen(): void {
    this.writePending(false);
  }

  getState = (): StoreState => this.state;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  async start(): Promise<void> {
    if (this.stopped) return;
    if (this.heartbeat === null) {
      this.heartbeat = setInterval(() => {
        if (this.queue.length > 0) this.writePending();
      }, HEARTBEAT_MS);
    }
    this.adoptOrphans();
    try {
      this.snapshot = await this.exclusive(() => this.client.loadTasks());
      this.lastSyncAt = Date.now();
      this.clearBlock();
      this.emit();
      await this.refreshMembers();
      this.schedulePoll();
      if (this.queue.length > 0) this.scheduleSave();
    } catch (e) {
      this.handleError(e);
      if (this.blocked === 'offline' || this.blocked === 'rate-limited') {
        this.startTimer = setTimeout(() => {
          this.startTimer = null;
          void this.start();
        }, this.waitMs());
      }
    }
  }

  stop(): void {
    this.stopped = true;
    for (const t of [this.saveTimer, this.pollTimer, this.startTimer]) if (t !== null) clearTimeout(t);
    this.saveTimer = this.pollTimer = this.startTimer = null;
    if (this.heartbeat !== null) clearInterval(this.heartbeat);
    this.heartbeat = null;
  }

  /** 操作を即座に画面へ反映し、保存待ちに入れる */
  dispatch(...ops: Op[]): void {
    if (ops.length === 0 || this.readOnly()) return;
    this.queue.push(...ops);
    this.writePending();
    if (this.firstPendingAt === null) this.firstPendingAt = Date.now();
    this.emit();
    this.scheduleSave();
  }

  /** 直ちに保存する（ページを閉じるときなど） */
  async flush(): Promise<void> {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    await this.save();
  }

  /** 画面が隠れている間は問い合わせを止める。戻ったらタスクとメンバーを読み直す */
  setVisible(v: boolean): void {
    if (this.visible === v) return;
    this.visible = v;
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    if (v && this.snapshot && !this.stopped) {
      void this.poll();
      void this.refreshMembers();
    }
  }

  // ---- 内部 ----

  /** 端末に残した1タブ分の未送信データを読む。壊れている・別の置き場向けなら null */
  private readEntry(key: string): PendingEntry | null {
    try {
      const raw = this.storage?.getItem(key);
      if (!raw) return null;
      const v = JSON.parse(raw) as Partial<PendingEntry> | null;
      if (
        typeof v !== 'object' || v === null || v.repo !== this.repoId || typeof v.at !== 'number' ||
        !Array.isArray(v.ops) || !v.ops.every(isOp)
      ) {
        return null;
      }
      return { repo: v.repo, at: v.at, closed: v.closed === true, ops: v.ops };
    } catch {
      return null;
    }
  }

  private removeKey(key: string): void {
    try {
      this.storage?.removeItem(key);
    } catch {
      // 消せなくても次回また確かめる
    }
  }

  /**
   * 閉じたタブ・応答のないタブが残した未送信データを引き継ぐ。
   * 開いているタブの分には手を出さない（二重に送ったり、消したりしないため）。
   * 壊れたもの・別の置き場向けのものは送らずに捨てる。
   */
  private adoptOrphans(): void {
    if (!this.storage) return;
    let keys: string[] = [];
    try {
      for (let i = 0; i < this.storage.length; i++) {
        const k = this.storage.key(i);
        if (k && k.startsWith(PENDING_PREFIX) && k !== this.pendingKey) keys.push(k);
      }
    } catch {
      keys = [];
    }
    let adopted = false;
    for (const key of keys) {
      const entry = this.readEntry(key);
      if (!entry) {
        this.removeKey(key);
        continue;
      }
      if (!entry.closed && Date.now() - entry.at < ORPHAN_MS) continue;
      this.queue.push(...entry.ops);
      this.removeKey(key);
      adopted = true;
    }
    if (adopted) {
      this.writePending();
      if (this.firstPendingAt === null) this.firstPendingAt = Date.now();
      this.emit();
      this.scheduleSave();
    }
  }

  private writePending(closed = false): void {
    try {
      if (this.queue.length === 0) this.storage?.removeItem(this.pendingKey);
      else {
        const entry: PendingEntry = { repo: this.repoId, at: Date.now(), closed, ops: this.queue };
        this.storage?.setItem(this.pendingKey, JSON.stringify(entry));
      }
    } catch {
      // 端末に残せなくても、画面と保存は続ける
    }
  }

  /** client への呼び出しを1つずつ順番に行う（保存と問い合わせを重ねない） */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async refreshMembers(): Promise<void> {
    try {
      this.members = await this.exclusive(() => this.client.loadMembers());
    } catch {
      // メンバーが読めなくてもタスクは使えるので、状態には出さない
      return;
    }
    this.emit();
  }

  private halted(): boolean {
    return this.blocked === 'unauthorized' || this.blocked === 'corrupt';
  }

  private readOnly(): boolean {
    return this.snapshot === null || this.blocked === 'corrupt';
  }

  private rateBlocked(): boolean {
    return this.blocked === 'rate-limited' && this.retryAt !== null && Date.now() < this.retryAt;
  }

  private waitMs(): number {
    if (this.blocked === 'rate-limited' && this.retryAt !== null) return Math.max(0, this.retryAt - Date.now()) + 50;
    return this.backoff;
  }

  private clearBlock(): void {
    this.blocked = null;
    this.retryAt = null;
    this.error = null;
    this.backoff = BACKOFF_START_MS;
    this.rateWait = RATE_WAIT_START_MS;
  }

  private handleError(e: unknown): void {
    const err = e instanceof RepoError ? e : new RepoError('network', e instanceof Error ? e.message : String(e));
    this.error = err.message;
    if (err.code === 'unauthorized' || err.code === 'not-found') this.blocked = 'unauthorized';
    else if (err.code === 'corrupt') this.blocked = 'corrupt';
    else if (err.code === 'rate-limited') {
      this.blocked = 'rate-limited';
      this.retryAt = Math.max(err.retryAt ?? 0, Date.now() + this.rateWait);
      this.rateWait = Math.min(this.rateWait * 2, RATE_WAIT_MAX_MS);
    } else {
      if (this.blocked === 'offline') this.backoff = Math.min(this.backoff * 2, BACKOFF_MAX_MS);
      this.blocked = 'offline';
    }
    this.emit();
  }

  private computeStatus(): SyncStatus {
    if (this.blocked) return this.blocked;
    if (!this.snapshot) return 'loading';
    if (this.saving) return 'saving';
    if (this.queue.length > 0) return 'pending';
    return 'ready';
  }

  private emit(): void {
    const base = this.snapshot ? this.snapshot.file.tasks : [];
    this.state = {
      tasks: this.snapshot ? applyOps(base, this.queue) : [],
      members: this.members,
      status: this.computeStatus(),
      pendingCount: this.queue.length,
      error: this.error,
      readOnly: this.readOnly(),
      lastSyncAt: this.lastSyncAt,
    };
    this.listeners.forEach((fn) => fn());
  }

  private scheduleSave(): void {
    if (this.stopped || this.halted() || !this.snapshot || this.queue.length === 0) return;
    if (this.saveTimer !== null) clearTimeout(this.saveTimer);
    const now = Date.now();
    let delay = SAVE_IDLE_MS;
    if (this.firstPendingAt !== null) delay = Math.min(delay, Math.max(0, this.firstPendingAt + SAVE_MAX_MS - now));
    if (this.blocked === 'rate-limited' || this.blocked === 'offline') delay = Math.max(delay, this.waitMs());
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.save();
    }, delay);
  }

  private async save(): Promise<void> {
    if (this.stopped || this.halted() || this.saving || !this.snapshot || this.queue.length === 0) return;
    if (this.rateBlocked()) {
      this.scheduleSave();
      return;
    }
    this.saving = true;
    this.emit();
    const batch = [...this.queue];
    try {
      this.snapshot = await this.exclusive(() =>
        this.client.writeTasks(this.snapshot!, (ts) => applyOps(ts, batch), `[${this.device}] タスクの更新 ${batch.length}件`),
      );
      this.queue = this.queue.slice(batch.length);
      this.writePending();
      this.lastSyncAt = Date.now();
      this.clearBlock();
    } catch (e) {
      this.handleError(e);
    } finally {
      this.saving = false;
      this.firstPendingAt = this.queue.length > 0 ? (this.blocked ? this.firstPendingAt : Date.now()) : null;
      this.emit();
      if (this.queue.length > 0) this.scheduleSave();
    }
  }

  private schedulePoll(delay?: number): void {
    if (this.stopped || this.halted() || !this.visible) return;
    if (this.pollTimer !== null) clearTimeout(this.pollTimer);
    let ms = delay ?? pollInterval(this.client.rate().remaining);
    if (delay === undefined && (this.blocked === 'rate-limited' || this.blocked === 'offline')) ms = Math.max(ms, this.waitMs());
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      void this.poll();
    }, ms);
  }

  private async poll(): Promise<void> {
    if (this.stopped || this.halted() || !this.snapshot || !this.visible) return;
    if (this.rateBlocked()) {
      this.schedulePoll();
      return;
    }
    try {
      await this.exclusive(async () => {
        const next = await this.client.pollTasks(this.snapshot!);
        if (next) this.snapshot = next;
      });
      this.lastSyncAt = Date.now();
      // 保存側の障害（回数制限・通信断）は保存が成功するまで解除しない
      if (this.queue.length === 0 || this.blocked === null) this.clearBlock();
      this.emit();
    } catch (e) {
      this.handleError(e);
    }
    this.adoptOrphans();
    this.schedulePoll();
  }
}
