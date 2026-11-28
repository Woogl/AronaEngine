import { parseNotes } from "./music.ts";
import { sceneDef } from "./world.ts";
import type { GameDef, SystemRegistry } from "./types.ts";

const PAD_BUTTONS = new Set(
  "A B X Y LB RB LT RT Back Start LS RS Up Down Left Right LStickLeft LStickRight LStickUp LStickDown".split(" "),
);

/** 게임 정의(JSON) 정적 검증. AI가 JSON을 고친 뒤 가장 먼저 돌리는 피드백 루프. 에러 문자열 배열을 반환. */
export function validateDef(def: GameDef, systems: SystemRegistry): string[] {
  const errs: string[] = [];
  const need = (cond: unknown, msg: string) => void (!cond && errs.push(msg));
  need(def.id && typeof def.id === "string", "id: 문자열 필요");
  need(def.tickRate > 0, "tickRate: 양수 필요");
  const prefabs = new Set(Object.keys(def.prefabs ?? {}));
  const sprites = new Set(Object.keys(def.sprites ?? {}));
  const anims = new Set(Object.keys(def.animations ?? {}));
  const scenes = new Set(Object.keys(def.scenes ?? {}));
  const music = new Set(Object.keys(def.music ?? {}));
  const isPicture = (n: string) => sprites.has(n) || anims.has(n);

  // 입력
  for (const [name, a] of Object.entries(def.actions ?? {})) {
    need(!name.startsWith("@"), `actions.${name}: "@" 로 시작하는 이름은 포인터 입력용으로 예약됨`);
    for (const m of a.mouse ?? []) need(["left", "middle", "right"].includes(m), `actions.${name}.mouse: left|middle|right 중 하나 ("${m}")`);
    for (const b of a.pad ?? []) need(PAD_BUTTONS.has(b), `actions.${name}.pad: 없는 버튼 "${b}" (가능: ${[...PAD_BUTTONS].join(" ")})`);
  }
  // 스프라이트 / 애니메이션
  for (const [name, sp] of Object.entries(def.sprites ?? {})) {
    need(sp.pixels?.length > 0, `sprites.${name}: pixels 비어 있음`);
    sp.pixels?.forEach((row, y) => {
      need(row.length === sp.pixels[0].length, `sprites.${name}.pixels[${y}]: 너비 ${row.length} ≠ 첫 줄 ${sp.pixels[0].length}`);
      for (const ch of row) if (ch !== "." && !(ch in sp.palette)) need(false, `sprites.${name}.pixels[${y}]: palette 에 없는 문자 "${ch}"`);
    });
  }
  for (const [name, an] of Object.entries(def.animations ?? {})) {
    need(!sprites.has(name), `animations.${name}: 같은 이름의 스프라이트가 있음`);
    need(an.frames?.length > 0, `animations.${name}: frames 비어 있음`);
    need(an.fps > 0, `animations.${name}: fps 양수 필요`);
    for (const f of an.frames ?? []) need(sprites.has(f), `animations.${name}: 없는 스프라이트 "${f}"`);
  }
  for (const [name, p] of Object.entries(def.prefabs ?? {}))
    if (p.sprite) need(isPicture(p.sprite), `prefabs.${name}.sprite: 없는 스프라이트/애니메이션 "${p.sprite}"`);
  // 사운드 / 음악 / 파티클
  for (const [ev, snd] of Object.entries(def.sfx ?? {})) need(def.sounds?.[snd], `sfx.${ev}: 없는 사운드 "${snd}"`);
  for (const [name, m] of Object.entries(def.music ?? {})) {
    need(m.bpm > 0, `music.${name}.bpm: 양수 필요`);
    need(m.voices?.length > 0, `music.${name}.voices: 비어 있음`);
    m.voices?.forEach((v, i) => {
      const r = parseNotes(v.notes ?? "");
      if ("error" in r) need(false, `music.${name}.voices[${i}].notes: ${r.error}`);
    });
  }
  if (def.bgm) need(music.has(def.bgm), `bgm: 없는 음악 "${def.bgm}"`);
  for (const [name, p] of Object.entries(def.particles ?? {})) {
    need(p.count > 0 && p.life > 0, `particles.${name}: count/life 양수 필요`);
    need(p.colors?.length > 0, `particles.${name}.colors: 비어 있음`);
    need(p.speed?.length === 2 && p.speed[0] <= p.speed[1], `particles.${name}.speed: [min, max] 필요`);
  }
  for (const [ev, pt] of Object.entries(def.fx ?? {})) need(def.particles?.[pt], `fx.${ev}: 없는 파티클 "${pt}"`);
  // 저장
  for (const v of def.save?.vars ?? []) need(v in def.vars, `save.vars: vars 에 없는 변수 "${v}"`);
  // 씬
  if (def.scenes) {
    need(def.startScene && scenes.has(def.startScene), `startScene: scenes 에 있는 이름 필요 ("${def.startScene ?? ""}")`);
    for (const [name, sc] of Object.entries(def.scenes)) {
      for (const k of ["onWin", "onLose"] as const) if (sc[k]) need(scenes.has(sc[k]!), `scenes.${name}.${k}: 없는 씬 "${sc[k]}"`);
      if (sc.bgm) need(music.has(sc.bgm), `scenes.${name}.bgm: 없는 음악 "${sc.bgm}"`);
    }
  } else need(!def.startScene, "startScene: scenes 가 없음");

  const tags = new Set(Object.values(def.prefabs ?? {}).flatMap((p) => p.tags ?? []));
  for (const name of def.scenes ? Object.keys(def.scenes) : [""]) {
    const d = sceneDef(def, name);
    const at = name ? `scenes.${name}: ` : "";
    const nd = (cond: unknown, msg: string) => need(cond, at + msg);
    nd(d.world?.width > 0 && d.world?.height > 0, "world.width/height: 양수 필요");
    nd(Array.isArray(d.initial) && Array.isArray(d.systems), "initial/systems: 배열 필요");
    d.initial?.forEach((i, n) => nd(prefabs.has(i.prefab), `initial[${n}].prefab: 없는 프리팹 "${i.prefab}"`));
    const events = new Set<string>(["jump", "scene"]); // 빌트인이 고정 이름으로 내는 이벤트
    d.systems?.forEach((s, n) => {
      nd(systems[s.use], `systems[${n}].use: 없는 시스템 "${s.use}" (가능: ${Object.keys(systems).join(", ")})`);
      const w = (s.with ?? {}) as Record<string, any>;
      for (const k of ["tag", "a", "b"]) if (typeof w[k] === "string") nd(tags.has(w[k]), `systems[${n}].with.${k}: 어떤 프리팹에도 없는 태그 "${w[k]}"`);
      if (typeof w.prefab === "string") nd(prefabs.has(w.prefab), `systems[${n}].with.prefab: 없는 프리팹 "${w.prefab}"`);
      if (typeof w.scene === "string") nd(scenes.has(w.scene), `systems[${n}].with.scene: 없는 씬 "${w.scene}"`);
      for (const a of [w.action].flat()) if (typeof a === "string") nd(a in def.actions, `systems[${n}].with.action: 없는 액션 "${a}"`);
      if (s.use === "animate") for (const k of ["idle", "run", "jump", "fall"]) if (typeof w[k] === "string") nd(isPicture(w[k]), `systems[${n}].with.${k}: 없는 스프라이트/애니메이션 "${w[k]}"`);
      if (s.use === "followPointer") nd(def.pointer, `systems[${n}]: followPointer 는 game.json 에 "pointer": true 필요`);
      // event, hazardEvent, fallEvent 처럼 "event"로 끝나는 파라미터는 이 시스템이 발생시키는 이벤트
      if (s.use !== "onEvent") for (const [k, v] of Object.entries(w)) if (/event$/i.test(k) && typeof v === "string") events.add(v);
      for (const op of w.do ?? []) {
        if (op.op === "spawn") nd(prefabs.has(op.prefab), `systems[${n}].do: 없는 프리팹 "${op.prefab}"`);
        if (op.op === "goto") nd(scenes.has(op.scene), `systems[${n}].do: 없는 씬 "${op.scene}"`);
        for (const k of ["var", "from"]) if (typeof op[k] === "string") nd(op[k] in d.vars, `systems[${n}].do: vars 에 없는 변수 "${op[k]}"`);
      }
    });
    d.systems?.forEach((s, n) => {
      const ev = (s.with as any)?.event;
      if (s.use === "onEvent") nd(events.has(ev), `systems[${n}]: onEvent "${ev}" 를 발생시키는 시스템이 없음 (게임 전용 시스템이 emit 한다면 무시 가능)`);
    });
    const tm = d.tilemap;
    if (tm) {
      nd(tm.tileSize > 0, "tilemap.tileSize: 양수 필요");
      const w = tm.rows[0]?.length ?? 0;
      tm.rows.forEach((row, y) => {
        nd(row.length === w, `tilemap.rows[${y}]: 너비 ${row.length} ≠ 첫 줄 ${w}`);
        for (const ch of row) if (ch !== " " && ch !== "." && !(ch in tm.legend)) nd(false, `tilemap.rows[${y}]: legend 에 없는 문자 "${ch}"`);
      });
      nd(w * tm.tileSize === d.world.width && tm.rows.length * tm.tileSize === d.world.height,
        `tilemap: 크기 ${w * tm.tileSize}x${tm.rows.length * tm.tileSize} ≠ world ${d.world.width}x${d.world.height}`);
      for (const [ch, t] of Object.entries(tm.legend)) {
        if (t.prefab) nd(prefabs.has(t.prefab), `tilemap.legend["${ch}"].prefab: 없는 프리팹 "${t.prefab}"`);
        if (t.sprite) nd(sprites.has(t.sprite), `tilemap.legend["${ch}"].sprite: 없는 스프라이트 "${t.sprite}"`);
      }
    }
    if (d.camera) nd(tags.has(d.camera.follow), `camera.follow: 없는 태그 "${d.camera.follow}"`);
    for (const h of d.hud ?? []) {
      for (const m of h.text.matchAll(/\{(\w+)\}/g)) nd(m[1] in d.vars, `hud: 없는 변수 {${m[1]}}`);
      if (h.icon) nd(sprites.has(h.icon), `hud: 없는 스프라이트 icon "${h.icon}"`);
      if (h.repeat) nd(h.repeat in d.vars && h.icon, `hud: repeat 는 vars 변수와 icon 필요 ("${h.repeat}")`);
    }
    for (const l of d.backdrop?.layers ?? []) nd(sprites.has(l.sprite), `backdrop.layers: 없는 스프라이트 "${l.sprite}"`);
  }
  return errs;
}
