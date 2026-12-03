import { useEffect, useMemo, useRef, useState } from 'react';
import BackupBar from './BackupBar';
import TaskForm from './TaskForm';
import TaskItem from './TaskItem';
import { STORAGE_KEY, getStorage, loadTasks, saveTasks } from './storage';
import { createTask, filterTasks, localDateString, sortTasks, toggleDone, updateTask, type Filter, type Task } from './tasks';

const TABS: { key: Filter; label: string }[] = [
  { key: 'open', label: '未完了' },
  { key: 'done', label: '完了' },
  { key: 'all', label: 'すべて' },
];

const WARN_SAVE_FAILED = '保存に失敗しました。ブラウザの保存領域がいっぱいか、保存が許可されていません。';

export default function App() {
  const [storage] = useState(getStorage);
  const [initial] = useState(() => loadTasks(storage));
  const [tasks, setTasks] = useState<Task[]>(initial.tasks);
  const [filter, setFilter] = useState<Filter>('open');
  const [saveFailed, setSaveFailed] = useState(false);
  const [today, setToday] = useState(() => localDateString(new Date()));
  /** 読み込んだ直後・別タブから取り込んだ直後は書き戻さない */
  const skipSave = useRef(true);

  useEffect(() => {
    if (skipSave.current) {
      skipSave.current = false;
      return;
    }
    if (initial.readOnly) return;
    setSaveFailed(!saveTasks(storage, tasks));
  }, [storage, tasks, initial.readOnly]);

  // 同じ端末の別タブでの変更を取り込む（古い一覧で上書きして消さないため）
  useEffect(() => {
    if (!storage || initial.readOnly) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY) return;
      const r = loadTasks(storage);
      if (r.warning) return;
      skipSave.current = true;
      setTasks(r.tasks);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [storage, initial.readOnly]);

  // 日付が変わったら期限の表示を更新する
  useEffect(() => {
    const id = setInterval(() => setToday(localDateString(new Date())), 60_000);
    return () => clearInterval(id);
  }, []);

  const sorted = useMemo(() => sortTasks(tasks), [tasks]);
  const shown = filterTasks(sorted, filter);
  const counts = { open: filterTasks(tasks, 'open').length, done: filterTasks(tasks, 'done').length, all: tasks.length };

  const replace = (t: Task) => setTasks((ts) => ts.map((x) => (x.id === t.id ? t : x)));
  const warning = saveFailed && storage ? WARN_SAVE_FAILED : initial.warning;

  return (
    <main className="app">
      <header className="app-header">
        <h1>マイタスク</h1>
      </header>

      {warning && <p className="warning" role="alert">{warning}</p>}

      <TaskForm
        className="add-form"
        submitLabel="追加"
        onSubmit={(input) => {
          const t = createTask(input, new Date());
          if (!t) return false;
          setTasks((ts) => [...ts, t]);
          return true;
        }}
      />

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
            {tab.label} ({counts[tab.key]})
          </button>
        ))}
      </nav>

      {shown.length === 0 ? (
        <p className="empty">{filter === 'done' ? '完了したタスクはありません。' : 'タスクはありません。'}</p>
      ) : (
        <ul className="task-list">
          {shown.map((t) => (
            <TaskItem
              key={t.id}
              task={t}
              today={today}
              onToggle={() => replace(toggleDone(t, new Date()))}
              onUpdate={(input) => {
                const u = updateTask(t, input);
                if (!u) return false;
                replace(u);
                return true;
              }}
              onDelete={() => {
                if (window.confirm(`「${t.title}」を削除します。よろしいですか？`)) {
                  setTasks((ts) => ts.filter((x) => x.id !== t.id));
                }
              }}
            />
          ))}
        </ul>
      )}

      <BackupBar tasks={tasks} onImport={setTasks} />
    </main>
  );
}
