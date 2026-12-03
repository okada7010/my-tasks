import { beforeEach, describe, expect, it } from 'vitest';
import { REGISTER_URL, decodeRegistration, deviceName, loadRegistration } from './registration';
import { TEST_CODE as CODE } from './testUtils';

beforeEach(() => localStorage.clear());

describe('registration', () => {
  it('ボードの登録コードを読める', () => {
    localStorage.setItem('yb.reg', CODE);
    expect(loadRegistration()).toEqual({ owner: 'acme', repo: 'board-data', branch: 'main', token: 'good-token' });
  });
  it('お試しモードだけの端末は未登録', () => {
    localStorage.setItem('yb.demo', '1');
    expect(loadRegistration()).toBeNull();
  });
  it('壊れた登録コードは未登録扱い', () => {
    localStorage.setItem('yb.reg', 'YB1.@@@');
    expect(loadRegistration()).toBeNull();
    expect(() => decodeRegistration('XX')).toThrow();
  });
  it('端末名が無ければ（未設定）', () => {
    expect(deviceName()).toBe('（未設定）');
    localStorage.setItem('yb.device', ' 事務所PC ');
    expect(deviceName()).toBe('事務所PC');
  });
  it('登録ページの案内先', () => {
    expect(REGISTER_URL).toBe('https://okada7010.github.io/yotei-board/#/register');
  });
});
