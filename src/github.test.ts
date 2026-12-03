import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeGitHub } from './fakeGitHub';
import { GitHubClient, MEMBERS_PATH, RepoError, TASKS_PATH } from './github';
import { createTask, emptyTasksFile, type Task } from './tasks';

const REG = { owner: 'acme', repo: 'board-data', branch: 'main', token: 'good-token' };
let fake: FakeGitHub;
let client: GitHubClient;

const task = (title: string): Task => {
  const r = createTask({ title, start: null, end: null, content: '', priority: 'medium', assigneeId: null }, new Date(2026, 11, 3), 'T');
  if (!r.ok) throw new Error();
  return r.task;
};
const fileText = (tasks: Task[]) => JSON.stringify({ ...emptyTasksFile(), tasks });
const stored = () => JSON.parse(fake.text(TASKS_PATH)!) as { app: string; version: number; tasks: Task[] };

beforeEach(() => {
  fake = new FakeGitHub();
  client = new GitHubClient(REG, fake.fetch);
});

afterEach(() => {
  // 書き込みは tasks/tasks.json 以外へ一度も出ない
  const puts = fake.calls.filter((c) => c.method === 'PUT');
  expect(puts.every((c) => c.path.endsWith('/contents/tasks/tasks.json'))).toBe(true);
});

describe('tasks.json', () => {
  it('ファイルが無ければ空で読み、書くと作られる', async () => {
    const snap = await client.loadTasks();
    expect(snap.file.tasks).toEqual([]);
    expect(snap.sha).toBeNull();
    const a = task('A');
    const next = await client.writeTasks(snap, (ts) => [...ts, a], 'add');
    expect(next.file.tasks).toEqual([a]);
    expect(stored()).toEqual({ app: 'my-tasks', version: 2, tasks: [a] });
  });

  it('変化が無ければ poll は null（If-None-Match を送る）', async () => {
    fake.put(TASKS_PATH, fileText([task('A')]));
    const snap = await client.loadTasks();
    expect(await client.pollTasks(snap)).toBeNull();
    const last = fake.calls[fake.calls.length - 1];
    expect(last.headers['if-none-match']).toBeTruthy();
  });

  it('他の端末の変更は poll で入る', async () => {
    fake.put(TASKS_PATH, fileText([task('A')]));
    const snap = await client.loadTasks();
    fake.put(TASKS_PATH, fileText([task('A'), task('B')]));
    const next = await client.pollTasks(snap);
    expect(next?.file.tasks.map((t) => t.title)).toEqual(['A', 'B']);
  });

  it('衝突したら最新を読み直して当て直す', async () => {
    const a = task('A');
    fake.put(TASKS_PATH, fileText([a]));
    const snap = await client.loadTasks();
    const b = task('B');
    fake.put(TASKS_PATH, fileText([a, b])); // 他の端末が先に書いた
    const c = task('C');
    const next = await client.writeTasks(snap, (ts) => [...ts, c], 'add C');
    expect(stored().tasks.map((t) => t.title)).toEqual(['A', 'B', 'C']);
    expect(next.file.tasks.map((t) => t.title)).toEqual(['A', 'B', 'C']);
    expect(fake.count('PUT')).toBe(2);
  });

  it('衝突が5回続いたら諦める', async () => {
    const snap = await client.loadTasks();
    for (let i = 0; i < 5; i++) fake.overrides.push({ method: 'PUT', status: 409 });
    await expect(client.writeTasks(snap, (ts) => ts, 'x')).rejects.toBeInstanceOf(RepoError);
  });

  it.each([
    ['JSON でない', '{壊れ'],
    ['version 1', JSON.stringify({ app: 'my-tasks', version: 1, tasks: [] })],
  ])('%s のファイルは corrupt で、書き込まない', async (_n, text) => {
    fake.put(TASKS_PATH, text);
    await expect(client.loadTasks()).rejects.toMatchObject({ code: 'corrupt' });
    expect(fake.count('PUT')).toBe(0);
  });

  it('鍵が無効なら unauthorized', async () => {
    const bad = new GitHubClient({ ...REG, token: 'bad' }, fake.fetch);
    await expect(bad.loadTasks()).rejects.toMatchObject({ code: 'unauthorized' });
  });

  it('残り回数0の 403 は rate-limited', async () => {
    fake.overrides.push({ status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1790000000' } });
    await expect(client.loadTasks()).rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('残り回数を覚える', async () => {
    fake.remaining = 1234;
    await client.loadTasks();
    expect(client.rate().remaining).toBe(1234);
  });
});

describe('master.json', () => {
  it('メンバーを並べて返す', async () => {
    fake.put(
      MEMBERS_PATH,
      JSON.stringify({
        version: 1,
        groups: [{ id: 'g1', name: 'A', order: 1 }],
        members: [
          { id: 'm2', name: '架空二郎', groupId: 'g1', order: 2, active: true },
          { id: 'm1', name: '架空一郎', groupId: 'g1', order: 1, active: true },
        ],
        vehicles: [],
      }),
    );
    expect((await client.loadMembers())?.map((m) => m.id)).toEqual(['m1', 'm2']);
  });
  it('無ければ null', async () => {
    expect(await client.loadMembers()).toBeNull();
  });
  it('壊れていれば null', async () => {
    fake.put(MEMBERS_PATH, '{壊れ');
    expect(await client.loadMembers()).toBeNull();
  });
});
