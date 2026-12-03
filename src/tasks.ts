export type Priority = 'high' | 'medium' | 'low';
export type CheckKey = 'trip' | 'docMake' | 'docSubmit' | 'holidayWork';
export type Checks = Record<CheckKey, boolean>;

export const CHECK_KEYS: CheckKey[] = ['trip', 'docMake', 'docSubmit', 'holidayWork'];
export const CHECK_LABEL: Record<CheckKey, string> = {
  trip: '出張申請',
  docMake: '資料の作成',
  docSubmit: '資料の提出',
  holidayWork: '休日出勤申請',
};
export const PRIORITY_LABEL: Record<Priority, string> = { high: '高', medium: '中', low: '低' };
const PRIORITY_RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 };

export type Task = {
  id: string;
  title: string;
  /** 'YYYY-MM-DD'（端末ローカル日付） */
  start: string | null;
  end: string | null;
  content: string;
  priority: Priority;
  assigneeId: string | null;
  checks: Checks;
  done: boolean;
  doneAt: string | null;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
};

export type TaskInput = {
  title: string;
  start: string | null;
  end: string | null;
  content: string;
  priority: Priority;
  assigneeId: string | null;
};

/** 変えた項目だけを持つ。checks は指定したキーだけを上書きする */
export type Patch = Partial<Pick<Task, 'title' | 'start' | 'end' | 'content' | 'priority' | 'assigneeId' | 'done' | 'doneAt'>> & {
  checks?: Partial<Checks>;
};

export type Op =
  | { type: 'add'; task: Task }
  | { type: 'patch'; id: string; patch: Patch; at: string; by: string }
  | { type: 'delete'; id: string };

export type TasksFile = { app: 'my-tasks'; version: 2; tasks: Task[] };
export type Filter = 'open' | 'done' | 'all';
/** 'all'・'none'（未設定）・メンバー ID */
export type AssigneeFilter = string;

const YMD = /^\d{4}-\d{2}-\d{2}$/;

function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function validateInput(input: TaskInput): { ok: true; value: TaskInput } | { ok: false; error: string } {
  const title = input.title.trim();
  if (!title) return { ok: false, error: '件名を入力してください。' };
  let start = input.start || null;
  let end = input.end || null;
  if ((start && !YMD.test(start)) || (end && !YMD.test(end))) return { ok: false, error: '期限の日付が正しくありません。' };
  if (start && !end) end = start;
  if (end && !start) start = end;
  if (start && end && start > end) return { ok: false, error: '期限の開始日が終了日より後になっています。' };
  return {
    ok: true,
    value: { title, start, end, content: input.content.trim(), priority: input.priority, assigneeId: input.assigneeId || null },
  };
}

export function createTask(input: TaskInput, now: Date, by: string): { ok: true; task: Task } | { ok: false; error: string } {
  const v = validateInput(input);
  if (!v.ok) return v;
  const at = now.toISOString();
  return {
    ok: true,
    task: {
      id: newId(),
      ...v.value,
      checks: { trip: false, docMake: false, docSubmit: false, holidayWork: false },
      done: false,
      doneAt: null,
      createdAt: at,
      updatedAt: at,
      updatedBy: by,
    },
  };
}

const INPUT_KEYS = ['title', 'start', 'end', 'content', 'priority', 'assigneeId'] as const;

/** 開いた時点のタスクと入力を比べ、変わった項目だけを返す（入力は validateInput 済み） */
export function diffPatch(before: Task, input: TaskInput): Patch {
  const patch: Patch = {};
  for (const k of INPUT_KEYS) {
    if (before[k] !== input[k]) (patch as Record<string, unknown>)[k] = input[k];
  }
  return patch;
}

export function togglePatch(task: Task, now: Date): Patch {
  return task.done ? { done: false, doneAt: null } : { done: true, doneAt: now.toISOString() };
}

