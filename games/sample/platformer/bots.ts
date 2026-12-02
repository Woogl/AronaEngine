// Arona Run 봇. 매 틱 몇 가지 입력 계획(그냥 달리기·미끄러지기·지금/조금 뒤 점프·공중 점프 시점)을 짧게 미리 굴려 보고, 가장 오래 다치지 않는 계획의 이번 틱 입력을 낸다.
// 메뉴 씬(플레이어가 없는 씬)에서는 jump 를 눌렀다 뗐다 하며 포커스된 버튼(시작·다음 코스)을 고른다.
import type { Policy } from "../../../engine/sim/headless.ts";
import { groundAt, hazardAt, overlappingTiles, slopeStep, slopeSurface, solidAt, tileAt } from "../../../engine/sim/tilemap.ts";
import { C } from "./components.gen.ts";
import { viewRow } from "../../../engine/sim/ecs.ts";
import type { Entity, GameDef, State } from "../../../engine/sim/types.ts";

const RUN_SCENES = ["run1", "run2", "run3"];
const HORIZON = 120; // 미리 보는 틱 수
const DT = 1 / 60;

/** 그 컴포넌트를 가진 엔티티만 읽는다 (코인 수백 개는 읽지 않는다) */
const withComp = (s: State, comp: string): Entity[] => s.ecs.tables.filter((t) => t.components.includes(comp)).flatMap((t) => t.ids.map((_, r) => viewRow(t, r)));
const player = (s: State) => withComp(s, C.player)[0];
const menuPress = (s: State) => (s.sceneTick % 2 === 0 ? ["jump"] : []); // 누를 때마다 새로 눌림

/** 지금 씬 정의에서 그 시스템 줄의 with 값 */
function param(def: GameDef, use: string, key: string, match?: (w: Record<string, unknown>) => boolean): number {
  for (const sys of def.systems ?? []) {
    const w = (sys.with ?? {}) as Record<string, unknown>;
    if (sys.use === use && (!match || match(w)) && typeof w[key] === "number") return w[key];
  }
  throw new Error(`${use}.${key} 가 없다`);
}

interface Body {
  x: number;
  y: number;
  vy: number;
  h: number;
  ground: boolean;
  air: number;
  held: boolean;
}
interface Mover {
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
  turn: number;
  ticks: number;
}
interface Plan {
  jumpAt?: number;
  airAt?: number;
  runFor?: number;
  slideFor?: number;
}
interface World {
  def: GameDef;
  w: number;
  tall: number;
  low: number;
  speed: number;
  topSpeed: number;
  accel: number;
  g: number;
  maxFall: number;
  jump: number;
  cut: number;
  bounce: number;
  airJumps: number;
  goalX: number;
  foes: Mover[];
  thorns: Mover[];
  lifts: Mover[];
}

const box = (e: Entity): Mover => {
  const sh = e.components.shuttle;
  return { x: e.pos.x, y: e.pos.y, w: e.collider.w ?? 0, h: e.collider.h ?? 0, vx: e.vel.x, vy: e.vel.y, turn: Number(sh?.turnTicks ?? 0), ticks: Number(sh?.ticks ?? 0) };
};
const hits = (a: { x: number; y: number; w: number; h: number }, b: Mover) => Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h;

/** 발판을 한 틱 움직인다 (shuttle 과 같은 규칙) */
function stepLift(l: Mover) {
  if (l.turn > 0 && ++l.ticks >= l.turn) (l.ticks = 0), (l.vy = -l.vy), (l.vx = -l.vx);
  l.x += l.vx * DT;
  l.y += l.vy * DT;
}

/** 적을 한 틱 움직인다 (patrol 처럼 벽·낭떠러지에서 돌아선다, 경사는 무시) */
function stepFoe(def: GameDef, f: Mover) {
  const dir = Math.sign(f.vx) || -1, front = f.x + dir * (f.w / 2 + 1), feet = f.y + f.h / 2;
  if (solidAt(def, front, f.y) || !groundAt(def, front, feet + 2)) f.vx = -f.vx;
  f.x += f.vx * DT;
}

