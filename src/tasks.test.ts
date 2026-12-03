import { describe, expect, it } from 'vitest';
import {
  applyOps,
  createTask,
  diffPatch,
  dueStatus,
  emptyTasksFile,
  filterTasks,
  formatDate,
  formatRange,
  isOp,
  localDateString,
  parseTasksFile,
  sortTasks,
  togglePatch,
  validateInput,
  type Task,
  type TaskInput,
} from './tasks';

const now = new Date(2026, 11, 3, 10, 0);
const input = (o: Partial<TaskInput> = {}): TaskInput => ({
  title: 'テスト',
  start: null,
  end: null,
  content: '',
  priority: 'medium',
  assigneeId: null,
  ...o,
});
const mk = (o: Partial<TaskInput> = {}, created = now): Task => {
  const r = createTask(input(o), created, '端末A');
  if (!r.ok) throw new Error(r.error);
  return r.task;
};

describe('validateInput', () => {
  it('件名が空白だけならエラー', () => {
    expect(validateInput(input({ title: '  ' })).ok).toBe(false);
  });
  it('件名と内容を trim する', () => {
    const r = validateInput(input({ title: ' 見積 ', content: ' 内容 ' }));
    expect(r.ok && r.value.title).toBe('見積');
    expect(r.ok && r.value.content).toBe('内容');
  });
  it('開始日だけなら終了日もその日', () => {
    const r = validateInput(input({ start: '2026-12-05' }));
    expect(r.ok && [r.value.start, r.value.end]).toEqual(['2026-12-05', '2026-12-05']);
  });
  it('終了日だけなら開始日もその日', () => {
    const r = validateInput(input({ end: '2026-12-05' }));
    expect(r.ok && [r.value.start, r.value.end]).toEqual(['2026-12-05', '2026-12-05']);
  });
  it('開始日が終了日より後ならエラー', () => {
    const r = validateInput(input({ start: '2026-12-10', end: '2026-12-05' }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBeTruthy();
  });
  it('空文字の日付は null', () => {
    const r = validateInput(input({ start: '', end: '' }));
    expect(r.ok && [r.value.start, r.value.end]).toEqual([null, null]);
  });
});

describe('createTask', () => {
  it('チェックは全部なし、未完了、更新者つきで作る', () => {
    const t = mk({ title: '出張準備' });
    expect(t.checks).toEqual({ trip: false, docMake: false, docSubmit: false, holidayWork: false });
    expect(t.done).toBe(false);
    expect(t.doneAt).toBeNull();
    expect(t.updatedBy).toBe('端末A');
    expect(t.createdAt).toBe(now.toISOString());
  });
  it('不正な入力は作らない', () => {
    expect(createTask(input({ title: '' }), now, 'x').ok).toBe(false);
  });
});

describe('applyOps', () => {
  const at = '2026-12-04T00:00:00.000Z';
  it('add で追加し、同じ id の add は無視する', () => {
    const t = mk();
    const r = applyOps([], [{ type: 'add', task: t }, { type: 'add', task: { ...t, title: '別' } }]);
    expect(r).toEqual([t]);
  });
  it('patch は指定項目と更新情報だけ変える', () => {
    const t = mk({ title: 'A' });
    const [u] = applyOps([t], [{ type: 'patch', id: t.id, patch: { title: 'B' }, at, by: '端末B' }]);
    expect(u).toEqual({ ...t, title: 'B', updatedAt: at, updatedBy: '端末B' });
  });
  it('checks は指定したキーだけ上書きする', () => {
    const t = { ...mk(), checks: { trip: false, docMake: true, docSubmit: false, holidayWork: false } };
    const [u] = applyOps([t], [{ type: 'patch', id: t.id, patch: { checks: { trip: true } }, at, by: 'B' }]);
    expect(u.checks).toEqual({ trip: true, docMake: true, docSubmit: false, holidayWork: false });
  });
  it('存在しない id への patch は何もしない（削除優先）', () => {
    const t = mk();
    expect(applyOps([t], [{ type: 'patch', id: 'gone', patch: { done: true }, at, by: 'B' }])).toEqual([t]);
  });
  it('delete で消える', () => {
    const t = mk();
    expect(applyOps([t], [{ type: 'delete', id: t.id }])).toEqual([]);
  });
  it('別々の項目への patch は両方残る', () => {
    const t = mk();
    const [u] = applyOps(
      [t],
      [
        { type: 'patch', id: t.id, patch: { done: true, doneAt: at }, at, by: 'A' },
        { type: 'patch', id: t.id, patch: { checks: { trip: true } }, at, by: 'B' },
      ],
    );
    expect(u.done).toBe(true);
    expect(u.checks.trip).toBe(true);
  });
  it('元の配列を書き換えない', () => {
    const t = mk();
    const list = [t];
    applyOps(list, [{ type: 'patch', id: t.id, patch: { title: 'X' }, at, by: 'B' }]);
    expect(list[0].title).toBe('テスト');
  });
});

describe('diffPatch / togglePatch', () => {
  it('変えた項目だけを返す', () => {
    const t = mk({ title: 'A', priority: 'low' });
    expect(diffPatch(t, input({ title: 'B', priority: 'low' }))).toEqual({ title: 'B' });
  });
  it('何も変えなければ空', () => {
    const t = mk({ title: 'A', start: '2026-12-05', end: '2026-12-06' });
    expect(diffPatch(t, input({ title: 'A', start: '2026-12-05', end: '2026-12-06' }))).toEqual({});
  });
  it('togglePatch は done と doneAt だけ', () => {
    const t = mk();
    expect(togglePatch(t, now)).toEqual({ done: true, doneAt: now.toISOString() });
    expect(togglePatch({ ...t, done: true, doneAt: 'x' }, now)).toEqual({ done: false, doneAt: null });
  });
});

describe('sortTasks', () => {
  it('未完了は優先度→終了日→作成日時の順', () => {
    const lowDue = mk({ title: '低・期限あり', priority: 'low', end: '2026-12-01' });
    const highNone = mk({ title: '高・期限なし', priority: 'high' });
    const highEarly = mk({ title: '高・12/02', priority: 'high', end: '2026-12-02' });
    const midOld = mk({ title: '中・古', priority: 'medium' }, new Date(2026, 11, 1));
    const midNew = mk({ title: '中・新', priority: 'medium' }, new Date(2026, 11, 2));
    const r = sortTasks([lowDue, midNew, highNone, midOld, highEarly]).map((t) => t.title);
    expect(r).toEqual(['高・12/02', '高・期限なし', '中・古', '中・新', '低・期限あり']);
  });
  it('完了は未完了の後ろで、完了日時が新しい順', () => {
    const open = mk({ title: '未', priority: 'low' });
    const d1 = { ...mk({ title: '完1', priority: 'high' }), done: true, doneAt: '2026-12-01T00:00:00Z' };
    const d2 = { ...mk({ title: '完2', priority: 'high' }), done: true, doneAt: '2026-12-02T00:00:00Z' };
    expect(sortTasks([d1, open, d2]).map((t) => t.title)).toEqual(['未', '完2', '完1']);
  });
});

describe('filterTasks', () => {
  const a = mk({ title: 'a', assigneeId: 'm1' });
  const b = { ...mk({ title: 'b' }), done: true, doneAt: 'x' };
  const c = mk({ title: 'c', assigneeId: 'm2' });
  it('状態で絞る', () => {
    expect(filterTasks([a, b, c], 'open', 'all').map((t) => t.title)).toEqual(['a', 'c']);
    expect(filterTasks([a, b, c], 'done', 'all').map((t) => t.title)).toEqual(['b']);
    expect(filterTasks([a, b, c], 'all', 'all')).toHaveLength(3);
  });
  it('担当者で絞る', () => {
    expect(filterTasks([a, b, c], 'all', 'none').map((t) => t.title)).toEqual(['b']);
    expect(filterTasks([a, b, c], 'all', 'm2').map((t) => t.title)).toEqual(['c']);
  });
});

describe('dueStatus', () => {
  const today = '2026-12-05';
  it.each([
    [{ start: '2026-12-04', end: '2026-12-04' }, 'overdue'],
    [{ start: '2026-12-03', end: '2026-12-07' }, 'today'],
    [{ start: '2026-12-05', end: '2026-12-05' }, 'today'],
    [{ start: '2026-12-06', end: '2026-12-08' }, 'normal'],
    [{ start: null, end: null }, 'none'],
  ] as const)('%o → %s', (range, expected) => {
    expect(dueStatus({ ...mk(), ...range }, today)).toBe(expected);
  });
  it('完了は none', () => {
    expect(dueStatus({ ...mk(), start: '2026-12-01', end: '2026-12-01', done: true }, today)).toBe('none');
  });
});

describe('日付の表示', () => {
  it('formatDate は yyyy/mm/dd', () => {
    expect(formatDate('2026-12-05')).toBe('2026/12/05');
  });
  it('formatRange', () => {
    expect(formatRange({ start: '2026-12-05', end: '2026-12-05' })).toBe('2026/12/05');
    expect(formatRange({ start: '2026-12-05', end: '2026-12-10' })).toBe('2026/12/05〜2026/12/10');
    expect(formatRange({ start: null, end: null })).toBe('');
  });
  it('localDateString は端末の日付', () => {
    expect(localDateString(new Date(2026, 0, 2, 23, 59))).toBe('2026-01-02');
  });
});

describe('parseTasksFile', () => {
  const good = () => ({ app: 'my-tasks', version: 2, tasks: [mk()] });
  it('正しい形はそのまま返す', () => {
    const f = good();
    expect(parseTasksFile(f)).toEqual(f);
    expect(parseTasksFile(emptyTasksFile())).toEqual({ app: 'my-tasks', version: 2, tasks: [] });
  });
  it.each([
    ['app 違い', { ...good(), app: 'other' }],
    ['version 1', { ...good(), version: 1 }],
    ['tasks が配列でない', { ...good(), tasks: {} }],
    ['priority 不正', { ...good(), tasks: [{ ...mk(), priority: 'urgent' }] }],
    ['start 形式不正', { ...good(), tasks: [{ ...mk(), start: '12/05' }] }],
    ['checks 欠け', { ...good(), tasks: [{ ...mk(), checks: { trip: true } }] }],
    ['null', null],
  ])('%s は null', (_n, v) => {
    expect(parseTasksFile(v)).toBeNull();
  });
});

describe('isOp', () => {
  const t = mk();
  const at = '2026-12-04T00:00:00Z';
  it('正しい操作は true', () => {
    expect(isOp({ type: 'add', task: t })).toBe(true);
    expect(isOp({ type: 'delete', id: 'a' })).toBe(true);
    expect(isOp({ type: 'patch', id: 'a', patch: { done: true, doneAt: at, checks: { trip: true } }, at, by: 'B' })).toBe(true);
  });
  it.each([
    ['add の task 欠け', { type: 'add' }],
    ['add の task 不正', { type: 'add', task: { ...t, priority: 'x' } }],
    ['delete の id 欠け', { type: 'delete' }],
    ['patch の id 欠け', { type: 'patch', patch: {}, at, by: 'B' }],
    ['patch の値が不正', { type: 'patch', id: 'a', patch: { title: 1 }, at, by: 'B' }],
    ['patch の未知の項目', { type: 'patch', id: 'a', patch: { evil: 1 }, at, by: 'B' }],
    ['checks の未知のキー', { type: 'patch', id: 'a', patch: { checks: { x: true } }, at, by: 'B' }],
    ['patch で件名を空に', { type: 'patch', id: 'a', patch: { title: '' }, at, by: 'B' }],
    ['未知の type', { type: 'replace' }],
  ])('%s は false', (_n, v) => {
    expect(isOp(v)).toBe(false);
  });
});
