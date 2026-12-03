import type { Task } from './tasks';

export const STORAGE_KEY = 'my-tasks:v1';
export const BROKEN_KEY = 'my-tasks:v1:broken';

const APP = 'my-tasks';
const VERSION = 1;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

export const WARN_NO_STORAGE =
  'この端末（ブラウザ）では保存できません。プライベートモードの場合は通常のウィンドウで開いてください。閉じると入力したタスクは消えます。';
export const WARN_BROKEN =
  '保存データが読めなかったため、空の状態で開きました。バックアップがあれば「バックアップから戻す」で復元してください。';

export const WARN_READ_ONLY =
  '保存データが読めず、退避もできなかったため、元のデータを残すために保存を止めています。この画面で入力したタスクは保存されません。';

export function getStorage(): Storage | null {
  try {
    const s = window.localStorage;
    const probe = `${STORAGE_KEY}:probe`;
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

export function isTask(x: unknown): x is Task {
  if (typeof x !== 'object' || x === null) return false;
  const t = x as Record<string, unknown>;
  return (
    typeof t.id === 'string' &&
    typeof t.title === 'string' &&
    t.title.trim() !== '' &&
    (t.due === null || (typeof t.due === 'string' && YMD.test(t.due))) &&
    (t.priority === 'high' || t.priority === 'medium' || t.priority === 'low') &&
    typeof t.memo === 'string' &&
    typeof t.done === 'boolean' &&
    typeof t.createdAt === 'string' &&
    (t.doneAt === null || typeof t.doneAt === 'string')
  );
}

function isTaskArray(x: unknown): x is Task[] {
  return Array.isArray(x) && x.every(isTask);
}

export type LoadResult = { tasks: Task[]; warning: string | null; readOnly: boolean };

export function loadTasks(storage: Storage | null): LoadResult {
  if (!storage) return { tasks: [], warning: WARN_NO_STORAGE, readOnly: false };
  let raw: string | null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return { tasks: [], warning: WARN_NO_STORAGE, readOnly: false };
  }
  if (raw === null) return { tasks: [], warning: null, readOnly: false };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isTaskArray(parsed)) return { tasks: parsed, warning: null, readOnly: false };
  } catch {
    // 下で壊れたデータとして扱う
  }
  try {
    storage.setItem(BROKEN_KEY, raw);
  } catch {
    // 退避できなければ、元データを残すため保存を止める
    return { tasks: [], warning: WARN_READ_ONLY, readOnly: true };
  }
  return { tasks: [], warning: WARN_BROKEN, readOnly: false };
}

export function saveTasks(storage: Storage | null, tasks: Task[]): boolean {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(tasks));
    return true;
  } catch {
    return false;
  }
}

export function exportJson(tasks: Task[], now: Date): string {
  return JSON.stringify({ app: APP, version: VERSION, exportedAt: now.toISOString(), tasks }, null, 2);
}

export function parseImport(text: string): { ok: true; tasks: Task[] } | { ok: false; error: string } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'ファイルの形式が正しくありません（マイタスクのバックアップファイルを選んでください）。' };
  }
  const d = data as Record<string, unknown> | null;
  if (typeof d !== 'object' || d === null || d.app !== APP || d.version !== VERSION) {
    return { ok: false, error: 'マイタスクのバックアップファイルではありません。' };
  }
  if (!isTaskArray(d.tasks)) {
    return { ok: false, error: 'バックアップファイルの中身が壊れているため、読み込めません。' };
  }
  return { ok: true, tasks: d.tasks };
}