/** 내려서는 면: 이번 틱 발이 from → to 로 갈 때 처음 닿는 윗면 (solid·platform 타일, 경사, 발판). 없으면 undefined */
function landing(wd: World, x: number, from: number, to: number, ground: boolean, lifts: Mover[]): number | undefined {
  const def = wd.def, ts = def.tilemap?.tileSize ?? 32, half = wd.w / 2 - 1;
  let best: number | undefined;
  const take = (top: number) => (best = best === undefined ? top : Math.min(best, top));
  const snap = ground ? 10 : 0; // 땅에서 걸을 때는 내리막 경사를 따라 붙는다
  for (let ty = Math.floor((from - ts) / ts); ty <= Math.floor((to + snap) / ts); ty++) {
    const s = slopeSurface(def, Math.floor(x / ts), ty, x);
    if (s !== undefined && to + snap >= s && from <= s + 12) take(s);
    for (const px of [x - half, x + half]) {
      const tx = Math.floor(px / ts), t = tileAt(def, tx, ty), top = ty * ts;
      if ((t.solid || t.platform) && !tileAt(def, tx, ty - 1).solid && from <= top + 0.5 && to + snap >= top) take(top);
    }
  }
  for (const l of lifts) {
    const top = l.y - l.h / 2;
    if (Math.abs(x - l.x) < l.w / 2 + half && from <= top + 4 && to + snap >= top) take(top);
  }
  return best;
}

/** 반사 조작 (계획한 입력이 끝난 뒤 굴려 볼 때 쓴다): 앞이 구덩이·가시·벽·적이면 뛰고, 낮은 가시덩굴이 다가오면 미끄러진다 */
function reflex(wd: World, b: Body, speed: number, foes: Mover[], lifts: Mover[]): { jump: boolean; slide: boolean } {
  const def = wd.def, feet = b.y + b.h / 2, front = b.x + wd.w / 2;
  const reach = front + speed * 0.2;
  let jump = false;
  for (let x = front + 4; x <= reach && !jump; x += 8) {
    const support = landing(wd, x, feet - 2, feet + 2, true, lifts) !== undefined;
    if (!support || hazardAt(def, x, feet - 6) || solidAt(def, x, feet - 6)) jump = true;
  }
  if (foes.some((f) => f.x - f.w / 2 > b.x && f.x - f.w / 2 - front < speed * 0.3 && Math.abs(f.y - b.y) < 24)) jump = true;
  const slide = wd.thorns.some((th) => {
    const bottom = th.y + th.h / 2;
    return th.x + th.w / 2 > b.x - wd.w / 2 && th.x - th.w / 2 < front + 24 && bottom > feet - wd.tall && bottom <= feet - wd.low;
  });
  return { jump: jump && !slide, slide };
}

/** 계획대로 굴려 본다: 다치거나 떨어지거나 벽에 막히기 전까지 버틴 틱 수 (골에 닿거나 끝까지 버티면 horizon).
 *  계획한 입력(지금·조금 뒤 점프, 공중 점프 시점, 미끄러지는 틱 수)이 끝나면 반사 조작으로 이어 간다 (coast 면 착지할 때까지 아무것도 안 하고 멈춘다) */
