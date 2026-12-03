import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import StatusBar from './StatusBar';
import TaskForm, { emptyInput } from './TaskForm';
import TaskItem from './TaskItem';
import { GitHubClient } from './github';
import { REGISTER_URL, deviceName, loadRegistration, type Registration } from './registration';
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

function readLastAssignee(): string | null {
  try {
    return localStorage.getItem(LAST_ASSIGNEE_KEY) || null;
  } catch {
    return null;
  }
}
function writeLastAssignee(id: string | null): void {
  try {
    if (id) localStorage.setItem(LAST_ASSIGNEE_KEY, id);
    else localStorage.removeItem(LAST_ASSIGNEE_KEY);
  } catch {
    // 覚えられなくても動作に支障はない
  }
}

export default function App() {
  const [reg] = useState(() => loadRegistration());
  return (
    <main className="app">
      <header className="app-header">
        <h1>マイタスク</h1>
      </header>
      {reg ? (
        <SharedTasks reg={reg} />
      ) : (
        <section className="register">
          <p>このアプリは、行動予定ボードと同じ端末登録で使います。</p>
          <p>
            <strong>行動予定ボードで端末登録をしてください。</strong>登録が済んだら、このページを開き直してください。
          </p>
          <a className="register-link btn-main" href={REGISTER_URL}>
            行動予定ボードの端末登録を開く
          </a>
        </section>
      )}
    </main>
  );
}

function SharedTasks({ reg }: { reg: Registration }) {
  const [store, setStore] = useState<TaskStore | null>(null);

  useEffect(() => {
    const repoId = `${reg.owner}/${reg.repo}@${reg.branch}`;
    const s = new TaskStore(new GitHubClient(reg), deviceName(), window.localStorage, repoId);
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

  return store ? <TaskScreen store={store} /> : <p className="status">読み込み中…</p>;
}

function TaskScreen({ store }: { store: TaskStore }) {
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const [filter, setFilter] = useState<Filter>('open');
  const [assignee, setAssignee] = useState<AssigneeFilter>('all');
  const [today, setToday] = useState(() => localDateString(new Date()));
  const device = useMemo(() => deviceName(), []);

  // 日付が変わったら期限の表示を更新する
  useEffect(() => {
    const id = setInterval(() => setToday(localDateString(new Date())), 60_000);
    return () => clearInterval(id);
  }, []);

  const members = state.members;
  const activeMembers = (members ?? []).filter((m) => m.active);
  const defaultAssignee = () => {
    const last = readLastAssignee();
    return last && activeMembers.some((m) => m.id === last) ? last : null;
  };

  const sorted = useMemo(() => sortTasks(state.tasks), [state.tasks]);
  const shown = filterTasks(sorted, filter, assignee);
  const count = (f: Filter) => filterTasks(state.tasks, f, assignee).length;

  const at = () => new Date().toISOString();
  const patch = (id: string, p: Extract<Op, { type: 'patch' }>['patch']) => store.dispatch({ type: 'patch', id, patch: p, at: at(), by: device });

  return (
    <>
      <StatusBar state={state} />

      <TaskForm
        // メンバーが読めてから初期の担当者を決め直す
        key={members ? 'members' : 'no-members'}
        className="add-form"
        initial={emptyInput(defaultAssignee())}
        resetTo={() => emptyInput(defaultAssignee())}
        members={members}
        submitLabel="追加"
        disabled={state.readOnly}
        onSubmit={(input) => {
          const r = createTask(input, new Date(), device);
          if (!r.ok) return r.error;
          store.dispatch({ type: 'add', task: r.task });
          writeLastAssignee(r.task.assigneeId);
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
          {activeMembers.map((m) => (
            <option key={m.id} value={m.id}>
              担当：{m.name}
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
              members={members}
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
