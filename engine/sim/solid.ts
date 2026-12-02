// 3D 그림(입체 solids·가져온 모델 model)과 모델 애니메이션, 3D 카메라(camera.orbit)·빛(light)의 검증. 그리기는 draw.ts 가 mesh 명령으로 내고 렌더러(render-mesh.ts)가 도형을 삼각형으로 만든다.
import { extendsChain, resolvePrefab } from "./prefabs.ts";
import { tileSpawns } from "./tilemap.ts";
import type { GameDef, LightDef, ModelSpriteDef, OrbitDef, SolidSpriteDef, SpriteDef } from "./types.ts";

/** 입체 조각의 도형 이름 */
export const SOLID_SHAPES = ["box", "ball", "cylinder", "cone"] as const;

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** 낮밤의 이웃한 두 빛 방향이 이보다 더 마주 보면(코사인) 정반대로 본다 */
const OPPOSITE = -0.98;
const unit = (v: unknown) => isNum(v) && v >= 0 && v <= 1;
const triple = (v: unknown): v is number[] => Array.isArray(v) && v.length === 3 && v.every(isNum);

/** 3D 그림인가 (입체 solids·가져온 모델 model): mesh 명령으로 그리고 2D 상자에는 그려지지 않는다 */
export const is3d = (sp: SpriteDef | undefined): sp is SolidSpriteDef | ModelSpriteDef => !!sp && ("solids" in sp || "model" in sp);

/** 그림 이름(스프라이트나 애니메이션)이 3D 그림인가 */
export function isSolidPicture(def: GameDef, name: string | undefined): boolean {
  if (!name) return false;
  const an = def.animations?.[name];
  const sprites = !an ? [name] : "frames" in an ? an.frames : "clip" in an ? [an.model] : [];
  return sprites.some((n) => is3d(def.sprites?.[n]));
}

