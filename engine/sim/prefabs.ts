// 프리팹 상속(extends)과 자식(children). 정의(def)에서 "다 펼친" 프리팹을 계산한다.
import type { Component, GameDef, PrefabDef } from "./types.ts";

/** extends 깊이 한도: 기본 → 파생 → 파생의 파생 까지 (AI 가 최종 값을 추적하기 쉽게) */
export const MAX_EXTENDS_DEPTH = 2;

/** 자식 깊이 한도 (부모 → 자식 → 손자 …) */
export const MAX_CHILD_DEPTH = 16;
/** 프리팹에 size 가 없을 때의 가로·세로 (px) */
export const DEFAULT_SIZE = 16;

/** extends 를 따라가며 합친 프리팹. 없는 이름이면 undefined. 순환이면 오류 (validateDef 가 먼저 잡는다) */
export function resolvePrefab(def: GameDef, name: string, seen: string[] = []): PrefabDef | undefined {
  if (!def.prefabs || !Object.hasOwn(def.prefabs, name)) return undefined;
  const p = def.prefabs[name];
  if (p.extends === undefined) return p;
  if (seen.includes(name)) throw new Error(`prefab extends 순환: ${[...seen, name].join(" → ")}`);
  const base = resolvePrefab(def, p.extends, [...seen, name]);
  if (!base) return p;
  const { extends: _e, ...own } = p;
  const components: Record<string, Component> = { ...base.components };
  for (const [c, v] of Object.entries(own.components ?? {})) components[c] = { ...base.components?.[c], ...v };
  // 벡터는 축별로 합친다 (size: {x} 만 적으면 y 는 부모 값)
  const vec = (k: "pos" | "vel" | "size" | "drawSize") => (base[k] || own[k] ? { [k]: { ...base[k], ...own[k] } } : {});
  return { ...base, ...own, components, ...vec("pos"), ...vec("vel"), ...vec("size"), ...vec("drawSize") };
}

/** extends 체인 (자기 자신부터). 순환이면 순환이 시작되는 이름에서 멈추고 cycle=true */
export function extendsChain(def: GameDef, name: string): { chain: string[]; cycle: boolean } {
  const chain: string[] = [];
  let cur: string | undefined = name;
  while (cur !== undefined && def.prefabs && Object.hasOwn(def.prefabs, cur)) {
    if (chain.includes(cur)) return { chain, cycle: true };
    chain.push(cur);
    cur = def.prefabs[cur].extends;
  }
  return { chain, cycle: false };
}
