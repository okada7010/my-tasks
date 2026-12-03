import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { STORAGE_KEY } from './storage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<App />));
}
function unmount() {
  act(() => root.unmount());
  container.remove();
}

function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
const q = <T extends Element>(sel: string) => container.querySelector<T>(sel);
const byLabel = (label: string) => q<HTMLElement>(`[aria-label="${label}"]`)!;
const button = (text: string) =>
  Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.startsWith(text))!;
const titles = () => Array.from(container.querySelectorAll('.task-title')).map((e) => e.textContent);

function add(title: string) {
  const form = q<HTMLFormElement>('form.add-form')!;
  act(() => setValue(form.querySelector('[aria-label="タイトル"]')!, title));
  act(() => form.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
}

beforeEach(() => {
  localStorage.clear();
  mount();
});
afterEach(() => {
  unmount();
  vi.restoreAllMocks();
});

describe('App', () => {
  it('タイトルを入れて追加すると一覧に出る', () => {
    add('見積作成');
    expect(titles()).toEqual(['見積作成']);
  });

  it('空白だけでは追加されない', () => {
    add('   ');
    expect(titles()).toEqual([]);
  });

  it('完了にすると未完了タブから消え、完了タブに出る', () => {
    add('見積作成');
    act(() => (byLabel('「見積作成」を完了にする') as HTMLInputElement).click());
    expect(titles()).toEqual([]);
    act(() => button('完了').click());
    expect(titles()).toEqual(['見積作成']);
  });

  it('削除は確認で OK のときだけ消える', () => {
    add('見積作成');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    act(() => byLabel('「見積作成」を削除').click());
    expect(titles()).toEqual(['見積作成']);
    confirm.mockReturnValue(true);
    act(() => byLabel('「見積作成」を削除').click());
    expect(titles()).toEqual([]);
  });

  it('編集でタイトルを変えられる', () => {
    add('見積作成');
    act(() => byLabel('「見積作成」を編集').click());
    const form = q<HTMLFormElement>('form.edit-form')!;
    act(() => setValue(form.querySelector('[aria-label="タイトル"]')!, '見積作成（改）'));
    act(() => form.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    expect(titles()).toEqual(['見積作成（改）']);
  });

  it('開き直しても保存から復元される', () => {
    add('見積作成');
    expect(localStorage.getItem(STORAGE_KEY)).toContain('見積作成');
    unmount();
    mount();
    expect(titles()).toEqual(['見積作成']);
  });

  it('別のタブで追加されたタスクを取り込み、上書きで消さない', () => {
    add('タブAの仕事');
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
    const other = { ...saved[0], id: 'other-tab', title: 'タブBの仕事' };
    const next = JSON.stringify([...saved, other]);
    act(() => {
      localStorage.setItem(STORAGE_KEY, next);
      window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEY, newValue: next }));
    });
    expect(titles()).toContain('タブBの仕事');
    add('タブAの次の仕事');
    const after = localStorage.getItem(STORAGE_KEY)!;
    expect(after).toContain('タブBの仕事');
    expect(after).toContain('タブAの次の仕事');
  });

  it('壊れたデータを退避できないときは、上書き保存しない', () => {
    unmount();
    localStorage.setItem(STORAGE_KEY, '{壊れ');
    const orig = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k.endsWith(':broken')) throw new Error('quota');
      return orig.call(this, k, v);
    });
    mount();
    add('新しい仕事');
    expect(localStorage.getItem(STORAGE_KEY)).toBe('{壊れ');
    expect(container.textContent).toContain('保存を止めています');
  });

  it('壊れた保存データでも落ちずに警告を出す', () => {
    unmount();
    localStorage.setItem(STORAGE_KEY, '{壊れ');
    mount();
    expect(titles()).toEqual([]);
    expect(container.textContent).toContain('保存データが読めなかった');
  });
});
