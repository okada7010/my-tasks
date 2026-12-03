import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { FakeGitHub } from './fakeGitHub';
import { MEMBERS_PATH, TASKS_PATH } from './github';
import { REGISTER_URL } from './registration';
import { TEST_CODE } from './testUtils';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let fake: FakeGitHub;

async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<App />));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
}
function unmount() {
  act(() => root.unmount());
  container.remove();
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
const stored = () => JSON.parse(fake.text(TASKS_PATH) ?? '{"tasks":[]}').tasks as { title: string }[];

async function add(fields: { title: string; start?: string; end?: string; priority?: string; assignee?: string }) {
  const form = q<HTMLFormElement>('form.add-form')!;
  act(() => setValue(byLabel<HTMLInputElement>('件名', form), fields.title));
  if (fields.start) act(() => setValue(byLabel<HTMLInputElement>('開始日', form), fields.start!));
  if (fields.end) act(() => setValue(byLabel<HTMLInputElement>('終了日', form), fields.end!));
  if (fields.priority) act(() => setValue(byLabel<HTMLSelectElement>('優先度', form), fields.priority!));
  if (fields.assignee) act(() => setValue(byLabel<HTMLSelectElement>('担当者', form), fields.assignee!));
  act(() => form.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
}

const master = JSON.stringify({
  version: 1,
  groups: [{ id: 'g1', name: 'A', order: 1 }],
  members: [
    { id: 'm1', name: '架空一郎', groupId: 'g1', order: 1, active: true },
    { id: 'm2', name: '架空二郎', groupId: 'g1', order: 2, active: true },
  ],
  vehicles: [],
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date(2026, 11, 5, 9, 0));
  localStorage.clear();
  fake = new FakeGitHub();
  fake.put(MEMBERS_PATH, master);
  vi.stubGlobal('fetch', fake.fetch);
});
afterEach(() => {
  if (root) unmount();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('未登録の端末', () => {
  it('ボードの登録ページへ案内する', async () => {
    await mount();
    expect(container.textContent).toContain('行動予定ボードで端末登録をしてください');
    expect(q<HTMLAnchorElement>('a.register-link')!.href).toBe(REGISTER_URL);
    expect(q('form.add-form')).toBeNull();
  });
});

describe('登録済みの端末', () => {
  beforeEach(async () => {
    localStorage.setItem('yb.reg', TEST_CODE);
    localStorage.setItem('yb.device', '事務所PC');
  });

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

  it('担当者で絞り込める', async () => {
    await mount();
    await add({ title: '一郎の仕事', assignee: 'm1' });
    await add({ title: '二郎の仕事', assignee: 'm2' });
    expect(container.textContent).toContain('架空一郎');
    act(() => setValue(byLabel<HTMLSelectElement>('担当者で絞り込み'), 'm2'));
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
