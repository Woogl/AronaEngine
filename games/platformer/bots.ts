// 플랫포머 봇. 타일맵과 적을 읽어 앞을 보고 점프 여부를 정한다.
// 메뉴 씬(플레이어가 없는 씬)에서는 jump 로 시작한다.
import type { Policy } from "../../engine/sim/headless.ts";
import { hazardAt, solidAt } from "../../engine/sim/tilemap.ts";
import { has } from "../../engine/sim/components.ts";
import { C } from "./components.gen.ts";
import { entities } from "../../engine/sim/ecs.ts";
import type { Entity, State } from "../../engine/sim/types.ts";

const player = (s: State) => entities(s).find((e) => has(e, C.player));
const onMenu = (s: State) => s.scene === "title";

/** 시작만 누르고 아무것도 안 함 — 시간 초과로 져야 한다 */
export const idle: Policy = (s) => (onMenu(s) ? ["jump"] : []);

/** 오른쪽으로만 달림 (점프 안 함) — 레벨에 장애물이 있다는 것을 검증 */
export const runner: Policy = (s) => (onMenu(s) ? ["jump"] : ["right"]);

/** 그 열로 가면 안전하게 내려설 수 있나: 발 한 칸 위부터 아래로 처음 만나는 solid 윗면이 있고 그 위가 가시가 아니다 (구덩이·가시밭이면 false) */
function safeColumn(def: Parameters<Policy>[1], x: number, feet: number): boolean {
  const ts = def.tilemap!.tileSize;
  for (let y = feet - ts; y < def.world.height; y += ts / 2) if (solidAt(def, x, y)) return !hazardAt(def, x, y - ts / 2);
  return false;
}

/** 보스전: 충격파는 뛰어넘고, 슬라임 왕이 걷는 동안 다가가 머리 위로 뛰어 밟고, 기절·웅크림·내려찍기 동안은 물러난다. 쓰러뜨리면 깃발로 간다 */
function duel(s: State, p: Entity): string[] {
  const toward = (x: number, slack = 12) => (p.pos.x < x - slack ? ["right"] : p.pos.x > x + slack ? ["left"] : []);
  const king = entities(s).find((e) => has(e, C.king));
  if (!king) {
    const flag = entities(s).find((e) => has(e, C.goal));
    return flag ? toward(flag.pos.x, 2) : [];
  }
  const dx = king.pos.x - p.pos.x;
  const away = dx > 0 ? ["left"] : ["right"];
  const k = king.components.king;
  const calm = Number(k.stun) <= 0 && king.onGround && king.sprite === "king_walk"; // 걷는 중: 밟을 수 있다
  // 다가오는 충격파가 가까우면 제자리에서 뛴다
  const shock = entities(s).some((e) => has(e, C.wave) && Math.abs(e.pos.x - p.pos.x) < 112 && (e.pos.x - p.pos.x) * e.vel.x < 0);
  if (!p.onGround) {
    const rising = p.vel.y < 0 ? ["jump"] : [];
    if (Number(k.stun) > 0) return [...away, ...rising]; // 밟고 튕긴 뒤: 멀어진다
    return [...(calm || !king.onGround ? toward(king.pos.x) : []), ...rising];
  }
  if (shock) return ["jump"];
  if (!calm) return Math.abs(dx) < 300 ? away : [];
  return Math.abs(dx) < 220 ? [...toward(king.pos.x), "jump"] : toward(king.pos.x);
}

/** 움직이는 발판(platform 컴포넌트 엔티티) */
const ferries = (s: State) => entities(s).filter((e: Entity) => has(e, C.platform));

/** 오른쪽으로 달리다가 벽·구덩이·가시·적(슬라임·달팽이·가시 슬라임)이 앞에 있으면 점프. 올라가는 동안 버튼을 유지해 최대 높이로.
 *  뛰어서 못 건널 만큼 넓은 가시밭·구덩이 앞에서는 움직이는 발판이 앞에 올 때까지 기다렸다 올라타고, 건너편 땅이 닿으면 내린다 */
export const jumper: Policy = (s, def) => {
  if (onMenu(s)) return ["jump"];
  const p = player(s);
  if (!p) return [];
  if (s.scene === "boss") return duel(s, p);
  const ts = def.tilemap!.tileSize;
  const front = p.pos.x + p.collider.w / 2;
  const feet = p.pos.y + p.collider.h / 2;
  const below = (f: Entity) => Math.abs(p.pos.x - f.pos.x) < f.collider.w / 2 + p.collider.w / 2 && f.pos.y - f.collider.h / 2 >= feet - 2;
  const riding = ferries(s).find((f) => p.onGround && below(f) && Math.abs(feet - (f.pos.y - f.collider.h / 2)) < 1);
  if (riding) return safeColumn(def, front + ts * 0.3, feet) ? ["right"] : []; // 발판 위: 건너편 땅이 바로 앞이면 걸어 내린다
  if (!p.onGround) {
    // 발판 쪽으로 떨어지는 중이면 발판 가운데로 몸을 맞춘다
    const target = ferries(s).find((f) => below(f) || Math.abs(p.pos.x - f.pos.x) < ts * 2.5);
    const steer = target && !safeColumn(def, p.pos.x, feet) ? (p.pos.x < target.pos.x - 12 ? ["right"] : p.pos.x > target.pos.x + 12 ? ["left"] : []) : ["right"];
    return p.vel.y < 0 ? [...steer, "jump"] : steer; // 가변 점프: 올라가는 동안 끝까지 누름
  }
  const ahead = (dx: number) => front + dx;
  const wall = solidAt(def, ahead(ts * 0.5), feet - 8);
  // 구덩이 = 앞쪽 아래로 월드 끝까지 바닥이 없음 (플랫폼 끝은 그냥 걸어서 내려감)
  let gap = true;
  for (let y = feet + 4; y < def.world.height; y += ts / 2) if (solidAt(def, ahead(ts * 0.4), y)) gap = false;
  const spike = hazardAt(def, ahead(ts * 0.6), feet - 4) || hazardAt(def, ahead(ts * 1.1), feet - 4);
  // 가시·구덩이 너머 뛰어서 닿는 범위(4칸) 안에 디딜 땅이 없으면 넓은 위험: 움직이는 발판이 바로 앞에 와서 멀어지기 시작할 때 올라탄다
  if ((gap || spike) && ![1.5, 2.5, 3.5].some((k) => safeColumn(def, ahead(ts * k), feet))) {
    const ready = ferries(s).some((f) => f.vel.x > 0 && f.pos.y < feet && f.pos.x - f.collider.w / 2 > p.pos.x - ts && f.pos.x - f.collider.w / 2 < ahead(ts * 0.5));
    return ready ? ["right", "jump"] : [];
  }
  const enemy = entities(s).some(
    (e: Entity) => (has(e, C.enemy) || has(e, C.spiker)) && e.pos.x > p.pos.x && e.pos.x - p.pos.x < ts * 2.2 && Math.abs(e.pos.y - p.pos.y) < ts,
  );
  return wall || gap || spike || enemy ? ["right", "jump"] : ["right"];
};

export const bots = { idle, runner, jumper };
