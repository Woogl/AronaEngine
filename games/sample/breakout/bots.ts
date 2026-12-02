// 플레이테스트 봇. 타이틀·결과 화면에서는 start 로 시작한다.
import { core } from "../../../engine/sim/ecs.ts";
import type { Policy } from "../../../engine/sim/headless.ts";
import type { GameDef, State } from "../../../engine/sim/types.ts";
import { C } from "./components.gen.ts";

const playing = (s: State) => s.scene.startsWith("stage");

/** 시작만 누르고 아무것도 안 함: 공을 놓쳐 결국 진다 */
export const idle: Policy = (s) => (playing(s) ? [] : ["start"]);

interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
}
function bodies(s: State, tag: string): Body[] {
  const out: Body[] = [];
  for (const t of s.ecs.tables) {
    if (!t.components.includes(tag)) continue;
    const c = core(t);
    for (let i = 0; i < t.ids.length; i++) out.push({ x: c.x[i], y: c.y[i], vx: c.vx[i], vy: c.vy[i] });
  }
  return out;
}

/** 공이 패들 높이(y)에 닿을 때의 x: 좌우 벽 반사를 접어서 계산 */
function landingX(b: Body, y: number, def: GameDef): number {
  const w = def.world.width;
  const t = (y - b.y) / b.vy;
  const raw = b.x + b.vx * t;
  const m = ((raw % (2 * w)) + 2 * w) % (2 * w);
  return m > w ? 2 * w - m : m;
}

/** 패들을 이만큼 공 옆으로 대서 각도를 바꾼다 (주기마다 바꿔 같은 길만 반복하지 않게, 봇 판단 기준) */
const OFFSETS = [-18, 10, 22, -10, 4];
const OFFSET_TICKS = 300;
/** 공이 이 초보다 멀고, 아이템이 공보다 이 초 넘게 먼저 닿으면 아이템부터 받는다 */
const BALL_FAR = 0.9;
const CAP_LEAD = 0.4;

/** 숙련 봇: 마우스로 가장 급한(아래로 오는 공 중 가장 낮은) 공이 떨어질 자리에 패들을 대고, 여유가 있으면 떨어지는 아이템을 받는다 */
export const sweeper: Policy = (s, def) => {
  if (!playing(s)) return ["start"];
  const pad = bodies(s, C.player)[0];
  if (!pad) return [];
  const falling = bodies(s, C.ball)
    .filter((b) => b.vy > 0)
    .sort((a, b) => b.y - a.y);
  const offset = OFFSETS[Math.floor(s.tick / OFFSET_TICKS) % OFFSETS.length];
  let x = pad.x;
  const ball = falling[0];
  if (ball) {
    const eta = (pad.y - ball.y) / ball.vy; // 초
    const cap = bodies(s, C.capsule).sort((a, b) => b.y - a.y)[0];
    const capEta = cap ? (pad.y - cap.y) / cap.vy : Infinity;
    // 공이 한참 멀고 아이템이 먼저 닿으면 아이템부터
    x = cap && eta > BALL_FAR && capEta < eta - CAP_LEAD ? cap.x : landingX(ball, pad.y, def) + offset;
  } else {
    const first = bodies(s, C.ball)[0];
    const cap = bodies(s, C.capsule).sort((a, b) => b.y - a.y)[0];
    if (cap) x = cap.x;
    else if (first) x = first.x;
  }
  return [`@${x},${pad.y}`];
};

export const bots = { idle, sweeper };
