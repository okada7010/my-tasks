export type Member = { id: string; name: string; active: boolean };

type RawGroup = { id: string; order: number };
type RawMember = { id: string; name: string; groupId: string; order: number; active: boolean };

const isGroup = (g: unknown): g is RawGroup =>
  typeof g === 'object' && g !== null && typeof (g as RawGroup).id === 'string' && typeof (g as RawGroup).order === 'number';

const isMember = (m: unknown): m is RawMember => {
  if (typeof m !== 'object' || m === null) return false;
  const r = m as RawMember;
  return (
    typeof r.id === 'string' && typeof r.name === 'string' && typeof r.groupId === 'string' &&
    typeof r.order === 'number' && typeof r.active === 'boolean'
  );
};

/** 行動予定ボードの master.json からメンバー一覧を作る（グループの順→メンバーの順）。不正なら null */
export function parseMembers(value: unknown): Member[] | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (!Array.isArray(v.groups) || !Array.isArray(v.members)) return null;
  if (!v.groups.every(isGroup) || !v.members.every(isMember)) return null;
  const groupOrder = new Map((v.groups as RawGroup[]).map((g) => [g.id, g.order]));
  const rank = (m: RawMember) => groupOrder.get(m.groupId) ?? Number.MAX_SAFE_INTEGER;
  return [...(v.members as RawMember[])]
    .sort((a, b) => rank(a) - rank(b) || a.order - b.order)
    .map((m) => ({ id: m.id, name: m.name, active: m.active }));
}