function rollout(wd: World, start: Body, plan: Plan, startInvuln: number, horizon = HORIZON, coast = false): number {
  const b = { ...start };
  const foes = wd.foes.map((f) => ({ ...f }));
  const lifts = wd.lifts.map((l) => ({ ...l }));
  let speed = wd.speed;
  let windowOpen = plan.jumpAt !== undefined || plan.airAt !== undefined || coast; // 점프 계획은 착지할 때까지
  let jumped = false;
  const def = wd.def, height = def.world.height, ts = def.tilemap?.tileSize ?? 32;
  for (let t = 0; t < horizon; t++) {
    const invuln = startInvuln - t > 0;
    if (windowOpen && b.ground && (jumped || plan.jumpAt === undefined) && t > 0) {
      if (coast) return horizon; // 무사히 내려섰다
      windowOpen = false;
    }
    const explicit = windowOpen || t < (plan.runFor ?? 0) || t < (plan.slideFor ?? 0);
    let press: boolean, slide: boolean;
    if (explicit) {
      press = (b.ground && plan.jumpAt === t) || (!b.ground && plan.airAt === t);
      slide = t < (plan.slideFor ?? 0);
    } else {
      const r = reflex(wd, b, speed, foes, lifts);
      press = b.ground && r.jump;
      slide = r.slide;
      // 공중: 꼭대기에서 그대로 떨어지면 다칠 때만 한 번 더 뛴다
      if (!b.ground && b.air < wd.airJumps && b.vy >= 0 && b.vy < wd.g * DT * 1.5) press = rollout({ ...wd, foes, lifts }, b, {}, startInvuln - t, 90, true) < 90;
    }
    // 입력: 누른 틱에 뛰고, 공중에서 올라가는 동안은 누른 채로 (봇이 실제로 내는 입력과 같은 규칙)
    const held = press || (!b.ground && b.vy < 0 && b.held);
    const pressed = held && !b.held, released = !held && b.held;
    b.held = held;
    speed = Math.min(wd.topSpeed, speed + wd.accel * DT);
    if (pressed && b.ground) (b.vy = -wd.jump), (b.ground = false), (jumped = true);
    else if (pressed && b.air < wd.airJumps) (b.vy = -wd.jump), (b.air += 1);
    if (released && b.vy < 0) b.vy *= wd.cut;
    for (const l of lifts) stepLift(l);
    b.vy = Math.min(b.vy + wd.g * DT, wd.maxFall);
    const feet0 = b.y + b.h / 2;
    const nx = b.x + speed * DT;
    // 벽: 앞 모서리가 solid 에 막히면 (경사 꼭대기로 올라서는 중은 빼고) 멈춰 선다
    const front = nx + wd.w / 2;
    const wallAt = (y: number) => solidAt(def, front, y) && !slopeStep(def, Math.floor(front / ts), Math.floor(y / ts), feet0, wd.w / 2);
    if (wallAt(feet0 - 4) || wallAt(b.y - b.h / 2 + 2)) return t;
    b.x = nx;
    const feet1 = feet0 + b.vy * DT;
    const top = b.vy >= 0 ? landing(wd, b.x, feet0, feet1, b.ground, lifts) : undefined;
    if (top !== undefined) {
      b.y = top - b.h / 2;
      b.vy = 0;
      b.ground = true;
      b.air = 0;
    } else {
      b.y += b.vy * DT;
      b.ground = false;
    }
    // 미끄러지기: 땅에서 누르고 있는 동안만 낮다 (발은 그대로)
    const h = b.ground && slide ? wd.low : wd.tall;
    b.y += (b.h - h) / 2;
    b.h = h;
    if (b.y - b.h / 2 > height) return t;
    const me = { x: b.x, y: b.y, w: wd.w, h: b.h };
    if (!invuln && overlappingTiles(def, { x: b.x, y: b.y }, { x: wd.w, y: b.h }).some(([tx, ty]) => tileAt(def, tx, ty).hazard)) return t;
    if (!invuln && wd.thorns.some((th) => hits(me, th))) return t;
    for (let i = foes.length - 1; i >= 0; i--) {
      const f = foes[i];
      stepFoe(def, f);
      if (!hits(me, f)) continue;
      if (b.vy > 0 && feet0 <= f.y - f.h / 2 + 6) {
        b.vy = -wd.bounce; // 밟기
        b.ground = false;
        foes.splice(i, 1);
      } else if (!invuln) return t;
    }
    if (b.x >= wd.goalX) return horizon;
  }
  return horizon;
}

