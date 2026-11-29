// 기능 모듈 shoot: 엔티티가 발사체를 버튼이나 일정 주기로 단일·부채꼴·고리·나선 모양으로 쏜다.
import { core, fieldCol, numCol } from "../../engine/sim/ecs.ts";
import { angleOf, cosSin } from "../../engine/sim/math.ts";
import { arr, bool, emits, num, oneOf, opt, pair, ref, str, system, tags } from "../../engine/sim/params.ts";
import { raycast } from "../../engine/sim/tilemap.ts";
import type { ComponentDecl, Ctx, SystemRegistry } from "../../engine/sim/types.ts";

/** 이 모듈 전용 컴포넌트: 버튼 사격의 마지막 발사 틱 (조립이 이 시스템을 쓰는 게임에 넣는다) */
const SHOOTER: ComponentDecl = {
  fields: { last: -1000000, due: -1, angle: 0 },
  doc: "shoot 내부 상태: 버튼 사격으로 마지막에 쏜 틱(last), 자동 사격이 준비 동작 뒤 쏠 틱(due, 없으면 -1), 버튼 사격이 마지막에 쏜 방향(angle, 도, sweep 이 이어 돈다) (자동으로 붙음)",
};

/** 기본 방향 단위 벡터 */
const AIMS = { down: [0, 1], up: [0, -1], left: [-1, 0], right: [1, 0] } as const;

/** 컴포넌트를 가진 첫 엔티티(번호 순)의 위치 */
/** 각을 -180 초과 180 이하로 접는다 */
function wrapAngle(deg: number): number {
  const d = (((deg % 360) + 360) % 360);
  return d > 180 ? d - 360 : d;
}

function firstPos(ctx: Ctx, component: string): { x: number; y: number } | undefined {
  const first = ctx.rows(component)[0];
  if (!first) return undefined;
  const c = core(first.t);
  return { x: c.x[first.row], y: c.y[first.row] };
}

