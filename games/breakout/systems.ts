// Coral Break 전용 시스템: 패들 조작(키·마우스), 게임 규칙(반사·벽돌 체력·폭탄·아이템·콤보·서브·승패). 수치는 game.json 의 with 파라미터.
import { core, numCol } from "../../engine/sim/ecs.ts";
import { cosSin } from "../../engine/sim/math.ts";
import { num, ref, str, system, emits, arr, stageOf, tags } from "../../engine/sim/params.ts";
import type { Ctx, SystemRegistry, Vec } from "../../engine/sim/types.ts";
import { C, E, F, V, vars } from "./components.gen.ts";

const len = (x: number, y: number) => Math.sqrt(x * x + y * y);

/** 패들: 방향 키를 누르면 keySpeed 로, 마우스·손가락을 움직이면 그 x 를 따라간다 (한 틱에 pointerSpeed/tickRate 까지) */
const paddleControl = system(
  { tag: tags(), keySpeed: num(), pointerSpeed: num() },
  "tag 의 vx 를 정한다 (move 앞): left/right 를 누르면 ±keySpeed 이고 포인터 따라가기를 멈춘다. 포인터 x 가 바뀌면 다시 그 x 쪽으로 최대 pointerSpeed px/s (지나치지 않게). vars pointerX·pointerOn 을 쓴다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const k = (ctx.input.has("right") ? 1 : 0) - (ctx.input.has("left") ? 1 : 0);
    const pt = ctx.pointer;
    if (pt && pt.x !== v[V.pointerX]) (v[V.pointerX] = pt.x), (v[V.pointerOn] = 1);
    if (k) v[V.pointerOn] = 0;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        if (k) c.vx[r] = k * p.keySpeed;
        else if (pt && v[V.pointerOn]) c.vx[r] = Math.max(-p.pointerSpeed, Math.min(p.pointerSpeed, (pt.x - c.x[r]) * ctx.def.tickRate));
        else c.vx[r] = 0;
      }
    }
  },
  { pointer: true, stages: stageOf("steer") },
);

/** 방향 (vx, vy) 를 speed 크기 속도로, 너무 눕지 않게 (세로 비율이 minUp 아래면 세운다) */
function aimVel(vx: number, vy: number, speed: number, minUp: number): Vec {
  const d = len(vx, vy) || 1;
  let nx = vx / d, ny = vy / d;
  if (Math.abs(ny) < minUp) {
    ny = (ny < 0 ? -1 : 1) * minUp;
    nx = (nx < 0 ? -1 : 1) * Math.sqrt(1 - minUp * minUp);
  }
  return { x: nx * speed, y: ny * speed };
}

/** 이미 있는 공의 속도 바꾸기 */
function setBallVel(ctx: Ctx, id: number, vel: Vec) {
  const l = ctx.locate(id);
  if (l) [core(l.t).vx[l.row], core(l.t).vy[l.row]] = [vel.x, vel.y];
}

