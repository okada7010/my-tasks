import { describe, expect, it } from 'vitest';
import { parseMembers } from './members';

describe('parseMembers', () => {
  it('グループの順→メンバーの順で並べる', () => {
    const master = {
      version: 1,
      groups: [
        { id: 'g2', name: 'B', order: 2 },
        { id: 'g1', name: 'A', order: 1 },
      ],
      members: [
        { id: 'm1', name: '山田', groupId: 'g2', order: 1, active: true },
        { id: 'm2', name: '佐藤', groupId: 'g1', order: 2, active: false },
        { id: 'm3', name: '鈴木', groupId: 'g1', order: 1, active: true },
      ],
      vehicles: [],
    };
    expect(parseMembers(master)).toEqual([
      { id: 'm3', name: '鈴木', active: true },
      { id: 'm2', name: '佐藤', active: false },
      { id: 'm1', name: '山田', active: true },
    ]);
  });
  it('グループが見つからないメンバーは最後', () => {
    const r = parseMembers({ groups: [{ id: 'g1', order: 1 }], members: [
      { id: 'x', name: '迷子', groupId: 'zz', order: 0, active: true },
      { id: 'y', name: '所属', groupId: 'g1', order: 5, active: true },
    ] });
    expect(r?.map((m) => m.id)).toEqual(['y', 'x']);
  });
  it.each([null, {}, { groups: [], members: {} }, { groups: [], members: [{ id: 1 }] }])('不正な形は null（%o）', (v) => {
    expect(parseMembers(v)).toBeNull();
  });
});
