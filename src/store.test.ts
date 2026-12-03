import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeGitHub } from './fakeGitHub';
import { GitHubClient, MEMBERS_PATH, TASKS_PATH } from './github';
import { ORPHAN_MS, PENDING_PREFIX, TaskStore, pollInterval } from './store';
import { createTask, emptyTasksFile, type Op, type Task } from './tasks';

const REG = { owner: 'acme', repo: 'board-data', branch: 'main', token: 'good-token' };
const REPO_ID = 'acme/board-data@main';
const OWN_KEY = `${PENDING_PREFIX}tabB`;
let fake: FakeGitHub;
let store: TaskStore;

const task = (title: string): Task => {
  const r = createTask({ title, start: null, end: null, content: '', priority: 'medium', assigneeId: null }, new Date(2026, 11, 3), 'T');
  if (!r.ok) throw new Error();
  return r.task;
};
const putTasks = (tasks: Task[]) => fake.put(TASKS_PATH, JSON.stringify({ ...emptyTasksFile(), tasks }));
const stored = (): Task[] => JSON.parse(fake.text(TASKS_PATH)!).tasks;
const master = JSON.stringify({
  version: 1,
  groups: [{ id: 'g1', name: 'A', order: 1 }],
  members: [{ id: 'm1', name: '架空一郎', groupId: 'g1', order: 1, active: true }],
  vehicles: [],
});
const patch = (id: string, p: Extract<Op, { type: 'patch' }>['patch']): Op => ({ type: 'patch', id, patch: p, at: '2026-12-04T00:00:00Z', by: 'B' });

async function startStore(): Promise<void> {
  store = new TaskStore(new GitHubClient(REG, fake.fetch), '端末B', localStorage, REPO_ID, 'tabB');
  await store.start();
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  fake = new FakeGitHub();
});
afterEach(() => {
  store?.stop();
  vi.useRealTimers();
});

