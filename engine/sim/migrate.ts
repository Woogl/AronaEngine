// game.json 형식 버전(schemaVersion)과 마이그레이션: 옛 버전 정의를 한 버전씩 올려 지금 버전으로 만든다.
// 조립(`npm run assemble`)이 읽을 때마다 메모리에서 올리므로 옛 game.json 도 그대로 돈다. 파일을 고쳐 쓰는 것은 `npm run migrate`.

/** 지금 엔진이 읽는 game.json 형식 버전. 형식을 바꾸는 PR 이 1 올리고 MIGRATIONS 에 그 전 버전에서 올리는 함수를 더한다 */
export const SCHEMA_VERSION = 1;

/** 조립 전 정의(game.json + 항목 파일을 합친 것, 가져온 그림·Tiled 맵은 아직 이름만)를 한 버전 올린다. 받은 객체를 고쳐도 된다 */
export type Migration = (def: Record<string, unknown>) => Record<string, unknown>;

/** 버전 N → N+1 로 올리는 함수 (키 = N). 1.0 이 첫 버전이라 아직 비어 있다 */
export const MIGRATIONS: Readonly<Record<number, Migration>> = {};

/** 정의를 target 버전까지 올린다. 이미 그 버전이면 그대로 돌려준다. 버전이 없거나 엔진보다 새것이거나 올릴 길이 없으면 errors 에 */
export function migrateDef(
  def: Record<string, unknown>,
  migrations: Readonly<Record<number, Migration>> = MIGRATIONS,
  target = SCHEMA_VERSION,
): { def: Record<string, unknown>; from: number; errors: string[] } {
  const from = def.schemaVersion;
  if (typeof from !== "number" || !Number.isInteger(from) || from < 0) {
    return { def, from: -1, errors: [`schemaVersion: 정수 필요 (지금 버전은 ${target}. 새 게임은 "schemaVersion": ${target})`] };
  }
  if (from > target) return { def, from, errors: [`schemaVersion ${from}: 이 엔진은 ${target} 까지만 읽는다 (엔진을 올린다)`] };
  let cur = def;
  for (let v = from; v < target; v++) {
    const step = Object.hasOwn(migrations, v) ? migrations[v] : undefined;
    if (!step) return { def, from, errors: [`schemaVersion ${from}: 버전 ${v} → ${v + 1} 마이그레이션이 없다`] };
    cur = { ...step(cur), schemaVersion: v + 1 };
  }
  return { def: cur, from, errors: [] };
}
