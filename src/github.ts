import { parseMembers, type Member } from './members';
import type { Registration } from './registration';
import { emptyTasksFile, parseTasksFile, type Task, type TasksFile } from './tasks';

const API = 'https://api.github.com';
const MAX_ATTEMPTS = 5;

/** 書き込むのはこのファイルだけ。ボードのデータ（data/ 以下）は読むだけ */
export const TASKS_PATH = 'tasks/tasks.json';
export const MEMBERS_PATH = 'data/master.json';

export type RepoErrorCode = 'network' | 'unauthorized' | 'not-found' | 'rate-limited' | 'corrupt';

export class RepoError extends Error {
  constructor(
    public code: RepoErrorCode,
    message: string,
    /** 再試行してよい時刻（ms） */
    public retryAt?: number,
  ) {
    super(message);
    this.name = 'RepoError';
  }
}

export type TasksSnapshot = { file: TasksFile; sha: string | null; etag: string | null };
export type RateInfo = { remaining: number | null; resetAt: number | null };

interface RawFile {
  text: string;
  sha: string;
  etag: string | null;
}

function encodeBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function decodeBase64(b64: string): string {
  const bin = atob(b64.replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** 非公開リポジトリの tasks.json を GitHub Contents API で読み書きする（行動予定ボードの方式を簡略化） */
export class GitHubClient {
  private rateInfo: RateInfo = { remaining: null, resetAt: null };
  private fetchImpl: typeof fetch;

  constructor(
    private reg: Registration,
    fetchImpl?: typeof fetch,
  ) {
    this.fetchImpl = fetchImpl ?? ((input, init) => fetch(input, init));
  }

  rate(): RateInfo {
    return this.rateInfo;
  }

  private contentsUrl(path: string): string {
    const repo = `${API}/repos/${encodeURIComponent(this.reg.owner)}/${encodeURIComponent(this.reg.repo)}`;
    return `${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
  }

  private async request(method: 'GET' | 'PUT', url: string, opts: { etag?: string | null; body?: unknown; accept?: string } = {}): Promise<Response> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.reg.token}`,
      Accept: opts.accept ?? 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (opts.etag) headers['If-None-Match'] = opts.etag;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        cache: 'no-store',
      });
    } catch {
      throw new RepoError('network', 'GitHub に接続できません');
    }

    const remaining = res.headers.get('x-ratelimit-remaining');
    const reset = res.headers.get('x-ratelimit-reset');
    if (remaining !== null && reset !== null) {
      this.rateInfo = { remaining: Number(remaining), resetAt: Number(reset) * 1000 };
    }

    if (res.status === 401) throw new RepoError('unauthorized', '鍵が無効です');
    if (res.status === 429 || res.status === 403) {
      const retryAfter = res.headers.get('retry-after');
      if (retryAfter !== null) throw new RepoError('rate-limited', '通信回数の制限中です', Date.now() + Number(retryAfter) * 1000);
      if (remaining === '0') throw new RepoError('rate-limited', '通信回数の制限中です', reset !== null ? Number(reset) * 1000 : Date.now() + 60000);
      if (res.status === 429) throw new RepoError('rate-limited', '通信回数の制限中です', Date.now() + 60000);
      // 二次制限はヘッダー無しの 403 で返ることがある。文面で見分ける
      const body = (await res.clone().json().catch(() => null)) as { message?: unknown } | null;
      if (typeof body?.message === 'string' && /rate limit|abuse/i.test(body.message)) {
        throw new RepoError('rate-limited', '通信回数の制限中です', Date.now() + 60000);
      }
      throw new RepoError('unauthorized', '鍵の権限が不足しています');
    }
    if (res.status >= 500) throw new RepoError('network', `GitHub が一時的に応答できません（${res.status}）`);
    return res;
  }

  /** 200→内容、304→'same'、404→null */
  private async getRaw(path: string, etag?: string | null): Promise<RawFile | 'same' | null> {
    const url = `${this.contentsUrl(path)}?ref=${encodeURIComponent(this.reg.branch)}`;
    const res = await this.request('GET', url, { etag });
    if (res.status === 304) return 'same';
    if (res.status === 404) return null;
    if (!res.ok) throw new RepoError('network', `読み込みに失敗しました（${res.status}）`);
    const json = (await res.json()) as { sha: string; encoding?: string; content?: string; size?: number };
    let text: string;
    if (json.encoding === 'base64' && (json.content || json.size === 0)) {
      text = decodeBase64(json.content ?? '');
    } else {
      // 1MB を超えるファイルは内容が省略されるため、raw 形式で取り直す
      const raw = await this.request('GET', url, { accept: 'application/vnd.github.raw+json' });
      if (!raw.ok) throw new RepoError('network', `読み込みに失敗しました（${raw.status}）`);
      text = await raw.text();
    }
    return { text, sha: json.sha, etag: res.headers.get('etag') };
  }

  private toSnapshot(raw: RawFile | null): TasksSnapshot {
    if (raw === null) return { file: emptyTasksFile(), sha: null, etag: null };
    let value: unknown;
    try {
      value = JSON.parse(raw.text);
    } catch {
      throw new RepoError('corrupt', 'タスクのデータファイルを読み取れません');
    }
    const file = parseTasksFile(value);
    if (!file) throw new RepoError('corrupt', 'タスクのデータファイルの形が正しくありません');
    return { file, sha: raw.sha, etag: raw.etag };
  }

  private async putTasks(text: string, sha: string | null, message: string): Promise<{ sha: string } | 'conflict'> {
    const body: Record<string, string> = { message, content: encodeBase64(text), branch: this.reg.branch };
    if (sha) body.sha = sha;
    // 書込先は TASKS_PATH の定数だけ
    const res = await this.request('PUT', this.contentsUrl(TASKS_PATH), { body });
    if (res.status === 409 || res.status === 422) return 'conflict';
    if (res.status === 404) throw new RepoError('not-found', 'データ用リポジトリが見つかりません');
    if (!res.ok) throw new RepoError('network', `保存に失敗しました（${res.status}）`);
    const json = (await res.json()) as { content?: { sha?: string } };
    if (!json.content?.sha) throw new RepoError('network', '保存結果を確認できません');
    return { sha: json.content.sha };
  }

  async loadTasks(): Promise<TasksSnapshot> {
    const raw = await this.getRaw(TASKS_PATH);
    return this.toSnapshot(raw === 'same' ? null : raw);
  }

  /** 変化が無ければ null */
  async pollTasks(prev: TasksSnapshot): Promise<TasksSnapshot | null> {
    const raw = await this.getRaw(TASKS_PATH, prev.etag);
    if (raw === 'same') return null;
    if (raw === null && prev.sha === null) return null;
    return this.toSnapshot(raw);
  }

  /** 最新の内容に mutate を当てて書く。他の端末が先に書いていたら読み直して当て直す */
  async writeTasks(prev: TasksSnapshot, mutate: (tasks: Task[]) => Task[], message: string): Promise<TasksSnapshot> {
    let cur = prev;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      if (attempt > 0) {
        const raw = await this.getRaw(TASKS_PATH);
        cur = this.toSnapshot(raw === 'same' ? null : raw);
      }
      const file = { ...emptyTasksFile(), tasks: mutate(cur.file.tasks) };
      const result = await this.putTasks(JSON.stringify(file, null, 1), cur.sha, message);
      if (result !== 'conflict') return { file, sha: result.sha, etag: null };
    }
    throw new RepoError('network', '保存が混み合っています。しばらくして再度送ります');
  }

  /** ボードのメンバー一覧。無い・壊れている場合は null（通信の失敗は RepoError） */
  async loadMembers(): Promise<Member[] | null> {
    const raw = await this.getRaw(MEMBERS_PATH);
    if (raw === null || raw === 'same') return null;
    try {
      return parseMembers(JSON.parse(raw.text));
    } catch {
      return null;
    }
  }
}
