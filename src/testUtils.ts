/** テスト専用：ボードと同じ方式で登録コードを作る（本番コードからは使わない） */
export function encodeForTest(o: { o: string; r: string; b: string; t: string }): string {
  const bytes = new TextEncoder().encode(JSON.stringify(o));
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return 'YB1.' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const TEST_CODE = encodeForTest({ o: 'acme', r: 'board-data', b: 'main', t: 'good-token' });