const shoot = system(
  {
    tag: tags(),
    shot: ref("prefab"),
    speed: num(),
    everyTicks: opt(num()),
    everyBeats: opt(num()),
    action: opt(ref("action")),
    trigger: opt(oneOf(["hold", "press"]), "hold"),
    aim: opt(oneOf(["down", "up", "left", "right", "facing"]), "down"),
    aimAt: opt(ref("component")),
    lift: opt(num(), 0),
    lob: opt(num()),
    upAction: opt(ref("action")),
    diagonalUp: opt(bool(), false),
    upSkipIf: opt(ref("numberField")),
    downAction: opt(ref("action")),
    diagonalDown: opt(bool(), false),
    downSkipIf: opt(ref("numberField")),
    count: opt(num(), 1),
    spread: opt(num(), 0),
    turn: opt(num(), 0),
    jitter: opt(num(), 0),
    gap: opt(num(), 0),
    muzzle: opt(num(), 0),
    pivot: opt(pair(num()), [0, 0]),
    reach: opt(num()),
    lineOfSight: opt(bool()),
    onlyIf: opt(ref("numberField")),
    skipIf: opt(ref("numberField")),
    states: opt(arr(str())),
    fireEvent: opt(emits()),
    windupTicks: opt(num()),
    windupEvent: opt(emits()),
    sweep: opt(num()),
  },
  "tag 엔티티가 shot 을 speed 로 쏜다. 언제: action 을 누르는 동안(trigger press 면 새로 누른 틱만) 엔티티마다 everyTicks 간격, 없으면 everyTicks 틱마다 자동(sceneTick 기준) 또는 everyBeats 박마다 (ctx.music). 방향: aimAt 컴포넌트의 첫 엔티티 쪽(가까운 것 아님), 아니면 aim. upAction 을 누르면 위 (diagonalUp 이면 left·right 도 누를 때 바라보는 쪽 위 45°, 그 액션이 없으면 대각선 없음, upSkipIf 필드 > 0 이면 못 겨눔). downAction·diagonalDown·downSkipIf 는 같은 방식으로 아래 (위가 먼저, 예: 공중에서 아래로 쏘기는 downSkipIf 에 땅에서 숙인 필드). lift 도 위로. lob(탄 중력 px/s²)이면 aimAt 거리에 떨어지게 lift 도로 던짐 (speed 까지). 모양: count 발을 spread 도 부채꼴(360 이면 고리), turn 도씩 나선, ±jitter 도, gap 이면 나란히. muzzle px 앞에서 (pivot [x,y] 만큼 옮긴 총 자리, x 는 facing 따라). 거르기: reach(aimAt 거리), lineOfSight(solid 가 안 가릴 때), onlyIf/skipIf 필드 > 0, states(fsm.state 중 하나, 이름 검증 없음). 쏘면 fireEvent. windupTicks(everyTicks 자동 사격만): 쏠 차례에 거르기를 지나면 바로 쏘지 않고 windupEvent(a=쏘는 엔티티)를 내고 windupTicks 틱 뒤에 쏜다 (공격 예고. 그때 거르기를 다시 보아 조건이 사라졌으면 안 쏜다, 조준은 쏘는 순간. 기다리는 발사는 엔티티마다 하나라 같은 tag 의 windupTicks 줄들은 states 등으로 동시에 켜지지 않게 나눈다). sweep(버튼 사격만): 누르고 있는 동안 조준 방향이 바뀌면 한 발마다 sweep 도까지만 돌아가 탄이 부채꼴로 쓸려 나간다 (끊었다 다시 쏘거나 135° 넘게 돌면 바로 그 방향)",
  (ctx, p) => {
    const tick = ctx.game.sceneTick;
    const every = p.everyTicks ?? 0;
    const windup = p.windupTicks ?? 0; // 자동 사격의 준비 동작: 쏠 차례(scheduled)에 예고하고 due 틱에 쏜다
    if (p.everyBeats !== undefined && !ctx.music?.onBeat(p.everyBeats)) return;
    const scheduled = p.everyBeats !== undefined || !!p.action || tick % every === 0;
    if (!scheduled && !windup) return;
    const volley = p.everyBeats !== undefined ? Math.floor((ctx.music?.beat ?? 0) / p.everyBeats) : Math.floor((tick - windup) / every);
    const target = p.aimAt ? firstPos(ctx, p.aimAt) : undefined;
    if (p.aimAt && p.reach !== undefined && !target) return;
    const ring = p.spread >= 360;
    const step = ring ? 360 / p.count : p.count > 1 ? p.spread / (p.count - 1) : 0;
    for (const { t, row } of ctx.rows(p.tag)) {
      const pawn = numCol(t, "pawn.player");
      const who = pawn ? ctx.player(pawn[row]) : ctx;
      if (p.action && !(p.trigger === "press" ? who.pressed : who.input).has(p.action)) continue;
      const up = p.upAction !== undefined && who.input.has(p.upAction);
      if (p.onlyIf !== undefined && !((numCol(t, p.onlyIf)?.[row] ?? 0) > 0)) continue;
      if (p.skipIf !== undefined && (numCol(t, p.skipIf)?.[row] ?? 0) > 0) continue;
      if (p.states && !p.states.includes(String(fieldCol(t, "fsm.state")?.[row]))) continue;
      const due = numCol(t, "shooter.due");
      const dueNow = windup > 0 && due !== undefined && due[row] === tick;
      if (!scheduled && !dueNow) continue;
      const last = numCol(t, "shooter.last");
      if (p.action && last && tick - last[row] < every) continue;
      const c = core(t);
      // 총 자리: 몸 가운데에서 pivot 만큼 (x 는 바라보는 쪽). 조준·시야도 여기서 잰다
      const x = c.x[row] + p.pivot[0] * (c.facing[row] || 1), y = c.y[row] + p.pivot[1];
      // 기준 방향 (ux, uy): 조준이면 대상 쪽 단위 벡터 (sqrt 는 IEEE 로 어디서나 같다), 아니면 aim
      const dx = target ? target.x - x : 0, dy = target ? target.y - y : 0;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      if (target && p.reach !== undefined && len > p.reach) continue;
      if (target && p.lineOfSight && raycast(ctx.def, { x, y }, target)) continue;
      if (windup > 0 && !dueNow) {
        // 쏠 차례: 예고(windupEvent)만 하고 windupTicks 뒤에 쏜다
        if (due) due[row] = tick + windup;
        else ctx.addComponent(t.ids[row], "shooter", { due: tick + windup });
        if (p.windupEvent) ctx.emit(p.windupEvent, t.ids[row]);
        continue;
      }
      if (dueNow && due) due[row] = -1;
      let ux: number, uy: number;
      let speed = p.speed;
      const sideways = who.input.has("left") || who.input.has("right");
      const upHere = up && !(p.upSkipIf !== undefined && (numCol(t, p.upSkipIf)?.[row] ?? 0) > 0); // 숙인 동안 등은 위로 못 겨눈다
      const downHere = p.downAction !== undefined && who.input.has(p.downAction) && !(p.downSkipIf !== undefined && (numCol(t, p.downSkipIf)?.[row] ?? 0) > 0);
      if (upHere && p.diagonalUp && sideways) [ux, uy] = [(c.facing[row] || 1) * Math.SQRT1_2, -Math.SQRT1_2];
      else if (upHere) [ux, uy] = AIMS.up;
      else if (downHere && p.diagonalDown && sideways) [ux, uy] = [(c.facing[row] || 1) * Math.SQRT1_2, Math.SQRT1_2];
      else if (downHere) [ux, uy] = AIMS.down;
      else if (target && p.lob !== undefined && p.lift > 0) {
        // 포물선 투척: 대상 쪽 수평 방향을 lift 도 들어 올리고, 중력 lob 으로 대상 거리에 떨어지는 속도 (평지 가정, 최대 speed)
        ux = Math.sign(dx) || 1;
        uy = 0;
        const sin2 = cosSin(2 * p.lift)[1];
        speed = Math.min(p.speed, Math.sqrt((p.lob * Math.max(0, Math.abs(dx) - p.muzzle)) / (sin2 || 1))); // muzzle 앞에서 나오니 그만큼 덜 던진다
      } else if (target) {
        ux = dx / len;
        uy = dy / len;
      } else if (p.aim === "facing") [ux, uy] = [c.facing[row] || 1, 0];
      else [ux, uy] = AIMS[p.aim];
      // 쓸어 쏘기: 이어 쏘는 중(지난 발이 everyTicks 두 번 안)이면 지난 방향에서 sweep 도까지만 돈다.
      // 방향(shooter.angle)은 같은 tag 의 모든 버튼 사격 줄이 쏠 때마다 적어, 다른 줄로 쏜 뒤 이어 쏘면 그 방향에서 돈다
      const angle = numCol(t, "shooter.angle");
      const want = p.action ? angleOf(ux, uy) : 0;
      let aimed = want;
      if (p.sweep !== undefined) {
        const prev = angle?.[row] ?? want;
        const diff = wrapAngle(want - prev); // 가까운 쪽으로
        const steady = last !== undefined && tick - last[row] <= every * 2 && Math.abs(diff) <= 135;
        if (steady && Math.abs(diff) > p.sweep) {
          aimed = wrapAngle(prev + (diff > 0 ? p.sweep : -p.sweep));
          [ux, uy] = cosSin(aimed); // 돌 때만 다시 만든다 (아니면 원래 방향 그대로)
        }
      }
      // lift: 기준 방향을 위로 lift 도 들어 올린다 (오른쪽을 보면 반시계, 왼쪽을 보면 시계 방향: 포물선 투척)
      const lifted = p.lift ? (ux >= 0 ? -p.lift : p.lift) : 0;
      const offset = lifted + volley * p.turn + (p.jitter ? ctx.rng.range(-p.jitter, p.jitter) : 0) + (ring ? 0 : -p.spread / 2);
      for (let i = 0; i < p.count; i++) {
        const [cs, sn] = cosSin(offset + i * step); // 기준 방향을 이만큼 돌린다
        const side = p.gap ? (i - (p.count - 1) / 2) * p.gap : 0; // 나란히: 기준 방향의 옆으로
        ctx.spawn(p.shot, {
          pos: { x: x + ux * p.muzzle - uy * side, y: y + uy * p.muzzle + ux * side },
          vel: { x: (ux * cs - uy * sn) * speed, y: (ux * sn + uy * cs) * speed },
        });
      }
      if (p.action) {
        if (last && angle) {
          last[row] = tick;
          angle[row] = aimed;
        } else ctx.addComponent(t.ids[row], "shooter", { last: tick, angle: aimed });
      }
      if (p.fireEvent) ctx.emit(p.fireEvent, t.ids[row]);
    }
  },
  {
    components: { shooter: SHOOTER },
    check: (p, def) => {
      if (p.windupTicks !== undefined && (p.action !== undefined || p.everyTicks === undefined || !(Number(p.windupTicks) > 0) || Number(p.windupTicks) >= Number(p.everyTicks)))
        return "windupTicks 는 everyTicks 자동 사격에만, 0 보다 크고 everyTicks 보다 작게";
      if (p.windupEvent !== undefined && p.windupTicks === undefined) return "windupEvent 는 windupTicks 와 함께 쓴다";
      if (p.sweep !== undefined && (p.action === undefined || !(Number(p.sweep) > 0))) return "sweep 은 버튼 사격(action)에만, 0 보다 큰 도";
      if (p.action !== undefined) return p.everyTicks === undefined || p.everyBeats !== undefined ? "action(버튼 사격)에는 everyTicks 만 쓴다 (everyBeats 는 자동 사격용)" : undefined;
      if ((p.everyTicks === undefined) === (p.everyBeats === undefined)) return "everyTicks 와 everyBeats 중 하나만 적는다";
      if (p.everyBeats === undefined) return undefined;
      if (!(Number(p.everyBeats) > 0)) return "everyBeats 는 양수 박 수";
      return Object.values(def.music ?? {}).some((m) => m.bpm) ? undefined : "everyBeats 는 bpm 이 있는 곡(music)이 있어야 쏜다";
    },
  },
);

export const systems: SystemRegistry = { shoot };