/** 코스 위: 계획들 가운데 가장 오래 버티는 것 (같으면 앞의 것 = 덜 움직이는 것). 첫 계획은 반사 조작 그대로 */
function plan(s: State, def: GameDef, p: Entity): string[] {
  const speed = Number(s.vars.speed);
  const near = (e: Entity) => e.pos.x > p.pos.x - 64 && e.pos.x < p.pos.x + speed * (HORIZON / 60) + 96;
  const flag = withComp(s, C.goal)[0];
  const wd: World = {
    def,
    w: p.collider.w ?? 20,
    tall: param(def, "runnerBody", "tall"),
    low: param(def, "runnerBody", "low"),
    speed,
    topSpeed: Number(s.vars.topSpeed),
    accel: param(def, "autoRun", "accel"),
    g: param(def, "gravity", "g", (w) => w.tag !== "ghost"),
    maxFall: param(def, "gravity", "maxFall", (w) => w.tag !== "ghost"),
    jump: param(def, "jump", "jump"),
    cut: param(def, "jump", "jumpCut"),
    bounce: param(def, "stomp", "bounce"),
    airJumps: Number(p.components.runner?.airJumps ?? 0),
    goalX: flag ? flag.pos.x : Infinity,
    foes: withComp(s, C.enemy).filter(near).map(box),
    thorns: withComp(s, C.bramble).filter(near).map(box),
    lifts: withComp(s, C.platform).filter(near).map(box),
  };
  const body: Body = {
    x: p.pos.x,
    y: p.pos.y,
    vy: p.vel.y,
    h: p.collider.h ?? wd.tall,
    ground: !!p.onGround,
    air: Number(p.components.jumper?.air ?? 0),
    held: s.held.includes("jump"),
  };
  const invuln = Number(p.components.hurtable?.ticks ?? 0);
  const plans: Plan[] = [{}];
  const airTimes = [0, 3, 6, 9, 12, 16, 20, 24, 28, 32, 38, 44];
  if (body.ground) {
    for (const n of [4, 8, 14]) plans.push({ runFor: n });
    for (const n of [8, 16, 24, 32, 45]) plans.push({ slideFor: n });
    for (const jumpAt of [0, 3, 6]) {
      plans.push({ jumpAt });
      for (const k of airTimes) if (k >= 12) plans.push({ jumpAt, airAt: jumpAt + k });
    }
  } else {
    plans.push({ airAt: -1 }); // 착지할 때까지 공중 점프 없음
    for (const k of airTimes) plans.push({ airAt: k });
  }
  let best = plans[0], bestScore = -1;
  for (const pl of plans) {
    if (bestScore >= HORIZON) break; // 앞 계획이 끝까지 버티면 그것으로 (대부분의 틱은 반사 조작 하나만 굴린다)
    const score = rollout(wd, body, pl, invuln);
    if (score > bestScore) (best = pl), (bestScore = score);
  }
  // 고른 계획의 이번 틱 입력 (반사 조작이면 반사가 정한 것)
  let press: boolean, slide: boolean;
  if (best.jumpAt !== undefined || best.airAt !== undefined) (press = (body.ground && best.jumpAt === 0) || (!body.ground && best.airAt === 0)), (slide = false);
  else if ((best.runFor ?? 0) > 0) (press = false), (slide = false);
  else if ((best.slideFor ?? 0) > 0) (press = false), (slide = true);
  else {
    const r = reflex(wd, body, speed, wd.foes, wd.lifts);
    press = body.ground && r.jump;
    slide = r.slide;
    if (!body.ground && body.air < wd.airJumps && body.vy >= 0 && body.vy < wd.g * DT * 1.5) press = rollout(wd, body, {}, invuln, 90, true) < 90;
  }
  const held = press || (!body.ground && body.vy < 0 && body.held);
  return [...(held ? ["jump"] : []), ...(slide && body.ground ? ["slide"] : [])];
}

/** 끝까지 달린다: 메뉴에서는 포커스된 버튼(시작·다음 코스)을 누르고, 코스에서는 계획을 고른다 */
export const jumper: Policy = (s, def) => {
  if (!RUN_SCENES.includes(s.scene)) return menuPress(s);
  const p = player(s);
  return p ? plan(s, def, p) : [];
};

/** 시작만 누르고 아무것도 안 함: 첫 가시·구덩이에서 져야 한다 */
export const idle: Policy = (s) => (RUN_SCENES.includes(s.scene) ? [] : s.scene === "title" ? menuPress(s) : []);

/** 점프만 하고 미끄러지지 않는다: 낮은 가시덩굴 터널에서 다친다 */
export const hopper: Policy = (s, def) => (jumper(s, def) as string[]).filter((a) => a !== "slide");

export const bots = { idle, jumper, hopper };
