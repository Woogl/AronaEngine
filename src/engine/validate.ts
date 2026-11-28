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
  const events = new Set<string>();
  def.systems?.forEach((s, n) => {
    need(systems[s.use], `systems[${n}].use: 없는 시스템 "${s.use}" (가능: ${Object.keys(systems).join(", ")})`);
    const w = (s.with ?? {}) as Record<string, any>;
    for (const k of ["tag", "a", "b"]) if (typeof w[k] === "string") need(tags.has(w[k]), `systems[${n}].with.${k}: 어떤 프리팹에도 없는 태그 "${w[k]}"`);
    if (typeof w.prefab === "string") need(prefabs.has(w.prefab), `systems[${n}].with.prefab: 없는 프리팹 "${w.prefab}"`);
    if (typeof w.event === "string" && s.use !== "onEvent") events.add(w.event);
    for (const op of w.do ?? []) if (op.op === "spawn") need(prefabs.has(op.prefab), `systems[${n}].do: 없는 프리팹 "${op.prefab}"`);
  });
  def.systems?.forEach((s, n) => {
    const ev = (s.with as any)?.event;
    if (s.use === "onEvent") need(events.has(ev), `systems[${n}]: onEvent "${ev}" 를 발생시키는 시스템이 없음 (게임 전용 시스템이 emit 한다면 무시 가능)`);
  });
  for (const h of def.hud ?? []) for (const m of h.text.matchAll(/\{(\w+)\}/g)) need(m[1] in def.vars, `hud: 없는 변수 {${m[1]}}`);
  return errs;
}