const rules = system(
  {
    bump: ref("event"), paddle: ref("event"), zap: ref("event"), catch: ref("event"),
    ball: ref("prefab"), popup: ref("prefab"), padNormal: ref("prefab"), padWide: ref("prefab"),
    capsules: arr(ref("prefab")), lifeCapsule: ref("prefab"),
    ballSpeed: num(), stageSpeedUp: num(), speedUp: num(), maxSpeed: num(), slowFactor: num(), minUp: num(),
    maxSideRatio: num(), serveSideRatio: num(), serveTicks: num(), serveOffsetY: num(),
    dropChance: num(), lifeChance: num(), wideTicks: num(), laserTicks: num(), slowTicks: num(), multiSpread: num(), maxBalls: num(), popupLift: num(),
    bombRadius: num(), comboStep: num(), comboShow: num(),
    cracked: ref("picture"), padSprite: ref("picture"), wideSprite: ref("picture"), gunSprite: ref("picture"), wideGunSprite: ref("picture"),
    wideName: str(), multiName: str(), laserName: str(), slowName: str(), lifeName: str(), comboColor: str(), powerColor: str(),
    crackEvent: emits(), breakEvent: emits(), boomEvent: emits(), clangEvent: emits(), powerEvent: emits(), serveEvent: emits(),
  },
  "bump(a=공, b=block): 겹친 쪽으로 반사(한 틱 한 번) / paddle(a=공): 맞은 자리로 각도, 속도 +speedUp, 콤보 0 / zap(a=레이저, b=block): 레이저 삭제 / " +
    "brick 에 닿으면 hp-1: 남으면 cracked 그림·crackEvent, 0 이면 삭제·점수(points×(1+콤보×comboStep))·콤보+1·breakEvent, bomb 이면 bombRadius 안 벽돌도 연쇄로 깨고 boomEvent, dropChance 로 capsules 중 하나(lifeChance 면 lifeCapsule) / " +
    "catch(b=캡슐): wide·laser·slow 는 그 틱 수만큼, multi 는 공마다 ±multiSpread 도로 둘 더(최대 maxBalls), life 는 목숨+1, powerEvent / " +
    "공이 다 없어지면 목숨-1·아이템 효과 끝, serveTicks 뒤 다시 서브(serveEvent). 깨지는 벽돌(brick)이 없으면 reefs=max(reefs, stage)·승리 (콤보마다 bestCombo=max), 목숨이 없으면 패배",
  (ctx, p) => {
    const v = vars(ctx.game);
    const tr = ctx.def.tickRate;
    const pad = ctx.rows(C.player).find(({ t, row }) => ctx.alive(t.ids[row]));
    const padPos = pad && { x: core(pad.t).x[pad.row], y: core(pad.t).y[pad.row] };
    const speedNow = () => Math.min(p.maxSpeed, p.ballSpeed + (v[V.stage] - 1) * p.stageSpeedUp + v[V.rally] * p.speedUp) * (v[V.slowT] > 0 ? p.slowFactor : 1);
    const pop = (x: number, y: number, text: string, color: string) => {
      const n = ctx.spawn(p.popup, { pos: { x, y } });
      ctx.setField(n, F.label.text, text);
      ctx.setField(n, F.label.color, color);
    };

    // 벽돌 한 번 맞히기 (폭탄은 둘레까지 연쇄)
    const hitBrick = (id: number) => {
      const l = ctx.locate(id);
      if (!l || !ctx.alive(id) || !l.t.components.includes(C.brick)) return;
      const hp = numCol(l.t, F.brick.hp), pts = numCol(l.t, F.brick.points);
      if (!hp || !pts) return;
      const c = core(l.t), at = { x: c.x[l.row], y: c.y[l.row] };
      hp[l.row] -= 1;
      if (hp[l.row] > 0) {
        c.sprite[l.row] = p.cracked;
        ctx.emit(p.crackEvent, id);
        return;
      }
      const gain = Math.round(pts[l.row] * (1 + v[V.combo] * p.comboStep));
      v[V.score] += gain;
      v[V.combo] += 1;
      v[V.bestCombo] = Math.max(v[V.bestCombo], v[V.combo]); // 업적용 최고 기록 (save.vars)
      if (v[V.combo] >= p.comboShow) pop(at.x, at.y, `x${v[V.combo]} +${gain}`, p.comboColor);
      ctx.emit(p.breakEvent, id);
      ctx.destroy(id);
      if (ctx.rng.next() < p.dropChance) {
        const cap = ctx.rng.next() < p.lifeChance ? p.lifeCapsule : p.capsules[ctx.rng.int(0, p.capsules.length - 1)];
        ctx.spawn(cap, { pos: at });
      }
      if (l.t.components.includes(C.bomb)) {
        ctx.emit(p.boomEvent, id);
        for (const o of ctx.rows(C.brick)) {
          const oid = o.t.ids[o.row], oc = core(o.t);
          if (oid !== id && ctx.alive(oid) && len(oc.x[o.row] - at.x, oc.y[o.row] - at.y) <= p.bombRadius) {
            const ohp = numCol(o.t, F.brick.hp);
            if (ohp) ohp[o.row] = 1; // 폭발은 단단한 벽돌도 한 번에
            hitBrick(oid);
          }
        }
      }
    };

    // 멀티볼로 새로 만들 공 (spawn 은 시스템이 끝나야 보이므로 직접 센다)
    const aliveBalls = ctx.rows(C.ball).filter(({ t, row }) => ctx.alive(t.ids[row])).length;
    const newBalls: { pos: Vec; vel: Vec; slowed: boolean }[] = [];
    const reflected = new Set<number>(); // 이번 틱에 반사된 공 (두 벽돌에 동시에 닿아도 한 번만)
    for (const ev of ctx.events(p.bump, p.paddle, p.zap, p.catch)) {
      if (!ctx.alive(ev.a)) continue;
      if (ev.type === p.paddle) {
        const ball = ctx.get(ev.a), padE = ctx.get(ev.b);
        if (!ball || !padE || ball.vel.y < 0) continue; // 이미 올라가는 공은 무시
        const off = Math.max(-1, Math.min(1, (ball.pos.x - padE.pos.x) / (padE.collider.w / 2)));
        v[V.rally] += 1;
        v[V.combo] = 0;
        const sp = speedNow(), vx = off * p.maxSideRatio;
        setBallVel(ctx, ev.a, aimVel(vx, -Math.sqrt(1 - vx * vx), sp, p.minUp));
      } else if (ev.type === p.bump) {
        const ball = ctx.get(ev.a), block = ctx.get(ev.b);
        if (!ball || !block || !ctx.alive(ev.b)) continue;
        if (!reflected.has(ev.a)) {
          reflected.add(ev.a);
          const dx = (ball.pos.x - block.pos.x) / (block.collider.w / 2 + ball.collider.w / 2);
          const dy = (ball.pos.y - block.pos.y) / (block.collider.h / 2 + ball.collider.w / 2);
          const l = ctx.locate(ev.a);
          // 겹친 쪽 축의 속도만 바깥으로 뒤집는다
          if (l && Math.abs(dx) > Math.abs(dy)) core(l.t).vx[l.row] = Math.sign(dx) * Math.abs(ball.vel.x);
          else if (l) core(l.t).vy[l.row] = (dy < 0 ? -1 : 1) * Math.abs(ball.vel.y);
        }
        if (block.components.brick) hitBrick(ev.b);
        else ctx.emit(p.clangEvent, ev.b);
      } else if (ev.type === p.zap) {
        ctx.destroy(ev.a);
        if (ctx.alive(ev.b)) hitBrick(ev.b);
      } else if (ev.type === p.catch) {
        const cap = ctx.get(ev.b);
        if (!cap || !ctx.alive(ev.b)) continue;
        ctx.destroy(ev.b);
        const has = (tag: string) => cap.components[tag] !== undefined;
        let name = p.lifeName;
        if (has(C.wide)) (v[V.wideT] = p.wideTicks), (name = p.wideName);
        if (has(C.multi)) {
          name = p.multiName;
          for (const { t, row } of ctx.rows(C.ball)) {
            const c = core(t), id = t.ids[row];
            if (!ctx.alive(id)) continue;
            for (const turn of [-p.multiSpread, p.multiSpread]) {
              if (aliveBalls + newBalls.length >= p.maxBalls) break;
              const [cs, sn] = cosSin(turn);
              const vel = aimVel(c.vx[row] * cs - c.vy[row] * sn, c.vx[row] * sn + c.vy[row] * cs, len(c.vx[row], c.vy[row]), p.minUp);
              newBalls.push({ pos: { x: c.x[row], y: c.y[row] }, vel, slowed: v[V.slowT] > 0 });
            }
          }
        }
        if (has(C.laser)) (v[V.laserT] = p.laserTicks), (name = p.laserName);
        if (has(C.slow)) {
          name = p.slowName;
          const was = v[V.slowT] > 0;
          v[V.slowT] = p.slowTicks;
          if (!was) for (const { t, row } of ctx.rows(C.ball)) (core(t).vx[row] *= p.slowFactor), (core(t).vy[row] *= p.slowFactor);
        }
        if (has(C.life)) v[V.lives] += 1;
        if (padPos) pop(padPos.x, padPos.y - p.popupLift, name, p.powerColor);
        ctx.emit(p.powerEvent, ev.b);
      }
    }

    // 아이템 시간
    for (const k of [V.wideT, V.laserT]) if (v[k] > 0) v[k] -= 1;
    if (v[V.slowT] > 0 && --v[V.slowT] === 0)
      for (const { t, row } of ctx.rows(C.ball)) (core(t).vx[row] /= p.slowFactor), (core(t).vy[row] /= p.slowFactor);
    // 새 공은 만든 뒤의 느린 공 상태에 맞춘다 (같은 틱에 느린 공을 받거나 끝나도 다른 공과 같게)
    for (const b of newBalls) {
      const now = v[V.slowT] > 0, k = now === b.slowed ? 1 : now ? p.slowFactor : 1 / p.slowFactor;
      ctx.spawn(p.ball, { pos: b.pos, vel: { x: b.vel.x * k, y: b.vel.y * k } });
    }

    v[V.wideMax] = p.wideTicks;
    v[V.laserMax] = p.laserTicks;
    v[V.slowMax] = p.slowTicks;

    // 공을 다 놓치면 목숨 하나, 아이템 효과도 끝
    const balls = ctx.rows(C.ball).filter(({ t, row }) => ctx.alive(t.ids[row])).length + newBalls.length;
    if (balls === 0 && v[V.armed]) {
      v[V.armed] = 0;
      v[V.lives] -= 1;
      v[V.serveIn] = 0;
      v[V.rally] = v[V.combo] = v[V.wideT] = v[V.laserT] = v[V.slowT] = 0;
    }
    v[V.best] = Math.max(v[V.best], v[V.score]);
    if (v[V.lives] <= 0) return void (ctx.game.status = "lost");
    if (ctx.rows(C.brick).every(({ t, row }) => !ctx.alive(t.ids[row]))) {
      v[V.reefs] = Math.max(v[V.reefs], v[V.stage]); // 깬 산호초 (업적, save.vars)
      return void (ctx.game.status = "won");
    }

    // 패들 모양: 넓은 패들은 다른 프리팹 (그림·충돌 상자가 함께 바뀐다), 레이저면 포신 그림·gun.on
    if (pad) {
      // 바꿔 만든 패들은 다음 틱부터 보이므로 그림·gun.on 은 다음 틱에 맞춘다
      const id = pad.t.ids[pad.row], wide = v[V.wideT] > 0, gun = v[V.laserT] > 0;
      if (pad.t.components.includes(C.wide) !== wide && padPos) {
        ctx.destroy(id);
        ctx.spawn(wide ? p.padWide : p.padNormal, { pos: padPos });
      } else {
        ctx.setField(id, F.gun.on, gun ? 1 : 0);
        core(pad.t).sprite[pad.row] = wide ? (gun ? p.wideGunSprite : p.wideSprite) : gun ? p.gunSprite : p.padSprite;
      }
    }

    // 서브: 공이 없으면 serveTicks 뒤 패들 위에서
    if (balls > 0 || !padPos) return;
    if (v[V.serveIn] < p.serveTicks) return void (v[V.serveIn] += 1);
    const side = p.serveSideRatio * (ctx.rng.next() < 0.5 ? -1 : 1);
    const n = ctx.spawn(p.ball, { pos: { x: padPos.x, y: padPos.y - p.serveOffsetY }, vel: aimVel(side, -Math.sqrt(1 - side * side), speedNow(), p.minUp) });
    v[V.armed] = 1;
    ctx.emit(p.serveEvent, n);
  },
);

export const systems: SystemRegistry = { paddleControl, rules };
