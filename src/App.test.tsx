import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { FakeGitHub } from './fakeGitHub';
import { TASKS_PATH } from './github';
import { loadRegistration, lockRegistration, saveRegistration } from './registration';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const REG = { owner: 'acme', repo: 'board-data', branch: 'main', token: 'good-token' };
let container: HTMLDivElement;
let root: Root | null = null;
let fake: FakeGitHub;

const settle = () =>
  act(async () => {
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(10);
    else await new Promise((r) => setTimeout(r, 10));
  });

async function mount(lockedKey = '') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(<App lockedKey={lockedKey} />));
  await settle();
}
function unmount() {
  act(() => root!.unmount());
  container.remove();
  root = null;
}

function setValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}
const q = <T extends Element>(sel: string, from: ParentNode = container) => from.querySelector<T>(sel);
const byLabel = <T extends HTMLElement = HTMLElement>(label: string, from: ParentNode = container) => q<T>(`[aria-label="${label}"]`, from)!;
const titles = () => Array.from(container.querySelectorAll('.task-title')).map((e) => e.textContent);
const stored = () => JSON.parse(fake.text(TASKS_PATH) ?? '{"tasks":[]}').tasks as { title: string; assignee: string | null }[];

async function add(fields: { title: string; start?: string; end?: string; priority?: string; assignee?: string }) {
  const form = q<HTMLFormElement>('form.add-form')!;
  act(() => setValue(byLabel<HTMLInputElement>('件名', form), fields.title));
  if (fields.start) act(() => setValue(byLabel<HTMLInputElement>('開始日', form), fields.start!));
  if (fields.end) act(() => setValue(byLabel<HTMLInputElement>('終了日', form), fields.end!));
  if (fields.priority) act(() => setValue(byLabel<HTMLSelectElement>('優先度', form), fields.priority!));
  if (fields.assignee) act(() => setValue(byLabel<HTMLInputElement>('担当者', form), fields.assignee!));
  act(() => form.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date(2026, 11, 5, 9, 0));
  localStorage.clear();
  window.location.hash = '';
  fake = new FakeGitHub();
  vi.stubGlobal('fetch', fake.fetch);
});
afterEach(() => {
  if (root) unmount();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('4桁で開く', () => {
  // 暗号の計算（PBKDF2）は実時間で進むので、本物のタイマーで待つ
  beforeEach(() => vi.useRealTimers());
  async function enterPin(pin: string) {
    act(() => setValue(byLabel<HTMLInputElement>('暗証番号'), pin));
    await act(async () => {
      q<HTMLFormElement>('form.unlock')!.requestSubmit();
    });
    for (let i = 0; i < 250 && !q('form.add-form') && !q('.unlock .f-error'); i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
    }
  }

  it('鍵が設定されていなければ準備中と出す', async () => {
    await mount('');
    expect(container.textContent).toContain('準備中');
    expect(q('form.add-form')).toBeNull();
  });

  it('違う4桁では開かない', async () => {
    await mount(await lockRegistration(REG, '1234'));
    await enterPin('0000');
    expect(container.textContent).toContain('暗証番号が違います');
    expect(q('form.add-form')).toBeNull();
    expect(loadRegistration()).toBeNull();
  });

  it('正しい4桁で開き、端末に覚える', async () => {
    await mount(await lockRegistration(REG, '1234'));
    await enterPin('1234');
    expect(q('form.add-form')).not.toBeNull();
    expect(loadRegistration()).toEqual(REG);
  });
});

describe('暗号文の作成画面', () => {
  beforeEach(() => vi.useRealTimers());
  it('#/setup で作成でき、作った暗号文は同じ4桁で開ける', async () => {
    window.location.hash = '#/setup';
    await mount('');
    act(() => setValue(byLabel<HTMLInputElement>('所有者'), 'acme'));
    act(() => setValue(byLabel<HTMLInputElement>('リポジトリ名'), 'board-data'));
    act(() => setValue(byLabel<HTMLInputElement>('鍵'), 'github_pat_test'));
    act(() => setValue(byLabel<HTMLInputElement>('暗証番号（4桁）'), '4321'));
    await act(async () => {
      q<HTMLFormElement>('form.setup')!.requestSubmit();
    });
    let out = '';
    for (let i = 0; i < 250 && !out; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      out = byLabel<HTMLTextAreaElement>('作成した暗号文').value;
    }
    expect(out.startsWith('MT1.')).toBe(true);
    expect(out).not.toContain('github_pat_test');
    // 作成画面は通信しない
    expect(fake.calls).toHaveLength(0);
  });
});

describe('開いた端末', () => {
  beforeEach(() => saveRegistration(REG));

  it('追加すると一覧に出て、5秒後に保存される', async () => {
    await mount();
    await add({ title: '見積作成' });
    expect(titles()).toEqual(['見積作成']);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(stored().map((t) => t.title)).toEqual(['見積作成']);
  });

  it('優先度の高いものが上に並ぶ', async () => {
    await mount();
    await add({ title: '低い仕事', priority: 'low' });
    await add({ title: '高い仕事', priority: 'high' });
    expect(titles()).toEqual(['高い仕事', '低い仕事']);
  });

  it('開始日が終了日より後なら追加しない', async () => {
    await mount();
    await add({ title: '逆転', start: '2026-12-10', end: '2026-12-05' });
    expect(titles()).toEqual([]);
    expect(container.textContent).toContain('開始日が終了日より後');
  });

  it('期限は yyyy/mm/dd〜yyyy/mm/dd で表示する', async () => {
    await mount();
    await add({ title: '出張', start: '2026-12-05', end: '2026-12-10' });
    expect(container.textContent).toContain('2026/12/05〜2026/12/10');
  });

  it('詳細でチェックを付けると行に進み具合が出る', async () => {
    await mount();
    await add({ title: '出張' });
    act(() => byLabel('「出張」を開く').click());
    const form = q<HTMLFormElement>('form.edit-form')!;
    act(() => byLabel<HTMLInputElement>('資料の提出', form).click());
    expect(q('.checks-progress')!.textContent).toContain('1/4');
  });

  it('詳細で件名を変えて保存できる', async () => {
    await mount();
    await add({ title: '見積作成' });
    act(() => byLabel('「見積作成」を開く').click());
    const form = q<HTMLFormElement>('form.edit-form')!;
    act(() => setValue(byLabel<HTMLInputElement>('件名', form), '見積作成（改）'));
    act(() => form.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    expect(titles()).toEqual(['見積作成（改）']);
  });

  it('担当者は手入力で、使った名前が候補と絞り込みに出る', async () => {
    await mount();
    await add({ title: '一郎の仕事', assignee: ' 架空一郎 ' });
    await add({ title: '二郎の仕事', assignee: '架空二郎' });
    expect(container.textContent).toContain('担当 架空一郎');
    const options = Array.from(container.querySelectorAll('datalist option')).map((o) => (o as HTMLOptionElement).value);
    expect(options).toContain('架空一郎');
    act(() => setValue(byLabel<HTMLSelectElement>('担当者で絞り込み'), '架空二郎'));
    expect(titles()).toEqual(['二郎の仕事']);
  });

  it('完了にすると未完了タブから消える', async () => {
    await mount();
    await add({ title: '見積作成' });
    act(() => byLabel<HTMLInputElement>('「見積作成」を完了にする').click());
    expect(titles()).toEqual([]);
  });

  it('削除は確認で OK のときだけ', async () => {
    await mount();
    await add({ title: '見積作成' });
    act(() => byLabel('「見積作成」を開く').click());
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    act(() => byLabel('「見積作成」を削除').click());
    expect(titles()).toEqual(['見積作成']);
    confirm.mockReturnValue(true);
    act(() => byLabel('「見積作成」を削除').click());
    expect(titles()).toEqual([]);
  });

  it('データが壊れていれば読み取り専用で、入力できない', async () => {
    fake.put(TASKS_PATH, '{壊れ');
    await mount();
    expect(container.textContent).toContain('読み取り専用');
    // fieldset ごと無効にしているので、要素の disabled ではなく :disabled で確かめる
    expect(byLabel<HTMLInputElement>('件名').matches(':disabled')).toBe(true);
  });
});

describe('鍵が無効になったとき', () => {
  it('暗証番号を入れ直せる', async () => {
    saveRegistration({ ...REG, token: 'old-token' });
    await mount(await lockRegistration(REG, '1234'));
    expect(container.textContent).toContain('鍵が無効です');
    act(() => byLabel('暗証番号を入れ直す').click());
    expect(loadRegistration()).toBeNull();
    expect(q('form.unlock')).not.toBeNull();
  });
});

describe('暗号文の作成画面の入力チェック', () => {
  it('鍵の形でなければ作らない', async () => {
    window.location.hash = '#/setup';
    await mount('');
    act(() => setValue(byLabel<HTMLInputElement>('所有者'), 'acme'));
    act(() => setValue(byLabel<HTMLInputElement>('リポジトリ名'), 'board-data'));
    act(() => setValue(byLabel<HTMLInputElement>('鍵'), 'my-tasks-key'));
    act(() => setValue(byLabel<HTMLInputElement>('暗証番号（4桁）'), '4321'));
    await act(async () => {
      q<HTMLFormElement>('form.setup')!.requestSubmit();
    });
    expect(container.textContent).toContain('github_pat_ で始まる');
    expect(byLabel<HTMLTextAreaElement>('作成した暗号文').value).toBe('');
  });
});
