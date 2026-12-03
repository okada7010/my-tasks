import { beforeEach, describe, expect, it } from 'vitest';
import { BROKEN_KEY, STORAGE_KEY, exportJson, isTask, loadTasks, parseImport, saveTasks } from './storage';
import { createTask, type Task } from './tasks';

const now = new Date(2026, 11, 3, 10, 0);
const sample = (): Task[] => [
  createTask({ title: '見積作成', due: '2026-12-05', priority: 'high', memo: 'メモ' }, now)!,
  createTask({ title: '資料整理', due: null, priority: 'low', memo: '' }, now)!,
];

beforeEach(() => localStorage.clear());

describe('loadTasks / saveTasks', () => {
  it('保存したものがそのまま読める', () => {
    const tasks = sample();
    expect(saveTasks(localStorage, tasks)).toBe(true);
    expect(loadTasks(localStorage)).toEqual({ tasks, warning: null, readOnly: false });
  });
  it('何も保存されていなければ空で警告なし', () => {
    expect(loadTasks(localStorage)).toEqual({ tasks: [], warning: null, readOnly: false });
  });
  it('壊れたデータは空で開き、元データを退避する', () => {
    localStorage.setItem(STORAGE_KEY, '{壊れ');
    const r = loadTasks(localStorage);
    expect(r.tasks).toEqual([]);
    expect(r.warning).toBeTruthy();
    expect(localStorage.getItem(BROKEN_KEY)).toBe('{壊れ');
  });
  it('形の違うデータも壊れたものとして扱う', () => {
    localStorage.setItem(STORAGE_KEY, '[{"title":1}]');
    const r = loadTasks(localStorage);
    expect(r.tasks).toEqual([]);
    expect(r.warning).toBeTruthy();
  });
  it('壊れたデータを退避できなければ readOnly になる', () => {
    const s = {
      getItem: () => '{壊れ',
      setItem: () => { throw new Error('quota'); },
    } as unknown as Storage;
    const r = loadTasks(s);
    expect(r.tasks).toEqual([]);
    expect(r.readOnly).toBe(true);
    expect(r.warning).toContain('保存を止めています');
  });
  it('普段は readOnly ではない', () => {
    expect(loadTasks(localStorage).readOnly).toBe(false);
  });
  it('保存先が使えなければ空と警告、保存は false', () => {
    const r = loadTasks(null);
    expect(r.tasks).toEqual([]);
    expect(r.warning).toBeTruthy();
    expect(saveTasks(null, sample())).toBe(false);
  });
  it('書き込みで例外が出たら false', () => {
    const bad = { setItem: () => { throw new Error('quota'); } } as unknown as Storage;
    expect(saveTasks(bad, sample())).toBe(false);
  });
});

describe('exportJson / parseImport', () => {
  it('書き出したものを読み込むと同じタスク', () => {
    const tasks = sample();
    const r = parseImport(exportJson(tasks, now));
    expect(r).toEqual({ ok: true, tasks });
  });
  it.each([
    ['JSON でない', 'abc'],
    ['別アプリ', '{"app":"other","version":1,"tasks":[]}'],
    ['版が違う', '{"app":"my-tasks","version":2,"tasks":[]}'],
    ['tasks が無い', '{"app":"my-tasks","version":1}'],
    ['title 欠け', '{"app":"my-tasks","version":1,"tasks":[{"id":"a","due":null,"priority":"low","memo":"","done":false,"createdAt":"x","doneAt":null}]}'],
  ])('%s は失敗', (_n, text) => {
    const r = parseImport(text);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBeTruthy();
  });
  it('isTask は優先度の値も確かめる', () => {
    const t = sample()[0];
    expect(isTask(t)).toBe(true);
    expect(isTask({ ...t, priority: 'urgent' })).toBe(false);
    expect(isTask({ ...t, due: '12/05' })).toBe(false);
  });
});
