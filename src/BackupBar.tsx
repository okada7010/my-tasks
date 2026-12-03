import { useRef, useState, type ChangeEvent } from 'react';
import { exportJson, parseImport } from './storage';
import { localDateString, type Task } from './tasks';

type Props = { tasks: Task[]; onImport: (tasks: Task[]) => void };

export default function BackupBar({ tasks, onImport }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  function download() {
    const now = new Date();
    const blob = new Blob([exportJson(tasks, now)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `my-tasks-${localDateString(now).replaceAll('-', '')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage({ kind: 'ok', text: `${tasks.length}件のタスクを書き出しました。` });
  }

  async function restore(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const r = parseImport(await file.text());
    if (!r.ok) {
      setMessage({ kind: 'error', text: r.error });
      return;
    }
    if (!window.confirm(`今のタスク（${tasks.length}件）を、バックアップのタスク（${r.tasks.length}件）に置き換えます。よろしいですか？`)) {
      return;
    }
    onImport(r.tasks);
    setMessage({ kind: 'ok', text: `${r.tasks.length}件のタスクを復元しました。` });
  }

  return (
    <section className="backup">
      <div className="backup-buttons">
        <button type="button" className="btn-sub" onClick={download}>
          バックアップを書き出す
        </button>
        <button type="button" className="btn-sub" onClick={() => fileRef.current?.click()}>
          バックアップから戻す
        </button>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={restore} />
      </div>
      {message && <p className={`backup-msg ${message.kind}`}>{message.text}</p>}
      <p className="backup-note">
        タスクはこの端末のブラウザの中だけに保存されます。端末を替えたりブラウザのデータを消したりすると消えるため、ときどき書き出しておいてください。
      </p>
    </section>
  );
}
