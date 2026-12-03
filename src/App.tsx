import { useEffect, useMemo, useState, useSyncExternalStore, type FormEvent } from 'react';
import StatusBar from './StatusBar';
import TaskForm, { emptyInput } from './TaskForm';
import TaskItem from './TaskItem';
import { GitHubClient } from './github';
import { LOCKED_KEY } from './lockedKey';
import { clearRegistration, isPin, loadRegistration, lockRegistration, saveRegistration, unlockRegistration, type Registration } from './registration';
import { TaskStore } from './store';
import {
  createTask,
  diffPatch,
  filterTasks,
  localDateString,
  sortTasks,
  togglePatch,
  validateInput,
  type AssigneeFilter,
  type Filter,
  type Op,
} from './tasks';

const TABS: { key: Filter; label: string }[] = [
  { key: 'open', label: '未完了' },
  { key: 'done', label: '完了' },
  { key: 'all', label: 'すべて' },
];

const LAST_ASSIGNEE_KEY = 'my-tasks:v2:lastAssignee';
/** 保存の記録に残す更新者名（端末名は持たない） */
const DEVICE = 'マイタスク';

function readLastAssignee(): string | null {
  try {
    return localStorage.getItem(LAST_ASSIGNEE_KEY) || null;
  } catch {
    return null;
  }
}
function writeLastAssignee(name: string | null): void {
  try {
    if (name) localStorage.setItem(LAST_ASSIGNEE_KEY, name);
    else localStorage.removeItem(LAST_ASSIGNEE_KEY);
  } catch {
    // 覚えられなくても動作に支障はない
  }
}

export default function App({ lockedKey = LOCKED_KEY }: { lockedKey?: string }) {
  const [reg, setReg] = useState(() => loadRegistration());
  const setup = window.location.hash === '#/setup';
  return (
    <main className="app">
      <header className="app-header">
        <h1>マイタスク</h1>
      </header>
      {setup ? <SetupPage /> : reg ? <SharedTasks reg={reg} onReset={() => { clearRegistration(); setReg(null); }} /> : <UnlockPage lockedKey={lockedKey} onUnlocked={setReg} />}
    </main>
  );
}

