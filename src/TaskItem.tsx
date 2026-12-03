import { useState } from 'react';
import TaskForm from './TaskForm';
import type { Member } from './members';
import { CHECK_KEYS, CHECK_LABEL, PRIORITY_LABEL, dueStatus, formatRange, type CheckKey, type Task, type TaskInput } from './tasks';

type Props = {
  task: Task;
  today: string;
  members: Member[] | null;
  readOnly: boolean;
  onToggle: () => void;
  onCheck: (key: CheckKey, value: boolean) => void;
  /** 開いた時点のタスクと入力を渡す。受け付けたら null、だめならエラー文 */
  onSave: (before: Task, input: TaskInput) => string | null;
  onDelete: () => void;
};

const DUE_NOTE = { overdue: '（期限切れ）', today: '（期間中）', normal: '', none: '' } as const;

export function assigneeName(task: Task, members: Member[] | null): string {
  if (!task.assigneeId) return '';
  return members?.find((m) => m.id === task.assigneeId)?.name ?? '（不明）';
}

export default function TaskItem({ task, today, members, readOnly, onToggle, onCheck, onSave, onDelete }: Props) {
  /** 開いた時点のタスク（保存時は、これと比べて変えた項目だけを送る） */
  const [openedFrom, setOpenedFrom] = useState<Task | null>(null);
  const status = dueStatus(task, today);
  const range = formatRange(task);
  const doneCount = CHECK_KEYS.filter((k) => task.checks[k]).length;
  const name = assigneeName(task, members);

  return (
    <li className={`task due-${status}${task.done ? ' done' : ''}${openedFrom ? ' open' : ''}`}>
      <div className="task-row">
        <input
          type="checkbox"
          className="task-check"
          checked={task.done}
          disabled={readOnly}
          aria-label={task.done ? `「${task.title}」を未完了に戻す` : `「${task.title}」を完了にする`}
          onChange={onToggle}
        />
        <div className="task-body">
          <div className="task-title">{task.title}</div>
          <div className="task-meta">
            <span className={`prio prio-${task.priority}`}>優先度 {PRIORITY_LABEL[task.priority]}</span>
            {range && (
              <span className="due">
                期限 {range}
                {DUE_NOTE[status]}
              </span>
            )}
            {name && <span className="assignee">担当 {name}</span>}
            <span className={`checks-progress${doneCount === CHECK_KEYS.length ? ' all' : ''}`}>
              手続き {doneCount}/{CHECK_KEYS.length}
            </span>
          </div>
        </div>
        <button
          type="button"
          className="btn-sub"
          aria-expanded={openedFrom !== null}
          aria-label={openedFrom ? `「${task.title}」を閉じる` : `「${task.title}」を開く`}
          onClick={() => setOpenedFrom(openedFrom ? null : task)}
        >
          {openedFrom ? '閉じる' : '詳細'}
        </button>
      </div>

      {openedFrom && (
        <TaskForm
          className="edit-form"
          initial={{
            title: openedFrom.title,
            start: openedFrom.start,
            end: openedFrom.end,
            content: openedFrom.content,
            priority: openedFrom.priority,
            assigneeId: openedFrom.assigneeId,
          }}
          members={members}
          submitLabel="保存"
          disabled={readOnly}
          onSubmit={(input) => {
            const err = onSave(openedFrom, input);
            if (!err) setOpenedFrom(null);
            return err;
          }}
          onCancel={() => setOpenedFrom(null)}
          extraActions={
            <button type="button" className="btn-danger" aria-label={`「${task.title}」を削除`} onClick={onDelete}>
              削除
            </button>
          }
        >
          <div className="checks" role="group" aria-label="手続き（チェックで済み）">
            {CHECK_KEYS.map((k) => (
              <label key={k} className={task.checks[k] ? 'checked' : ''}>
                <input type="checkbox" aria-label={CHECK_LABEL[k]} checked={task.checks[k]} onChange={(e) => onCheck(k, e.target.checked)} />
                {CHECK_LABEL[k]}
                {task.checks[k] && <span className="check-done">済</span>}
              </label>
            ))}
          </div>
        </TaskForm>
      )}
    </li>
  );
}
