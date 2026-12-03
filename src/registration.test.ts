import { beforeEach, describe, expect, it } from 'vitest';
import { isPin, loadRegistration, lockRegistration, saveRegistration, unlockRegistration } from './registration';

const REG = { owner: 'acme', repo: 'tasks-data', branch: 'main', token: 'good-token' };

beforeEach(() => localStorage.clear());

describe('4桁での暗号化', () => {
  it('同じ4桁で元に戻せる', async () => {
    const blob = await lockRegistration(REG, '1234');
    expect(blob.startsWith('MT1.')).toBe(true);
    expect(blob).not.toContain('good-token');
    expect(blob).not.toContain('tasks-data');
    expect(await unlockRegistration(blob, '1234')).toEqual(REG);
  });
  it('違う4桁では開けない', async () => {
    const blob = await lockRegistration(REG, '1234');
    await expect(unlockRegistration(blob, '0000')).rejects.toThrow('暗証番号が違います');
  });
  it('壊れた暗号文は開けない', async () => {
    await expect(unlockRegistration('MT1.abc', '1234')).rejects.toThrow();
    await expect(unlockRegistration('', '1234')).rejects.toThrow();
  });
  it('毎回ちがう暗号文になる', async () => {
    expect(await lockRegistration(REG, '1234')).not.toBe(await lockRegistration(REG, '1234'));
  });
  it('4桁の数字だけを受け付ける', () => {
    expect(isPin('0123')).toBe(true);
    expect(isPin('123')).toBe(false);
    expect(isPin('12345')).toBe(false);
    expect(isPin('12a4')).toBe(false);
  });
  it('不正な登録情報では暗号化しない', async () => {
    await expect(lockRegistration({ ...REG, owner: 'a b' }, '1234')).rejects.toThrow();
    await expect(lockRegistration(REG, '12')).rejects.toThrow();
  });
});

describe('端末への保存', () => {
  it('保存した登録情報を読める', () => {
    saveRegistration(REG);
    expect(loadRegistration()).toEqual(REG);
  });
  it('何も無い・壊れていれば null', () => {
    expect(loadRegistration()).toBeNull();
    localStorage.setItem('my-tasks:v2:reg', '{壊れ');
    expect(loadRegistration()).toBeNull();
    localStorage.setItem('my-tasks:v2:reg', JSON.stringify({ ...REG, token: '' }));
    expect(loadRegistration()).toBeNull();
  });
  it('ボードの登録情報は使わない', () => {
    localStorage.setItem('yb.reg', 'YB1.xxxx');
    expect(loadRegistration()).toBeNull();
  });
});
