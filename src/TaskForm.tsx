import { useState, type FormEvent } from 'react';
import { PRIORITY_LABEL, type Priority, type TaskInput } from './tasks';

const EMPTY: TaskInput = { title: '', due: null, priority: 'medium', memo: '' };

type Props = {
  className: string;
  initial?: TaskInput;
  submitLabel: string;
  /** 受け付けたら true（フォームを空に戻す／閉じる） */
  onSubmit: (input: TaskInput) => boolean;
  onCancel?: () => void;
};

export default function TaskForm({ className, initial, submitLabel, onSubmit, onCancel }: Props) {
  const [v, setV] = useState<TaskInput>(initial ?? EMPTY);
  const [error, setError] = useState('');

  function submit(e: FormEvent) {
    e.preventDefault();
    if (onSubmit(v)) {
      if (!initial) setV(EMPTY);
      setError('');
    } else {
      setError('タイトルを入力してください。');
    }
  }

  return (
    <form className={`task-form ${className}`} onSubmit={submit}>
      <input
        aria-label="タイトル"
        className="f-title"
        placeholder="やることを入力"
        value={v.title}
        maxLength={200}
        onChange={(e) => setV({ ...v, title: e.target.value })}
      />
      <div className="f-row">
        <label>
          期限
          <input type="date" value={v.due ?? ''} onChange={(e) => setV({ ...v, due: e.target.value || null })} />
        </label>
        <label>
          優先度
          <select value={v.priority} onChange={(e) => setV({ ...v, priority: e.target.value as Priority })}>
            {(['high', 'medium', 'low'] as const).map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <textarea
        aria-label="メモ"
        placeholder="メモ（任意）"
        rows={2}
        value={v.memo}
        maxLength={2000}
        onChange={(e) => setV({ ...v, memo: e.target.value })}
      />
      {error && <p className="f-error">{error}</p>}
      <div className="f-actions">
        {onCancel && (
          <button type="button" className="btn-sub" onClick={onCancel}>
            やめる
          </button>
        )}
        <button type="submit" className="btn-main">
          {submitLabel}
        </button>
      </div>
    </form>
  );
}
