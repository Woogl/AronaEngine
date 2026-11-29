// 프리팹 상속(extends)과 자식(children). 정의(def)에서 "다 펼친" 프리팹을 계산한다.
import { KIT_PREFABS, kitPrefab } from "./kit.ts";
import type { Collider, Component, GameDef, PrefabDef } from "./types.ts";

/** extends 깊이 한도: 기본 → 파생 → 파생의 파생 까지 (AI 가 최종 값을 추적하기 쉽게) */
export const MAX_EXTENDS_DEPTH = 2;

/** 자식 깊이 한도 (부모 → 자식 → 손자 …) */
export const MAX_CHILD_DEPTH = 16;
/** 프리팹 collider 에 w·h 가 없을 때의 값 (px) */
export const DEFAULT_COLLIDER: Readonly<Collider> = { shape: "rect", w: 16, h: 16 };

/** extends 를 따라가며 합친 프리팹 (게임 프리팹이 아니면 키트 프리팹 ui_*). 없는 이름이면 undefined. 순환이면 오류 (validateDef 가 먼저 잡는다) */
export function resolvePrefab(def: GameDef, name: string, seen: string[] = []): PrefabDef | undefined {
  if (!def.prefabs || !Object.hasOwn(def.prefabs, name)) return kitPrefab(def, name);
  const p = def.prefabs[name];
  if (p.extends === undefined) return p;
  if (seen.includes(name)) throw new Error(`prefab extends 순환: ${[...seen, name].join(" → ")}`);
  const base = resolvePrefab(def, p.extends, [...seen, name]);
  if (!base) return p;
  const { extends: _e, ...own } = p;
  const components: Record<string, Component> = { ...base.components };
  for (const [c, v] of Object.entries(own.components ?? {})) components[c] = { ...base.components?.[c], ...v };
  // 벡터·collider 는 항목별로 합친다 (collider: {w} 만 적으면 h·shape 는 부모 값)
  const part = (k: "pos" | "vel" | "collider") => (base[k] || own[k] ? { [k]: { ...base[k], ...own[k] } } : {});
  return { ...base, ...own, components, ...part("pos"), ...part("vel"), ...part("collider") };
}

/** extends 체인 (자기 자신부터, 키트 프리팹을 이어받았으면 그 이름까지). 순환이면 순환이 시작되는 이름에서 멈추고 cycle=true */
export function extendsChain(def: GameDef, name: string): { chain: string[]; cycle: boolean } {
  const chain: string[] = [];
  let cur: string | undefined = name;
  while (cur !== undefined && def.prefabs && Object.hasOwn(def.prefabs, cur)) {
    if (chain.includes(cur)) return { chain, cycle: true };
    chain.push(cur);
    cur = def.prefabs[cur].extends;
  }
  if (cur !== undefined && (KIT_PREFABS as readonly string[]).includes(cur)) chain.push(cur);
  return { chain, cycle: false };
}

/** tags(with 에 적힌 컴포넌트 이름·배열)를 가진 프리팹 가운데 height 가 없는 것(needTall 이면 height.tall 이 0 인 것도)이 있으면 그 문제를 글로 돌려준다.
 *  높이를 다루는 시스템의 check 가 쓴다: height 가 없으면 조용히 아무 일도 하지 않으므로 검증에서 막는다 */
export function heightProblem(def: GameDef, tags: unknown, key: string, needTall = false): string | undefined {
  const names = typeof tags === "string" ? [tags] : Array.isArray(tags) ? tags.filter((t): t is string => typeof t === "string") : [];
  for (const pf of Object.keys(def.prefabs ?? {})) {
    let comps: Record<string, Record<string, unknown>>;
    try {
      comps = resolvePrefab(def, pf)?.components ?? {};
    } catch {
      continue; // extends 순환은 검증기가 따로 거부한다
    }
    if (!names.some((n) => n in comps)) continue;
    if (!comps.height) return `${key}: 프리팹 "${pf}" 에 height 컴포넌트가 없다 (높이를 다루는 시스템은 height 가 있는 엔티티만 움직인다)`;
    if (needTall && !(Number(comps.height.tall) > 0)) return `${key}: 프리팹 "${pf}" 의 height.tall 이 0 이다 (몸·상자의 높이가 있어야 부딪힌다)`;
  }
  return undefined;
}
