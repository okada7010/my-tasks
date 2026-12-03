export type Priority = 'high' | 'medium' | 'low';

export type Task = {
  id: string;
  title: string;
  /** 'YYYY-MM-DD'（現地日付） */
  due: string | null;
  priority: Priority;
  memo: string;
  done: boolean;
  createdAt: string;
  doneAt: string | null;
};

export type Filter = 'open' | 'done' | 'all';

export type TaskInput = { title: string; due: string | null; priority: Priority; memo: string };

export const PRIORITY_LABEL: Record<Priority, string> = { high: '高', medium: '中', low: '低' };
const PRIORITY_RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 };

function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function normalize(input: TaskInput): TaskInput | null {
  const title = input.title.trim();
  if (!title) return null;
  return { title, due: input.due || null, priority: input.priority, memo: input.memo.trim() };
}

export function createTask(input: TaskInput, now: Date): Task | null {
  const n = normalize(input);
  if (!n) return null;
  return { id: newId(), ...n, done: false, createdAt: now.toISOString(), doneAt: null };
}

export function updateTask(task: Task, input: TaskInput): Task | null {
  const n = normalize(input);
  if (!n) return null;
  return { ...task, ...n };
}

export function toggleDone(task: Task, now: Date): Task {
  return task.done ? { ...task, done: false, doneAt: null } : { ...task, done: true, doneAt: now.toISOString() };
}

const pad = (n: number) => String(n).padStart(2, '0');

export function localDateString(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function formatDate(ymd: string): string {
  const [y, m, d] = ymd.split('-');
  return `${y}年${m}月${d}日`;
}

export function dueStatus(task: Task, today: string): 'overdue' | 'today' | 'normal' | 'none' {
  if (task.done) return 'normal';
  if (!task.due) return 'none';
  if (task.due < today) return 'overdue';
  if (task.due === today) return 'today';
  return 'normal';
}

function compareOpen(a: Task, b: Task): number {
  if (a.due !== b.due) {
    if (!a.due) return 1;
    if (!b.due) return -1;
    return a.due < b.due ? -1 : 1;
  }
  const p = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (p !== 0) return p;
  return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
}

export function sortTasks(tasks: Task[]): Task[] {
  const open = tasks.filter((t) => !t.done).sort(compareOpen);
  const done = tasks
    .filter((t) => t.done)
    .sort((a, b) => ((a.doneAt ?? '') < (b.doneAt ?? '') ? 1 : (a.doneAt ?? '') > (b.doneAt ?? '') ? -1 : 0));
  return [...open, ...done];
}

export function filterTasks(tasks: Task[], f: Filter): Task[] {
  if (f === 'open') return tasks.filter((t) => !t.done);
  if (f === 'done') return tasks.filter((t) => t.done);
  return tasks;
}
