/** 行動予定ボードで端末に登録した情報（同じドメインなので localStorage を共有している） */
export interface Registration {
  owner: string;
  repo: string;
  branch: string;
  token: string;
}

const PREFIX = 'YB1.';
const KEY_REG = 'yb.reg';
const KEY_DEVICE = 'yb.device';
const NAME = /^[A-Za-z0-9_.-]+$/;

export const REGISTER_URL = 'https://okada7010.github.io/yotei-board/#/register';

function fail(): Error {
  return new Error('登録コードの形式が正しくありません');
}

function fromBase64Url(b64: string): string {
  const padded = b64.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(padded + '==='.slice((padded.length + 3) % 4));
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

function isValid(r: Partial<Registration>): r is Registration {
  return (
    typeof r.owner === 'string' && NAME.test(r.owner) &&
    typeof r.repo === 'string' && NAME.test(r.repo) &&
    typeof r.branch === 'string' && r.branch.length > 0 && !/\s/.test(r.branch) &&
    typeof r.token === 'string' && r.token.length > 0 && !/\s/.test(r.token)
  );
}

/** ボードの decodeRegistration と同じ解読 */
export function decodeRegistration(code: string): Registration {
  const trimmed = code.trim();
  if (!trimmed.startsWith(PREFIX)) throw fail();
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(trimmed.slice(PREFIX.length)));
  } catch {
    throw fail();
  }
  if (typeof parsed !== 'object' || parsed === null) throw fail();
  const p = parsed as Record<string, unknown>;
  const reg = { owner: p.o, repo: p.r, branch: p.b, token: p.t } as Partial<Registration>;
  if (!isValid(reg)) throw fail();
  return reg;
}

function storageOrNull(storage?: Storage): Storage | null {
  if (storage) return storage;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadRegistration(storage?: Storage): Registration | null {
  try {
    const raw = storageOrNull(storage)?.getItem(KEY_REG);
    return raw ? decodeRegistration(raw) : null;
  } catch {
    return null;
  }
}

export function deviceName(storage?: Storage): string {
  try {
    const name = storageOrNull(storage)?.getItem(KEY_DEVICE)?.trim();
    return name || '（未設定）';
  } catch {
    return '（未設定）';
  }
}
