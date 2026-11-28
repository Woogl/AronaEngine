// 트윈: 숫자 필드를 시간에 따라 from → to 로 부드럽게 바꾸는 빌트인 시스템과 이징 곡선 (결정론: 사칙연산과 cosSin 만)
import { cosSin } from "./math.ts";
import { splitField } from "./components.ts";
import { numCol } from "./ecs.ts";
import { num, oneOf, opt, ref, system, tags } from "./params.ts";
import type { SystemRegistry } from "./types.ts";

/** 이징 곡선: 0..1 진행 → 0..1 값 (in: 천천히 시작, out: 천천히 끝, inOut: 둘 다, back: 살짝 넘쳤다 돌아옴, bounce: 튕기며 멈춤) */
export const EASES = {
  linear: (t: number) => t,
  inQuad: (t: number) => t * t,
  outQuad: (t: number) => t * (2 - t),
  inOutQuad: (t: number) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t)),
  inCubic: (t: number) => t * t * t,
  outCubic: (t: number) => 1 - (1 - t) * (1 - t) * (1 - t),
  inOutCubic: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - 4 * (1 - t) * (1 - t) * (1 - t)),
  inOutSine: (t: number) => (1 - cosSin(180 * t)[0]) / 2,
  outBack: (t: number) => 1 + 2.70158 * (t - 1) * (t - 1) * (t - 1) + 1.70158 * (t - 1) * (t - 1),
  outBounce: (t: number) => {
    const k = 7.5625;
    if (t < 1 / 2.75) return k * t * t;
    if (t < 2 / 2.75) return k * (t - 1.5 / 2.75) * (t - 1.5 / 2.75) + 0.75;
    if (t < 2.5 / 2.75) return k * (t - 2.25 / 2.75) * (t - 2.25 / 2.75) + 0.9375;
    return k * (t - 2.625 / 2.75) * (t - 2.625 / 2.75) + 0.984375;
  },
} as const;
export type Ease = keyof typeof EASES;
const EASE_NAMES = Object.keys(EASES) as Ease[];

/** 시작한 지 ticks 틱 지난 트윈의 진행(0..1, 이징 전). once 는 끝에서 멈추고, loop 는 처음부터 다시, pingpong 은 갔다가 돌아온다 */
export function tweenPhase(ticks: number, period: number, repeat: "once" | "loop" | "pingpong"): number {
  if (period <= 0) return 1;
  const k = Math.max(0, ticks / period); // 시계를 음수로 두면 그만큼 기다렸다 시작
  if (repeat === "once") return Math.min(k, 1);
  if (repeat === "loop") return k - Math.floor(k);
  const m = k - 2 * Math.floor(k / 2); // 0..2
  return m <= 1 ? m : 2 - m;
}

export const tweenSystems: SystemRegistry = {
  tween: system(
    {
      tag: tags(),
      field: ref("numberField"),
      from: num(),
      to: num(),
      seconds: num(),
      ease: opt(oneOf(EASE_NAMES), "linear"),
      repeat: opt(oneOf(["once", "loop", "pingpong"] as const), "once"),
    },
    "tween 컴포넌트를 가진 tag 엔티티의 field(\"컴포넌트.필드\")를 tween.ticks(시작한 뒤 틱, 엔진이 매 틱 끝에 1씩 늘림)에 따라 from → to 로 seconds 초 동안 ease 곡선으로 바꾼다. repeat: once(끝 값에 멈춤)·loop(처음부터 다시)·pingpong(갔다가 돌아옴). 한 엔티티에 여러 줄을 두면 같은 시계로 여러 필드가 함께 움직인다. 다시 시작은 ctx.setField(id, \"tween.ticks\", 0), 음수면 그만큼 기다렸다 시작. 끝난 once 도 매 틱 끝 값을 쓰므로 같은 필드는 한 줄만, 게임 규칙이 쓰는 필드에는 두지 않는다",
    (ctx, p) => {
      const period = p.seconds * ctx.def.tickRate, ease = EASES[p.ease];
      for (const t of ctx.tables(p.tag, "tween", splitField(p.field)[0])) {
        const col = numCol(t, p.field), ticks = numCol(t, "tween.ticks");
        if (!col || !ticks) continue;
        for (let r = 0; r < t.ids.length; r++) col[r] = p.from + (p.to - p.from) * ease(tweenPhase(ticks[r], period, p.repeat));
      }
    },
  ),
};
