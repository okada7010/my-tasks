import { useState } from 'react';
import TaskForm from './TaskForm';
import { PRIORITY_LABEL, dueStatus, formatDate, type Task, type TaskInput } from './tasks';

type Props = {
  task: Task;
  today: string;
  onToggle: () => void;
  onUpdate: (input: TaskInput) => boolean;
  onDelete: () => void;
};

const DUE_NOTE = { overdue: '（期限切れ）', today: '（今日まで）', normal: '', none: '' } as const;

export default function TaskItem({ task, today, onToggle, onUpdate, onDelete }: Props) {
  const [editing, setEditing] = useState(false);

  if (editing) {
    return (
      <li className="task editing">
        <TaskForm
          className="edit-form"
          initial={{ title: task.title, due: task.due, priority: task.priority, memo: task.memo }}
          submitLabel="保存"
          onSubmit={(input) => {
            const ok = onUpdate(input);
            if (ok) setEditing(false);
            return ok;
          }}
          onCancel={() => setEditing(false)}
        />
      </li>
    );
  }

  const status = dueStatus(task, today);
  return (
    <li className={`task due-${status}${task.done ? ' done' : ''}`}>
      <input
        type="checkbox"
        className="task-check"
        checked={task.done}
        aria-label={task.done ? `「${task.title}」を未完了に戻す` : `「${task.title}」を完了にする`}
        onChange={onToggle}
      />
      <div className="task-body">
        <div className="task-title">{task.title}</div>
        <div className="task-meta">
          <span className={`prio prio-${task.priority}`}>優先度 {PRIORITY_LABEL[task.priority]}</span>
          {task.due && (
            <span className="due">
              期限 {formatDate(task.due)}
              {DUE_NOTE[status]}
            </span>
          )}
        </div>
        {task.memo && <div className="task-memo">{task.memo}</div>}
      </div>
      <div className="task-actions">
        <button type="button" className="btn-sub" aria-label={`「${task.title}」を編集`} onClick={() => setEditing(true)}>
          編集
        </button>
        <button type="button" className="btn-danger" aria-label={`「${task.title}」を削除`} onClick={onDelete}>
          削除
        </button>
      </div>
    </li>
  );
}