describe('TaskStore', () => {
  it('起動するとタスクとメンバーが入る', async () => {
    putTasks([task('A')]);
    fake.put(MEMBERS_PATH, master);
    await startStore();
    const s = store.getState();
    expect(s.tasks.map((t) => t.title)).toEqual(['A']);
    expect(s.members?.map((m) => m.name)).toEqual(['架空一郎']);
    expect(s.status).toBe('ready');
    expect(s.readOnly).toBe(false);
  });

  it('追加は即座に画面に出て、5秒後にまとめて保存される', async () => {
    await startStore();
    const a = task('A');
    store.dispatch({ type: 'add', task: a });
    expect(store.getState().tasks).toEqual([a]);
    expect(store.getState().pendingCount).toBe(1);
    expect(store.getState().status).toBe('pending');
    expect(JSON.parse(localStorage.getItem(OWN_KEY)!).ops).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5100);
    expect(stored()).toEqual([a]);
    expect(store.getState().pendingCount).toBe(0);
    expect(localStorage.getItem(OWN_KEY)).toBeNull();
  });

  it('未送信の操作は開き直しても復元されて送られる', async () => {
    const a = task('A');
    localStorage.setItem(`${PENDING_PREFIX}old`, JSON.stringify({ repo: REPO_ID, at: Date.now(), closed: true, ops: [{ type: 'add', task: a }] }));
    await startStore();
    expect(store.getState().tasks).toEqual([a]);
    await vi.advanceTimersByTimeAsync(5100);
    expect(stored()).toEqual([a]);
  });

  it('壊れた未送信データは捨てる', async () => {
    localStorage.setItem(`${PENDING_PREFIX}old`, '{壊れ');
    await startStore();
    expect(store.getState().pendingCount).toBe(0);
    expect(localStorage.getItem(`${PENDING_PREFIX}old`)).toBeNull();
  });

  it('形の正しくない操作が混じった未送信データは、送らずに捨てる', async () => {
    putTasks([task('A')]);
    const before = fake.text(TASKS_PATH);
    localStorage.setItem(
      `${PENDING_PREFIX}old`,
      JSON.stringify({ repo: REPO_ID, at: Date.now(), closed: true, ops: [{ type: 'add' }, { type: 'patch', patch: {} }] }),
    );
    await startStore();
    await vi.advanceTimersByTimeAsync(30000);
    expect(store.getState().pendingCount).toBe(0);
    expect(fake.count('PUT')).toBe(0);
    expect(fake.text(TASKS_PATH)).toBe(before);
  });

  it('別のデータ置き場向けの未送信データは送らずに捨てる', async () => {
    localStorage.setItem(
      `${PENDING_PREFIX}old`,
      JSON.stringify({ repo: 'other/repo@main', at: Date.now(), closed: true, ops: [{ type: 'add', task: task('よそ') }] }),
    );
    await startStore();
    await vi.advanceTimersByTimeAsync(30000);
    expect(store.getState().pendingCount).toBe(0);
    expect(fake.count('PUT')).toBe(0);
    expect(localStorage.getItem(`${PENDING_PREFIX}old`)).toBeNull();
  });

  it('開いている別のタブの未送信データには手を出さない', async () => {
    let tabAOffline = false;
    const tabAFetch: typeof fetch = (i, init) => (tabAOffline ? Promise.reject(new TypeError('offline')) : fake.fetch(i, init));
    const tabA = new TaskStore(new GitHubClient(REG, tabAFetch), '端末B', localStorage, REPO_ID, 'tabA');
    await tabA.start();
    tabA.setVisible(false);
    // タブA は通信できない状態で操作を持ち続ける
    tabAOffline = true;
    const a = task('A');
    tabA.dispatch({ type: 'add', task: a });
    const keyA = `${PENDING_PREFIX}tabA`;
    expect(JSON.parse(localStorage.getItem(keyA)!).ops).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5100);
    // タブB を開いても、タブA の操作は取り込まない（タブA が生きているため）
    await startStore();
    expect(store.getState().pendingCount).toBe(0);
    await vi.advanceTimersByTimeAsync(5100);
    expect(JSON.parse(localStorage.getItem(keyA)!).ops).toHaveLength(1);
    tabA.stop();
  });

  it('閉じたタブの未送信データはすぐ引き継いで送る', async () => {
    const tabA = new TaskStore(new GitHubClient(REG, () => Promise.reject(new TypeError('offline'))), '端末B', localStorage, REPO_ID, 'tabA');
    const a = task('A');
    await tabA.start(); // 通信できないので読み込めない（編集不可）
    tabA.stop();
    localStorage.setItem(`${PENDING_PREFIX}tabA`, JSON.stringify({ repo: REPO_ID, at: Date.now(), closed: false, ops: [{ type: 'add', task: a }] }));
    // 閉じたことを記録する
    const tabA2 = new TaskStore(new GitHubClient(REG, fake.fetch), '端末B', localStorage, REPO_ID, 'tabA');
    tabA2.markClosed();
    await startStore();
    expect(store.getState().tasks).toEqual([a]);
    await vi.advanceTimersByTimeAsync(5100);
    expect(stored()).toEqual([a]);
    expect(localStorage.getItem(`${PENDING_PREFIX}tabA`)).toBeNull();
  });

  it('応答のないタブ（一定時間 生存の記録が無い）の未送信データは引き継ぐ', async () => {
    const a = task('A');
    localStorage.setItem(`${PENDING_PREFIX}gone`, JSON.stringify({ repo: REPO_ID, at: Date.now(), closed: false, ops: [{ type: 'add', task: a }] }));
    await startStore();
    expect(store.getState().pendingCount).toBe(0);
    await vi.advanceTimersByTimeAsync(ORPHAN_MS + 61000);
    expect(stored()).toEqual([a]);
  });

  it('生きているタブは定期的に生存を記録する', async () => {
    localStorage.setItem(`${PENDING_PREFIX}tabA`, JSON.stringify({ repo: REPO_ID, at: Date.now(), closed: false, ops: [{ type: 'add', task: task('A') }] }));
    const tabA = new TaskStore(new GitHubClient(REG, () => Promise.reject(new TypeError('offline'))), '端末B', localStorage, REPO_ID, 'tabA');
    void tabA.start();
    await vi.advanceTimersByTimeAsync(ORPHAN_MS);
    const at = JSON.parse(localStorage.getItem(`${PENDING_PREFIX}tabA`)!).at as number;
    expect(Date.now() - at).toBeLessThan(ORPHAN_MS / 2);
    tabA.stop();
  });

  it('他の端末で削除されたタスクは、更新しても復活しない', async () => {
    const a = task('A');
    putTasks([a]);
    await startStore();
    putTasks([]); // 他の端末が削除
    store.dispatch(patch(a.id, { done: true, doneAt: 'x' }));
    await vi.advanceTimersByTimeAsync(5100);
    expect(stored()).toEqual([]);
    expect(store.getState().tasks).toEqual([]);
  });

  it('同じタスクの別の項目の変更は両方残る', async () => {
    const a = task('A');
    putTasks([a]);
    await startStore();
    putTasks([{ ...a, checks: { ...a.checks, trip: true } }]); // 他の端末がチェック
    store.dispatch(patch(a.id, { done: true, doneAt: 'x' }));
    await vi.advanceTimersByTimeAsync(5100);
    const [s] = stored();
    expect(s.done).toBe(true);
    expect(s.checks.trip).toBe(true);
  });

  it('60秒ごとに他の端末の変更を取り込む。隠れている間は問い合わせない', async () => {
    putTasks([task('A')]);
    await startStore();
    putTasks([task('A'), task('B')]);
    await vi.advanceTimersByTimeAsync(60100);
    expect(store.getState().tasks).toHaveLength(2);
    store.setVisible(false);
    const gets = fake.count('GET');
    await vi.advanceTimersByTimeAsync(300000);
    expect(fake.count('GET')).toBe(gets);
  });

  it('画面に戻るとタスクとメンバーを読み直す', async () => {
    await startStore();
    store.setVisible(false);
    fake.put(MEMBERS_PATH, master);
    store.setVisible(true);
    await vi.advanceTimersByTimeAsync(10);
    expect(store.getState().members).toHaveLength(1);
  });

  it('通信できなければ offline で、未送信は残り、復旧後に送られる', async () => {
    await startStore();
    const realFetch = fake.fetch;
    fake.fetch = () => Promise.reject(new TypeError('offline'));
    store.stop();
    store = new TaskStore(new GitHubClient(REG, (i, init) => fake.fetch(i, init)), '端末B', localStorage, REPO_ID, 'tabB');
    await store.start();
    expect(store.getState().status).toBe('offline');
    fake.fetch = realFetch;
    await vi.advanceTimersByTimeAsync(6000); // 再接続
    expect(store.getState().status).toBe('ready');
    fake.fetch = () => Promise.reject(new TypeError('offline'));
    const a = task('A');
    store.dispatch({ type: 'add', task: a });
    await vi.advanceTimersByTimeAsync(5100);
    expect(store.getState().status).toBe('offline');
    expect(store.getState().pendingCount).toBe(1);
    fake.fetch = realFetch;
    await vi.advanceTimersByTimeAsync(20000);
    expect(stored()).toEqual([a]);
    expect(store.getState().pendingCount).toBe(0);
  });

  it('壊れた tasks.json は読み取り専用で、書き込まない', async () => {
    fake.put(TASKS_PATH, '{壊れ');
    await startStore();
    expect(store.getState().status).toBe('corrupt');
    expect(store.getState().readOnly).toBe(true);
    store.dispatch({ type: 'add', task: task('A') });
    await vi.advanceTimersByTimeAsync(30000);
    expect(fake.count('PUT')).toBe(0);
    expect(fake.text(TASKS_PATH)).toBe('{壊れ');
  });

  it('master.json が無くても ready で、メンバーは null', async () => {
    await startStore();
    expect(store.getState().members).toBeNull();
    expect(store.getState().status).toBe('ready');
  });

  it('pollInterval は残り回数で延びる', () => {
    expect(pollInterval(null)).toBe(60000);
    expect(pollInterval(1500)).toBe(60000);
    expect(pollInterval(1499)).toBe(120000);
    expect(pollInterval(500)).toBe(120000);
    expect(pollInterval(499)).toBe(300000);
  });
});