function UnlockPage({ lockedKey, onUnlocked }: { lockedKey: string; onUnlocked: (reg: Registration) => void }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (!lockedKey) {
    return <p className="register">準備中です。管理者が鍵を設定するまでお待ちください。</p>;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!isPin(pin)) {
      setError('暗証番号は4桁の数字です。');
      return;
    }
    setBusy(true);
    try {
      const reg = await unlockRegistration(lockedKey, pin);
      saveRegistration(reg);
      onUnlocked(reg);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <form className="register unlock" onSubmit={submit}>
      <p>暗証番号（4桁）を入れてください。この端末では次回から入力不要です。</p>
      <input
        aria-label="暗証番号"
        className="pin"
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={4}
        value={pin}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
      />
      <button type="submit" className="btn-main" disabled={busy}>
        {busy ? '確認中…' : '開く'}
      </button>
      {error && (
        <p className="f-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/** 管理者用：接続情報を4桁で暗号化した文字列を作る（端末の中だけで計算し、どこにも送らない） */
function SetupPage() {
  const [v, setV] = useState({ owner: '', repo: '', branch: 'main', token: '', pin: '' });
  const [out, setOut] = useState('');
  const [error, setError] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setOut('');
    if (!/^(github_pat_|ghp_)/.test(v.token.trim())) {
      setError('鍵は github_pat_ で始まる文字列です。鍵の名前ではなく、作成直後に表示される鍵そのものを貼ってください。');
      return;
    }
    try {
      setOut(await lockRegistration({ owner: v.owner.trim(), repo: v.repo.trim(), branch: v.branch.trim(), token: v.token.trim() }, v.pin));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const field = (label: string, key: keyof typeof v, type = 'text') => (
    <label>
      {label}
      <input aria-label={label} type={type} autoComplete="off" value={v[key]} onChange={(e) => setV({ ...v, [key]: e.target.value })} />
    </label>
  );

  return (
    <form className="task-form setup" onSubmit={submit}>
      <fieldset>
        <p>管理者用：タスク専用リポジトリの情報と4桁を入れて、暗号文を作ります。入力はこの端末の外へは送りません。</p>
        {field('所有者', 'owner')}
        {field('リポジトリ名', 'repo')}
        {field('ブランチ', 'branch')}
        {field('鍵', 'token', 'password')}
        {field('暗証番号（4桁）', 'pin', 'password')}
        {error && (
          <p className="f-error" role="alert">
            {error}
          </p>
        )}
        <div className="f-actions">
          <span className="spacer" />
          <button type="submit" className="btn-main">
            暗号文を作る
          </button>
        </div>
        <textarea aria-label="作成した暗号文" readOnly rows={4} value={out} placeholder="ここに暗号文が出ます。src/lockedKey.ts の '' の中に貼ってください。" />
      </fieldset>
    </form>
  );
}

function SharedTasks({ reg, onReset }: { reg: Registration; onReset: () => void }) {
  const [store, setStore] = useState<TaskStore | null>(null);

  useEffect(() => {
    const repoId = `${reg.owner}/${reg.repo}@${reg.branch}`;
    const s = new TaskStore(new GitHubClient(reg), DEVICE, window.localStorage, repoId);
    setStore(s);
    void s.start();
    const onVisible = () => s.setVisible(document.visibilityState !== 'hidden');
    const onHide = () => {
      s.markClosed();
      void s.flush();
    };
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) s.markOpen();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pagehide', onHide);
    window.addEventListener('pageshow', onShow);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('pageshow', onShow);
      s.stop();
    };
  }, [reg]);

  return store ? <TaskScreen store={store} onReset={onReset} /> : <p className="status">読み込み中…</p>;
}

function TaskScreen({ store, onReset }: { store: TaskStore; onReset: () => void }) {
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const [filter, setFilter] = useState<Filter>('open');
  const [assignee, setAssignee] = useState<AssigneeFilter>('all');
  const [today, setToday] = useState(() => localDateString(new Date()));

  // 日付が変わったら期限の表示を更新する
  useEffect(() => {
    const id = setInterval(() => setToday(localDateString(new Date())), 60_000);
    return () => clearInterval(id);
  }, []);

  /** 一度使った担当者名（候補と絞り込みに使う） */
  const names = useMemo(
    () => [...new Set(state.tasks.map((t) => t.assignee).filter((n): n is string => !!n))].sort((a, b) => a.localeCompare(b, 'ja')),
    [state.tasks],
  );

  const sorted = useMemo(() => sortTasks(state.tasks), [state.tasks]);
  const shown = filterTasks(sorted, filter, assignee);
  const count = (f: Filter) => filterTasks(state.tasks, f, assignee).length;

  const at = () => new Date().toISOString();
  const patch = (id: string, p: Extract<Op, { type: 'patch' }>['patch']) => store.dispatch({ type: 'patch', id, patch: p, at: at(), by: DEVICE });

  return (
    <>
      <StatusBar state={state} onReset={onReset} />

      <TaskForm
        className="add-form"
        initial={emptyInput(readLastAssignee())}
        resetTo={() => emptyInput(readLastAssignee())}
        names={names}
        submitLabel="追加"
        disabled={state.readOnly}
        onSubmit={(input) => {
          const r = createTask(input, new Date(), DEVICE);
          if (!r.ok) return r.error;
          store.dispatch({ type: 'add', task: r.task });
          writeLastAssignee(r.task.assignee);
          return null;
        }}
      />

      <div className="list-tools">
        <nav className="tabs" role="tablist">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={filter === tab.key}
              className={filter === tab.key ? 'tab active' : 'tab'}
              onClick={() => setFilter(tab.key)}
            >
              {tab.label} ({count(tab.key)})
            </button>
          ))}
        </nav>
        <select aria-label="担当者で絞り込み" className="assignee-filter" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
          <option value="all">担当：全員</option>
          <option value="none">担当：未設定</option>
          {names.map((n) => (
            <option key={n} value={n}>
              担当：{n}
            </option>
          ))}
        </select>
      </div>

      {shown.length === 0 ? (
        <p className="empty">{state.status === 'loading' ? '読み込み中…' : filter === 'done' ? '完了したタスクはありません。' : 'タスクはありません。'}</p>
      ) : (
        <ul className="task-list">
          {shown.map((t) => (
            <TaskItem
              key={t.id}
              task={t}
              today={today}
              names={names}
              readOnly={state.readOnly}
              onToggle={() => patch(t.id, togglePatch(t, new Date()))}
              onCheck={(k, value) => patch(t.id, { checks: { [k]: value } })}
              onSave={(before, input) => {
                const v = validateInput(input);
                if (!v.ok) return v.error;
                const p = diffPatch(before, v.value);
                if (Object.keys(p).length > 0) patch(t.id, p);
                return null;
              }}
              onDelete={() => {
                if (window.confirm(`「${t.title}」を削除します。よろしいですか？`)) {
                  store.dispatch({ type: 'delete', id: t.id });
                }
              }}
            />
          ))}
        </ul>
      )}
    </>
  );
}
