// 3D 그림(입체, sprites 의 solids)과 3D 카메라(camera.orbit)·빛(light)의 검증. 그리기는 draw.ts 가 mesh 명령으로 내고 렌더러(render-mesh.ts)가 도형을 삼각형으로 만든다.
import { resolvePrefab } from "./prefabs.ts";
import { tileSpawns } from "./tilemap.ts";
import type { GameDef, LightDef, OrbitDef } from "./types.ts";

/** 입체 조각의 도형 이름 */
export const SOLID_SHAPES = ["box", "ball", "cylinder", "cone"] as const;

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const triple = (v: unknown): v is number[] => Array.isArray(v) && v.length === 3 && v.every(isNum);

/** 그림 이름(스프라이트나 프레임 애니메이션)이 3D 그림인가 */
export function isSolidPicture(def: GameDef, name: string | undefined): boolean {
  if (!name) return false;
  const an = def.animations?.[name];
  const sprites = an && "frames" in an ? an.frames : [name];
  return sprites.some((n) => {
    const sp = def.sprites?.[n];
    return !!sp && "solids" in sp;
  });
}

/** 입체 그림·3D 카메라·빛의 정의 오류. 씬마다 3D 그림을 쓰는 처음 엔티티가 3D 카메라 없는 씬에 놓였는지도 본다 */
export function solidErrors(def: GameDef, sceneOf: (name: string) => GameDef): string[] {
  const errs: string[] = [];
  const need = (cond: unknown, msg: string) => void (!cond && errs.push(msg));
  for (const [name, sp] of Object.entries(def.sprites ?? {})) {
    if (!("solids" in sp)) continue;
    need(!("pixels" in sp) && !("shapes" in sp) && !("image" in sp) && !("bones" in sp), `sprites.${name}: 3D 그림(solids)은 pixels·shapes·image·bones 와 함께 못 씀`);
    need(Array.isArray(sp.solids) && sp.solids.length > 0, `sprites.${name}.solids: 조각이 하나 이상 필요`);
    (Array.isArray(sp.solids) ? sp.solids : []).forEach((s, i) => {
      const at = `sprites.${name}.solids[${i}]`;
      need(SOLID_SHAPES.includes(s?.shape), `${at}.shape: ${SOLID_SHAPES.join("·")} 중 하나 ("${s?.shape}")`);
      need(triple(s?.size) && s.size.every((n) => n > 0), `${at}.size: [x, y, z] 양수 셋`);
      need(s?.at === undefined || triple(s.at), `${at}.at: [x, y, z] 숫자 셋`);
      need(s?.turn === undefined || triple(s.turn), `${at}.turn: [x 축, y 축, z 축] 각도 셋`);
      need(typeof s?.color === "string" && s.color !== "", `${at}.color: 색이 필요`);
    });
  }
  const scenes: [string, GameDef][] = [["", def], ...Object.keys(def.scenes ?? {}).map((n): [string, GameDef] => [`scenes.${n}.`, sceneOf(n)])];
  for (const [where, d] of scenes) {
    const o: OrbitDef | undefined = d.camera?.orbit;
    if (o) {
      const value = (k: "distance" | "pitch" | "yaw", v: unknown) =>
        need(isNum(v) || (typeof v === "string" && typeof d.vars[v] === "number"), `${where}camera.orbit.${k}: 숫자나 숫자 vars 이름 (${JSON.stringify(v)})`);
      value("distance", o.distance);
      if (isNum(o.distance)) need(o.distance > 0, `${where}camera.orbit.distance: 양수 필요`);
      if (o.pitch !== undefined) value("pitch", o.pitch);
      if (o.yaw !== undefined) value("yaw", o.yaw);
      need(o.fov === undefined || (isNum(o.fov) && o.fov > 0 && o.fov < 180), `${where}camera.orbit.fov: 0~180 사이 각도`);
      need(!d.camera?.lookahead && !d.camera?.zoom, `${where}camera: orbit 과 lookahead·zoom 은 함께 못 씀 (3D 카메라는 distance·pitch·yaw 로 정한다)`);
    }
    const l: LightDef | undefined = d.light;
    if (l) {
      need(l.from === undefined || (triple(l.from) && l.from.some((n) => n !== 0)), `${where}light.from: 빛이 오는 쪽 [x, y, z] (0 벡터 아님)`);
      need(l.ambient === undefined || (isNum(l.ambient) && l.ambient >= 0 && l.ambient <= 1), `${where}light.ambient: 0~1`);
      need(l.fog === undefined || (typeof l.fog.color === "string" && isNum(l.fog.start) && isNum(l.fog.end) && l.fog.start >= 0 && l.fog.end > l.fog.start), `${where}light.fog: { color, start, end } (0 <= start < end)`);
    }
    if (where === "" && def.scenes) continue; // 씬이 있는 게임은 씬마다 본다
    if (o) continue;
    for (const init of [...(d.initial ?? []), ...tileSpawns(d)]) {
      let sprite: string | undefined;
      try {
        sprite = resolvePrefab(d, init.prefab)?.sprite;
      } catch {
        continue; // extends 순환은 검증기가 따로 거부한다
      }
      need(!isSolidPicture(d, sprite), `${where}initial: 프리팹 "${init.prefab}" 의 그림 "${sprite}" 은 3D 그림이라 camera.orbit 이 있는 씬에서만 보인다`);
    }
  }
  return errs;
}
