import { describe, expect, it } from 'vitest';
import {
  createTask,
  dueStatus,
  filterTasks,
  formatDate,
  localDateString,
  sortTasks,
  toggleDone,
  updateTask,
  type Task,
  type TaskInput,
} from './tasks';

const now = new Date(2026, 11, 3, 10, 0);
const input = (o: Partial<TaskInput> = {}): TaskInput => ({ title: 'テスト', due: null, priority: 'medium', memo: '', ...o });
const mk = (o: Partial<TaskInput>, created = now) => createTask(input(o), created)!;

describe('createTask / updateTask', () => {
  it('空白だけのタイトルは作らない', () => {
    expect(createTask(input({ title: '   ' }), now)).toBeNull();
  });
  it('タイトルを trim し、未完了で作る', () => {
    const t = createTask(input({ title: ' 見積作成 ' }), now)!;
    expect(t.title).toBe('見積作成');
    expect(t.done).toBe(false);
    expect(t.doneAt).toBeNull();
  });
  it('更新も空白だけは拒否し、id は保つ', () => {
    const t = mk({ title: 'A' });
    expect(updateTask(t, input({ title: ' ' }))).toBeNull();
    const u = updateTask(t, input({ title: 'B', priority: 'high' }))!;
    expect(u.id).toBe(t.id);
    expect(u.title).toBe('B');
    expect(u.priority).toBe('high');
  });
  it('toggleDone で完了・未完了が切り替わる', () => {
    const d = toggleDone(mk({}), now);
    expect(d.done).toBe(true);
    expect(d.doneAt).not.toBeNull();
    const o = toggleDone(d, now);
    expect(o.done).toBe(false);
    expect(o.doneAt).toBeNull();
  });
});

describe('日付', () => {
  it('現地の日付で YYYY-MM-DD を返す（深夜1時でも前日にならない）', () => {
    expect(localDateString(new Date(2026, 11, 3, 1, 0))).toBe('2026-12-03');
  });
  it('yyyy年MM月dd日 で表示する', () => {
    expect(formatDate('2026-01-05')).toBe('2026年01月05日');
  });
  it('dueStatus', () => {
    const today = '2026-12-03';
    expect(dueStatus(mk({ due: '2026-12-02' }), today)).toBe('overdue');
    expect(dueStatus(mk({ due: '2026-12-03' }), today)).toBe('today');
    expect(dueStatus(mk({ due: '2026-12-04' }), today)).toBe('normal');
    expect(dueStatus(mk({ due: null }), today)).toBe('none');
    expect(dueStatus(toggleDone(mk({ due: '2026-12-01' }), now), today)).toBe('normal');
  });
});

describe('sortTasks / filterTasks', () => {
  const done = toggleDone(mk({ title: '完了A', due: '2026-12-01', priority: 'high' }), now);
  const noDueHigh = mk({ title: '期限なし高', priority: 'high' });
  const d10low = mk({ title: '12/10低', due: '2026-12-10', priority: 'low' });
  const d05mid = mk({ title: '12/05中', due: '2026-12-05', priority: 'medium' });
  const d05high = mk({ title: '12/05高', due: '2026-12-05', priority: 'high' });
  const all: Task[] = [done, noDueHigh, d10low, d05mid, d05high];

  it('未完了→期限昇順（なしは最後）→優先度→完了済み', () => {
    expect(sortTasks(all).map((t) => t.title)).toEqual(['12/05高', '12/05中', '12/10低', '期限なし高', '完了A']);
  });
  it('同じ期限・優先度は作成順', () => {
    const a = mk({ title: '先' }, new Date(2026, 11, 1));
    const b = mk({ title: '後' }, new Date(2026, 11, 2));
    expect(sortTasks([b, a]).map((t) => t.title)).toEqual(['先', '後']);
  });
  it('完了済みは完了日時の新しい順', () => {
    const x = toggleDone(mk({ title: 'x' }), new Date(2026, 11, 1));
    const y = toggleDone(mk({ title: 'y' }), new Date(2026, 11, 2));
    expect(sortTasks([x, y]).map((t) => t.title)).toEqual(['y', 'x']);
  });
  it('filterTasks', () => {
    expect(filterTasks(all, 'open')).toHaveLength(4);
    expect(filterTasks(all, 'done')).toEqual([done]);
    expect(filterTasks(all, 'all')).toHaveLength(5);
  });
  it('元の配列を変えない', () => {
    const copy = [...all];
    sortTasks(all);
    expect(all).toEqual(copy);
  });
});