export function applyOps(tasks: Task[], ops: Op[]): Task[] {
  let out = [...tasks];
  for (const op of ops) {
    if (op.type === 'add') {
      if (!out.some((t) => t.id === op.task.id)) out.push(op.task);
    } else if (op.type === 'delete') {
      out = out.filter((t) => t.id !== op.id);
    } else {
      // 対象が無ければ何もしない（他の端末で削除済みのものを復活させない）
      out = out.map((t) => {
        if (t.id !== op.id) return t;
        const { checks, ...rest } = op.patch;
        return {
          ...t,
          ...rest,
          checks: checks ? { ...t.checks, ...checks } : t.checks,
          updatedAt: op.at,
          updatedBy: op.by,
        };
      });
    }
  }
  return out;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareOpen(a: Task, b: Task): number {
  const p = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (p !== 0) return p;
  if (a.end !== b.end) {
    if (!a.end) return 1;
    if (!b.end) return -1;
    return cmp(a.end, b.end);
  }
  return cmp(a.createdAt, b.createdAt);
}

export function sortTasks(tasks: Task[]): Task[] {
  const open = tasks.filter((t) => !t.done).sort(compareOpen);
  const done = tasks.filter((t) => t.done).sort((a, b) => cmp(b.doneAt ?? '', a.doneAt ?? ''));
  return [...open, ...done];
}

export function filterTasks(tasks: Task[], f: Filter, a: AssigneeFilter): Task[] {
  return tasks.filter((t) => {
    if (f === 'open' && t.done) return false;
    if (f === 'done' && !t.done) return false;
    if (a === 'all') return true;
    if (a === 'none') return t.assigneeId === null;
    return t.assigneeId === a;
  });
}

export function dueStatus(task: Task, today: string): 'overdue' | 'today' | 'normal' | 'none' {
  if (task.done || !task.end) return 'none';
  if (task.end < today) return 'overdue';
  if ((task.start ?? task.end) <= today) return 'today';
  return 'normal';
}

const pad = (n: number) => String(n).padStart(2, '0');

export function localDateString(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function formatDate(ymd: string): string {
  return ymd.replace(/-/g, '/');
}

export function formatRange(t: Pick<Task, 'start' | 'end'>): string {
  const s = t.start ?? t.end;
  const e = t.end ?? t.start;
  if (!s || !e) return '';
  return s === e ? formatDate(s) : `${formatDate(s)}〜${formatDate(e)}`;
}

const isDate = (v: unknown) => v === null || (typeof v === 'string' && YMD.test(v));
const isStr = (v: unknown) => typeof v === 'string';

export function isTask(x: unknown): x is Task {
  if (typeof x !== 'object' || x === null) return false;
  const t = x as Record<string, unknown>;
  const c = t.checks as Record<string, unknown> | null;
  return (
    isStr(t.id) &&
    isStr(t.title) &&
    (t.title as string).trim() !== '' &&
    isDate(t.start) &&
    isDate(t.end) &&
    isStr(t.content) &&
    (t.priority === 'high' || t.priority === 'medium' || t.priority === 'low') &&
    (t.assigneeId === null || isStr(t.assigneeId)) &&
    typeof c === 'object' &&
    c !== null &&
    CHECK_KEYS.every((k) => typeof c[k] === 'boolean') &&
    typeof t.done === 'boolean' &&
    (t.doneAt === null || isStr(t.doneAt)) &&
    isStr(t.createdAt) &&
    isStr(t.updatedAt) &&
    isStr(t.updatedBy)
  );
}

export function parseTasksFile(value: unknown): TasksFile | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v.app !== 'my-tasks' || v.version !== 2 || !Array.isArray(v.tasks) || !v.tasks.every(isTask)) return null;
  return value as TasksFile;
}

export function emptyTasksFile(): TasksFile {
  return { app: 'my-tasks', version: 2, tasks: [] };
}

const PATCH_SAMPLE: Task = {
  id: 'x',
  title: 'x',
  start: null,
  end: null,
  content: '',
  priority: 'medium',
  assigneeId: null,
  checks: { trip: false, docMake: false, docSubmit: false, holidayWork: false },
  done: false,
  doneAt: null,
  createdAt: '',
  updatedAt: '',
  updatedBy: '',
};
const PATCH_KEYS = new Set(['title', 'start', 'end', 'content', 'priority', 'assigneeId', 'done', 'doneAt', 'checks']);

/** 端末に残っていた操作の形を確かめる（壊れた操作で共有データを壊さないため） */
export function isOp(x: unknown): x is Op {
  if (typeof x !== 'object' || x === null) return false;
  const o = x as Record<string, unknown>;
  if (o.type === 'add') return isTask(o.task);
  if (o.type === 'delete') return typeof o.id === 'string';
  if (o.type !== 'patch' || typeof o.id !== 'string' || typeof o.at !== 'string' || typeof o.by !== 'string') return false;
  const p = o.patch;
  if (typeof p !== 'object' || p === null || Array.isArray(p)) return false;
  if (!Object.keys(p).every((k) => PATCH_KEYS.has(k))) return false;
  const c = (p as Record<string, unknown>).checks;
  if (c !== undefined && (typeof c !== 'object' || c === null || !Object.entries(c).every(([k, v]) => (CHECK_KEYS as string[]).includes(k) && typeof v === 'boolean'))) return false;
  // 見本のタスクに当ててみて、正しいタスクのままか確かめる
  const [applied] = applyOps([PATCH_SAMPLE], [{ type: 'patch', id: 'x', patch: p as Patch, at: o.at, by: o.by }]);
  return isTask(applied);
}
