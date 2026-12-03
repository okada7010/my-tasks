import type { StoreState } from './store';

export function statusText(s: StoreState): string {
  switch (s.status) {
    case 'loading':
      return '読み込み中…';
    case 'saving':
      return '保存中…';
    case 'pending':
      return `未送信 ${s.pendingCount}件（まもなく保存します）`;
    case 'offline':
      return `通信できません。未送信 ${s.pendingCount}件は、通信が戻ったら送ります。`;
    case 'rate-limited':
      return '通信回数の制限中です。しばらく待ってから再開します。';
    case 'unauthorized':
      return '鍵が無効です。管理者が鍵を作り直した場合は、暗証番号を入れ直してください。';
    case 'corrupt':
      return 'データファイルが壊れているため、読み取り専用で開いています。管理者に連絡してください。';
    default:
      return '';
  }
}

export default function StatusBar({ state, onReset }: { state: StoreState; onReset?: () => void }) {
  const text = statusText(state);
  if (!text) return null;
  const alert = ['offline', 'rate-limited', 'unauthorized', 'corrupt'].includes(state.status);
  return (
    <p className={alert ? 'status warning' : 'status'} role={alert ? 'alert' : 'status'}>
      {text}
      {state.status === 'unauthorized' && onReset && (
        <button type="button" className="btn-sub" aria-label="暗証番号を入れ直す" onClick={onReset}>
          暗証番号を入れ直す
        </button>
      )}
    </p>
  );
}
