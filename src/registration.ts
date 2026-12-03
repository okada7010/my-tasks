/** タスク専用の非公開リポジトリへの接続情報（4桁の暗証番号で暗号化してアプリに入れる） */
export interface Registration {
  owner: string;
  repo: string;
  branch: string;
  token: string;
}

const PREFIX = 'MT1.';
const KEY_REG = 'my-tasks:v2:reg';
const NAME = /^[A-Za-z0-9_.-]+$/;
// shortcut: 4桁は総当たりで数秒で破れる。被害はタスク専用リポジトリに限る前提（設計書 9 章）。守りたい情報を扱うなら長い合言葉かログインに変える
const ITERATIONS = 200_000;

export function isPin(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

function isValid(r: Partial<Registration>): r is Registration {
  return (
    typeof r.owner === 'string' && NAME.test(r.owner) &&
    typeof r.repo === 'string' && NAME.test(r.repo) &&
    typeof r.branch === 'string' && r.branch.length > 0 && !/\s/.test(r.branch) &&
    typeof r.token === 'string' && r.token.length > 0 && !/\s/.test(r.token)
  );
}

const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function fromB64(s: string): Uint8Array<ArrayBuffer> {
  const p = s.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(p + '==='.slice((p.length + 3) % 4)), (c) => c.charCodeAt(0));
}

async function deriveKey(pin: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
}

/** 接続情報を4桁で暗号化する（#/setup 画面で使う。端末の外には何も送らない） */
export async function lockRegistration(reg: Registration, pin: string): Promise<string> {
  if (!isValid(reg)) throw new Error('リポジトリ名・ブランチ・鍵の形式が正しくありません');
  if (!isPin(pin)) throw new Error('暗証番号は4桁の数字にしてください');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify({ o: reg.owner, r: reg.repo, b: reg.branch, t: reg.token }));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deriveKey(pin, salt), plain));
  return PREFIX + [salt, iv, cipher].map(toB64).join('.');
}

/** 4桁で接続情報を取り出す。違えば「暗証番号が違います」 */
export async function unlockRegistration(blob: string, pin: string): Promise<Registration> {
  const parts = blob.trim().startsWith(PREFIX) ? blob.trim().slice(PREFIX.length).split('.') : [];
  if (parts.length !== 3) throw new Error('鍵の設定が正しくありません。管理者に連絡してください。');
  const [salt, iv, cipher] = parts.map(fromB64);
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await deriveKey(pin, salt), cipher);
  } catch {
    throw new Error('暗証番号が違います');
  }
  const p = JSON.parse(new TextDecoder().decode(plain)) as Record<string, unknown>;
  const reg = { owner: p.o, repo: p.r, branch: p.b, token: p.t } as Partial<Registration>;
  if (!isValid(reg)) throw new Error('鍵の設定が正しくありません。管理者に連絡してください。');
  return reg;
}

export function loadRegistration(storage: Storage = window.localStorage): Registration | null {
  try {
    const raw = storage.getItem(KEY_REG);
    const reg = raw ? (JSON.parse(raw) as Partial<Registration>) : null;
    return reg && isValid(reg) ? reg : null;
  } catch {
    return null;
  }
}

export function saveRegistration(reg: Registration, storage: Storage = window.localStorage): void {
  storage.setItem(KEY_REG, JSON.stringify(reg));
}

/** 端末に覚えた接続情報を消す（鍵を作り直したとき、4桁を入れ直すため） */
export function clearRegistration(storage: Storage = window.localStorage): void {
  storage.removeItem(KEY_REG);
}