/** 입체 그림·3D 카메라·빛의 정의 오류. 씬마다 3D 그림을 쓰는 처음 엔티티가 3D 카메라 없는 씬에 놓였는지도 본다 */
export function solidErrors(def: GameDef, sceneOf: (name: string) => GameDef): string[] {
  const errs: string[] = [];
  const need = (cond: unknown, msg: string) => void (!cond && errs.push(msg));
  const models = def.models ?? {};
  for (const [name, m] of Object.entries(models))
    need(typeof m?.src === "string" && m.src.startsWith("data:model/gltf-binary;base64,") && typeof m.clips === "object" && m.clips !== null && triple(m.size) && Array.isArray(m.bones), `models.${name}: { src, clips, size, bones } (npm run assemble 이 models/ 에서 채운다)`);
  for (const [name, sp] of Object.entries(def.sprites ?? {})) {
    if ("model" in sp) {
      need(!("pixels" in sp) && !("shapes" in sp) && !("image" in sp) && !("bones" in sp) && !("solids" in sp), `sprites.${name}: 3D 모델(model)은 다른 그림 종류와 함께 못 씀`);
      need(typeof sp.model === "string" && Object.hasOwn(models, sp.model), `sprites.${name}.model: 없는 모델 "${sp.model}" (models/${sp.model}.glb)`);
      need(sp.scale === undefined || (isNum(sp.scale) && sp.scale > 0), `sprites.${name}.scale: 양수`);
      for (const k of ["rough", "metal"] as const) need(sp[k] === undefined || unit(sp[k]), `sprites.${name}.${k}: 0~1`);
      const bones = Object.hasOwn(models, sp.model) ? (models[sp.model].bones ?? []) : undefined;
      if (sp.feet !== undefined) need(Array.isArray(sp.feet) && sp.feet.length > 0 && sp.feet.every((b) => !bones || bones.includes(b)), `sprites.${name}.feet: 모델의 발 뼈 이름 배열 (가능: ${bones?.join(", ") || "없음"})`);
      continue;
    }
    if (!("solids" in sp)) continue;
    need(!("pixels" in sp) && !("shapes" in sp) && !("image" in sp) && !("bones" in sp), `sprites.${name}: 3D 그림(solids)은 pixels·shapes·image·bones 와 함께 못 씀`);
    need(Array.isArray(sp.solids) && sp.solids.length > 0, `sprites.${name}.solids: 조각이 하나 이상 필요`);
    (Array.isArray(sp.solids) ? sp.solids : []).forEach((s, i) => {
      const at = `sprites.${name}.solids[${i}]`;
      for (const k of ["rough", "metal"] as const) need(s?.[k] === undefined || unit(s[k]), `${at}.${k}: 0~1`);
      need(SOLID_SHAPES.includes(s?.shape), `${at}.shape: ${SOLID_SHAPES.join("·")} 중 하나 ("${s?.shape}")`);
      need(triple(s?.size) && s.size.every((n) => n > 0), `${at}.size: [x, y, z] 양수 셋`);
      need(s?.at === undefined || triple(s.at), `${at}.at: [x, y, z] 숫자 셋`);
      need(s?.turn === undefined || triple(s.turn), `${at}.turn: [x 축, y 축, z 축] 각도 셋`);
      need(typeof s?.color === "string" && s.color !== "", `${at}.color: 색이 필요`);
    });
  }
  for (const [name, an] of Object.entries(def.animations ?? {})) {
    if (!("clip" in an)) continue;
    const sp = Object.hasOwn(def.sprites ?? {}, an.model) ? def.sprites?.[an.model] : undefined;
    const model = sp && "model" in sp && Object.hasOwn(models, sp.model) ? models[sp.model] : undefined;
    need(sp && "model" in sp, `animations.${name}.model: 모델 그림(sprites 의 model)이 아닌 "${an.model}"`);
    if (model) need(typeof an.clip === "string" && Object.hasOwn(model.clips, an.clip), `animations.${name}.clip: 모델에 없는 클립 "${an.clip}" (가능: ${Object.keys(model.clips).join(", ") || "없음"})`);
    need(an.speed === undefined || (isNum(an.speed) && an.speed > 0), `animations.${name}.speed: 양수`);
  }
  // layer: 프리팹이 적은 뼈는 그 프리팹 그림의 모델에 있어야 하고, 겹칠 애니메이션은 같은 모델의 클립 애니메이션
  const modelOf = (picture: unknown) => {
    const name = typeof picture === "string" && Object.hasOwn(def.animations ?? {}, picture) ? def.animations?.[picture] : undefined;
    const sprite = name && "clip" in name ? name.model : picture;
    const sp = typeof sprite === "string" && Object.hasOwn(def.sprites ?? {}, sprite) ? def.sprites?.[sprite] : undefined;
    return sp && "model" in sp ? sp.model : undefined;
  };
  for (const name of Object.keys(def.prefabs ?? {})) {
    const p = extendsChain(def, name).cycle ? undefined : resolvePrefab(def, name), layer = p?.components?.layer; // 순환은 프리팹 검증이 알린다
    if (!layer) continue;
    const model = modelOf(p.sprite), bones = model && Object.hasOwn(models, model) ? (models[model].bones ?? []) : [];
    const an = typeof p.sprite === "string" && Object.hasOwn(def.animations ?? {}, p.sprite) ? def.animations?.[p.sprite] : undefined;
    need(model && an && "clip" in an, `prefabs.${name}.components.layer: 그림(sprite)이 모델의 클립 애니메이션이어야 한다 (멈춘 모델에는 겹칠 자세가 없다)`);
    if (model) need(typeof layer.bone === "string" && bones.includes(layer.bone), `prefabs.${name}.components.layer.bone: 모델 "${model}" 의 뼈 이름 (가능: ${bones.join(", ") || "없음"})`);
    if (model && layer.sprite) need(modelOf(layer.sprite) === model && Object.hasOwn(def.animations ?? {}, String(layer.sprite)), `prefabs.${name}.components.layer.sprite: 모델 "${model}" 의 클립 애니메이션 이름`);
  }
  const scenes: [string, GameDef][] = [["", def], ...Object.keys(def.scenes ?? {}).map((n): [string, GameDef] => [`scenes.${n}.`, sceneOf(n)])];
  for (const [where, d] of scenes) {
    const o: OrbitDef | undefined = d.camera?.orbit;
    if (o) {
      const value = (k: "distance" | "pitch" | "yaw" | "fov", v: unknown) =>
        need(isNum(v) || (typeof v === "string" && (typeof d.vars[v] === "number" || (!!d.camera?.perPlayer && typeof def.players?.vars?.[v] === "number"))), `${where}camera.orbit.${k}: 숫자나 숫자 vars 이름 (perPlayer 면 players.vars 이름도) (${JSON.stringify(v)})`);
      value("distance", o.distance);
      if (isNum(o.distance)) need(o.distance > 0, `${where}camera.orbit.distance: 양수 필요`);
      if (o.pitch !== undefined) value("pitch", o.pitch);
      if (o.yaw !== undefined) value("yaw", o.yaw);
      if (o.fov !== undefined) value("fov", o.fov);
      if (isNum(o.fov)) need(o.fov > 0 && o.fov < 180, `${where}camera.orbit.fov: 0~180 사이 각도`);
      const flat = (["lookahead", "lookdown", "offset", "deadzone", "fit", "rooms", "zoom"] as const).filter((k) => d.camera?.[k] !== undefined);
      need(!flat.length, `${where}camera: orbit 과 ${flat.join("·")} 은 함께 못 씀 (2D 전용. 3D 카메라는 distance·pitch·yaw 로 정한다)`);
    }
    const l: LightDef | undefined = d.light;
    if (l) {
      need(l.from === undefined || (triple(l.from) && l.from.some((n) => n !== 0)), `${where}light.from: 빛이 오는 쪽 [x, y, z] (0 벡터 아님)`);
      need(l.ambient === undefined || (isNum(l.ambient) && l.ambient >= 0 && l.ambient <= 1), `${where}light.ambient: 0~1`);
      need(l.shadow === undefined || (typeof l.shadow === "object" && l.shadow !== null && isNum(l.shadow.range) && l.shadow.range > 0 && (l.shadow.strength === undefined || (isNum(l.shadow.strength) && l.shadow.strength >= 0 && l.shadow.strength <= 1))), `${where}light.shadow: { range > 0, strength 0~1 }`);
      const fogOk = (f: unknown): boolean => {
        const g = f as LightDef["fog"];
        return typeof g === "object" && g !== null && typeof g.color === "string" && isNum(g.start) && isNum(g.end) && g.start >= 0 && g.end > g.start;
      };
      need(l.fog === undefined || fogOk(l.fog), `${where}light.fog: { color, start, end } (0 <= start < end)`);
      const hex = (c: unknown) => typeof c === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c);
      need(l.color === undefined || hex(l.color), `${where}light.color: #rgb·#rrggbb 색 필요 (${JSON.stringify(l.color)})`);
      const cyc = l.cycle;
      if (cyc !== undefined) {
        // 낮밤은 값을 섞으므로 섞이는 것(열쇠와 그 기본값)은 모두 같은 꼴이어야 한다: 16진수 색, 같은 색 수의 하늘, 모두 있거나 모두 없는 안개
        const keys = typeof cyc === "object" && cyc !== null && Array.isArray(cyc.keys) ? cyc.keys : [];
        const at = `${where}light.cycle`;
        need(typeof cyc?.clock === "string" && typeof d.vars?.[cyc.clock] === "number", `${at}.clock: 숫자 vars 이름 (${JSON.stringify(cyc?.clock)})`);
        need(keys.length >= 2 && keys.every((k) => typeof k === "object" && k !== null), `${at}.keys: 열쇠 둘 이상`);
        const good = keys.filter((k) => typeof k === "object" && k !== null);
        const sky = d.backdrop?.sky, skies = [...(sky ? [sky] : []), ...good.flatMap((k) => (k.sky === undefined ? [] : [k.sky]))];
        need(skies.every((c) => Array.isArray(c) && c.length > 0 && c.every(hex)), `${at}: sky (열쇠와 backdrop.sky) 는 #rgb·#rrggbb 색들`);
        need(new Set(skies.map((c) => (Array.isArray(c) ? c.length : 0))).size <= 1, `${at}.keys: sky 의 색 수는 열쇠끼리(그리고 backdrop.sky 와) 같아야 섞인다`);
        need(!skies.length || !!sky || good.every((k) => k.sky !== undefined), `${at}.keys: sky 를 적으려면 backdrop.sky 가 있거나 모든 열쇠가 적는다 (없는 때에 하늘이 튄다)`);
        need(l.fog === undefined || hex(l.fog.color), `${at}: light.fog.color 는 #rgb·#rrggbb (섞는 색)`);
        need(good.every((k) => k.fog === undefined) || !!l.fog || good.every((k) => k.fog !== undefined), `${at}.keys: fog 를 적으려면 light.fog 가 있거나 모든 열쇠가 적는다 (없는 때에 안개가 튄다)`);
        const fromOf = (k: (typeof good)[number]) => (triple(k.from) ? k.from : triple(l.from) ? l.from : undefined);
        good.forEach((k, n) => {
          const w = `${at}.keys[${n}]`, prev = good[(n + good.length - 1) % good.length];
          need(isNum(k.at) && k.at >= 0 && k.at < 1 && (n === 0 || (isNum(good[n - 1].at) && k.at > good[n - 1].at)), `${w}.at: 0 이상 1 미만, 앞 열쇠보다 크게 (${JSON.stringify(k.at)})`);
          need(k.from === undefined || (triple(k.from) && k.from.some((v) => v !== 0)), `${w}.from: [x, y, z] (0 벡터 아님)`);
          need(k.color === undefined || hex(k.color), `${w}.color: #rgb·#rrggbb 색 필요`);
          need(k.ambient === undefined || (isNum(k.ambient) && k.ambient >= 0 && k.ambient <= 1), `${w}.ambient: 0~1`);
          need(k.fog === undefined || (fogOk(k.fog) && hex(k.fog.color)), `${w}.fog: { color(#rgb·#rrggbb), start, end } (0 <= start < end)`);
          // 이웃한 두 방향이 정반대면 섞다가 0 벡터를 지난다 (빛과 그림자가 사라진다)
          const a = fromOf(prev), b = fromOf(k);
          if (a && b) {
            const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2], la = Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]), lb = Math.sqrt(b[0] * b[0] + b[1] * b[1] + b[2] * b[2]);
            need(la === 0 || lb === 0 || dot / (la * lb) > OPPOSITE, `${w}.from: 앞 열쇠의 from 과 정반대다 (사이에 열쇠를 하나 더 둔다)`);
          }
        });
      }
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
