import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { PRIORITY_LABEL, type Priority, type TaskInput } from './tasks';

export const emptyInput = (assignee: string | null = null): TaskInput => ({
  title: '',
  start: null,
  end: null,
  content: '',
  priority: 'medium',
  assignee,
});

type Props = {
  className: string;
  initial: TaskInput;
  /** 担当者の候補（一度使った名前） */
  names: string[];
  submitLabel: string;
  disabled?: boolean;
  /** 受け付けたら null、受け付けなければエラー文 */
  onSubmit: (input: TaskInput) => string | null;
  /** 受け付けたあと入力欄を空に戻すか（追加フォーム） */
  resetTo?: () => TaskInput;
  onCancel?: () => void;
  /** 保存ボタンの前に置くもの（詳細のチェック項目など） */
  children?: ReactNode;
  /** 保存ボタンの左に置くもの（削除ボタンなど） */
  extraActions?: ReactNode;
};

export default function TaskForm(props: Props) {
  const { className, initial, names, submitLabel, disabled, onSubmit, resetTo, onCancel, children, extraActions } = props;
  const [v, setV] = useState<TaskInput>(initial);
  const [error, setError] = useState('');

  function submit(e: FormEvent) {
    e.preventDefault();
    if (disabled) return;
    const err = onSubmit(v);
    if (err) {
      setError(err);
      return;
    }
    setError('');
    if (resetTo) setV(resetTo());
  }

  const listId = useId();

  return (
    <form className={`task-form ${className}`} onSubmit={submit}>
      <fieldset disabled={disabled}>
        <input
          aria-label="件名"
          className="f-title"
          placeholder="件名"
          value={v.title}
          maxLength={200}
          onChange={(e) => setV({ ...v, title: e.target.value })}
        />
        <div className="f-range">
          <span className="f-label">期限</span>
          <input aria-label="開始日" type="date" value={v.start ?? ''} onChange={(e) => setV({ ...v, start: e.target.value || null })} />
          <span>〜</span>
          <input aria-label="終了日" type="date" value={v.end ?? ''} onChange={(e) => setV({ ...v, end: e.target.value || null })} />
        </div>
        <textarea
          aria-label="内容"
          placeholder="内容（任意）"
          rows={3}
          value={v.content}
          maxLength={4000}
          onChange={(e) => setV({ ...v, content: e.target.value })}
        />
        <div className="f-row">
          <label>
            優先度
            <select aria-label="優先度" value={v.priority} onChange={(e) => setV({ ...v, priority: e.target.value as Priority })}>
              {(['high', 'medium', 'low'] as const).map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABEL[p]}
                </option>
              ))}
            </select>
          </label>
          <label>
            担当者
            <input
              aria-label="担当者"
              placeholder="名前（任意）"
              list={listId}
              maxLength={50}
              value={v.assignee ?? ''}
              onChange={(e) => setV({ ...v, assignee: e.target.value || null })}
            />
          </label>
          <datalist id={listId}>
            {names.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </div>
        {children}
        {error && (
          <p className="f-error" role="alert">
            {error}
          </p>
        )}
        <div className="f-actions">
          {extraActions}
          <span className="spacer" />
          {onCancel && (
            <button type="button" className="btn-sub" onClick={onCancel}>
              閉じる
            </button>
          )}
          <button type="submit" className="btn-main">
            {submitLabel}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
