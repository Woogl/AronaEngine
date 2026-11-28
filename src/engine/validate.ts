import type { GameDef, SystemRegistry } from "./types.ts";

/** 게임 정의(JSON) 정적 검증. AI가 JSON을 고친 뒤 가장 먼저 돌리는 피드백 루프. 에러 문자열 배열을 반환. */
export function validateDef(def: GameDef, systems: SystemRegistry): string[] {
  const errs: string[] = [];
  const need = (cond: unknown, msg: string) => void (!cond && errs.push(msg));
  need(def.id && typeof def.id === "string", "id: 문자열 필요");
  need(def.tickRate > 0, "tickRate: 양수 필요");
  need(def.world?.width > 0 && def.world?.height > 0, "world.width/height: 양수 필요");
  const prefabs = new Set(Object.keys(def.prefabs ?? {}));
  const tags = new Set(Object.values(def.prefabs ?? {}).flatMap((p) => p.tags ?? []));
  def.initial?.forEach((i, n) => need(prefabs.has(i.prefab), `initial[${n}].prefab: 없는 프리팹 "${i.prefab}"`));
  const events = new Set<string>(["jump"]); // 빌트인이 고정 이름으로 내는 이벤트
  def.systems?.forEach((s, n) => {
    need(systems[s.use], `systems[${n}].use: 없는 시스템 "${s.use}" (가능: ${Object.keys(systems).join(", ")})`);
    const w = (s.with ?? {}) as Record<string, any>;
    for (const k of ["tag", "a", "b"]) if (typeof w[k] === "string") need(tags.has(w[k]), `systems[${n}].with.${k}: 어떤 프리팹에도 없는 태그 "${w[k]}"`);
    if (typeof w.prefab === "string") need(prefabs.has(w.prefab), `systems[${n}].with.prefab: 없는 프리팹 "${w.prefab}"`);
    // event, hazardEvent, fallEvent 처럼 "event"로 끝나는 파라미터는 이 시스템이 발생시키는 이벤트
    if (s.use !== "onEvent") for (const [k, v] of Object.entries(w)) if (/event$/i.test(k) && typeof v === "string") events.add(v);
    for (const op of w.do ?? []) if (op.op === "spawn") need(prefabs.has(op.prefab), `systems[${n}].do: 없는 프리팹 "${op.prefab}"`);
  });
  def.systems?.forEach((s, n) => {
    const ev = (s.with as any)?.event;
    if (s.use === "onEvent") need(events.has(ev), `systems[${n}]: onEvent "${ev}" 를 발생시키는 시스템이 없음 (게임 전용 시스템이 emit 한다면 무시 가능)`);
  });
  // 스프라이트
  const sprites = new Set(Object.keys(def.sprites ?? {}));
  for (const [name, sp] of Object.entries(def.sprites ?? {})) {
    need(sp.pixels?.length > 0, `sprites.${name}: pixels 비어 있음`);
    sp.pixels?.forEach((row, y) => {
      need(row.length === sp.pixels[0].length, `sprites.${name}.pixels[${y}]: 너비 ${row.length} ≠ 첫 줄 ${sp.pixels[0].length}`);
      for (const ch of row) if (ch !== "." && !(ch in sp.palette)) need(false, `sprites.${name}.pixels[${y}]: palette 에 없는 문자 "${ch}"`);
    });
  }
  for (const [name, p] of Object.entries(def.prefabs ?? {}))
    if (p.sprite) need(sprites.has(p.sprite), `prefabs.${name}.sprite: 없는 스프라이트 "${p.sprite}"`);
  // 타일맵
  const tm = def.tilemap;
  if (tm) {
    need(tm.tileSize > 0, "tilemap.tileSize: 양수 필요");
    const w = tm.rows[0]?.length ?? 0;
    tm.rows.forEach((row, y) => {
      need(row.length === w, `tilemap.rows[${y}]: 너비 ${row.length} ≠ 첫 줄 ${w}`);
      for (const ch of row) if (ch !== " " && ch !== "." && !(ch in tm.legend)) need(false, `tilemap.rows[${y}]: legend 에 없는 문자 "${ch}"`);
    });
    need(w * tm.tileSize === def.world.width && tm.rows.length * tm.tileSize === def.world.height,
      `tilemap: 크기 ${w * tm.tileSize}x${tm.rows.length * tm.tileSize} ≠ world ${def.world.width}x${def.world.height}`);
    for (const [ch, t] of Object.entries(tm.legend)) {
      if (t.prefab) need(prefabs.has(t.prefab), `tilemap.legend["${ch}"].prefab: 없는 프리팹 "${t.prefab}"`);
      if (t.sprite) need(sprites.has(t.sprite), `tilemap.legend["${ch}"].sprite: 없는 스프라이트 "${t.sprite}"`);
    }
  }
  // 카메라 / 사운드
  if (def.camera) need(tags.has(def.camera.follow), `camera.follow: 없는 태그 "${def.camera.follow}"`);
  for (const [ev, snd] of Object.entries(def.sfx ?? {})) need(def.sounds?.[snd], `sfx.${ev}: 없는 사운드 "${snd}"`);
  for (const h of def.hud ?? []) for (const m of h.text.matchAll(/\{(\w+)\}/g)) need(m[1] in def.vars, `hud: 없는 변수 {${m[1]}}`);
  return errs;
}
