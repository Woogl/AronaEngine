// Platformer 전용 시스템: 게임 규칙(코인·밟기·죽음·재시작·골·제한 시간). 이동·충돌·적 같은 메커니즘은 빌트인. 수치·프리팹 이름은 game.json 의 with 파라미터.
import { core, numCol } from "../../engine/sim/ecs.ts";
import { emits, num, ref, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import * as inputMove from "../../modules/input-move/index.ts";
import * as jump from "../../modules/jump/index.ts";
import * as patrol from "../../modules/patrol/index.ts";
import * as stomp from "../../modules/stomp/index.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { C, E, F, V } from "./components.gen.ts";

/** 움직이는 발판: shuttle 속도로 가다가 turnTicks 틱마다 되돌아온다 (위치는 뒤의 move 가 옮긴다) */
const shuttle = system({}, "shuttle 컴포넌트(vx·vy·turnTicks·ticks)의 속도를 vel 로 두고, ticks 가 turnTicks(0 이면 안 함)에 닿으면 0 으로 돌리고 방향을 뒤집는다. move 앞에 둔다", (ctx) => {
  for (const t of ctx.tables(C.shuttle)) {
    const c = core(t);
    const vx = numCol(t, F.shuttle.vx), vy = numCol(t, F.shuttle.vy), turn = numCol(t, F.shuttle.turnTicks), ticks = numCol(t, F.shuttle.ticks);
    if (!vx || !vy || !turn || !ticks) continue;
    for (let r = 0; r < t.ids.length; r++) {
      if (turn[r] > 0 && ++ticks[r] >= turn[r]) (ticks[r] = 0), (vx[r] = -vx[r]), (vy[r] = -vy[r]); // turnTicks 0 이면 돌아오지 않는다
      c.vx[r] = vx[r];
      c.vy[r] = vy[r];
    }
  }
});

/** 코인·밟기·죽음 (overlap·stomp·jump 가 낸 이벤트) */
const rules = system(
  { corpse: ref("prefab"), ghost: ref("prefab"), coinValue: num(), deathLives: num() },
  "pickup: 코인 삭제·coins+coinValue / stomp: 적 자리에 corpse·적 삭제 / hurt·spiked·fell: 플레이어 자리에 ghost·플레이어 삭제·lives-deathLives (한 틱에 여러 번 죽어도 한 번)",
  (ctx, p) => {
    const v = ctx.game.vars;
    for (const { b } of ctx.events(E.pickup)) {
      if (b !== undefined) ctx.destroy(b);
      v[V.coins] += p.coinValue;
    }
    // 지우기 전에 그 자리에 만든다 (지운 엔티티는 바로 get 에서 사라진다). 이미 지운 엔티티의 두 번째 이벤트는 무시
    for (const { b } of ctx.events(E.stomp)) {
      if (b === undefined || !ctx.alive(b)) continue;
      ctx.spawn(p.corpse, { at: b });
      ctx.destroy(b);
    }
    for (const death of [E.hurt, E.spiked, E.fell])
      for (const { a } of ctx.events(death)) {
        if (a === undefined || !ctx.alive(a)) continue;
        ctx.spawn(p.ghost, { at: a });
        ctx.destroy(a);
        v[V.lives] -= p.deathLives;
      }
  },
);

/** 체크포인트: 깃발에 닿으면(overlap enterEvent, 서 있는 동안 한 번) 처음일 때만 켜고 자리를 기억한다. 다시 시작한 씬의 첫 틱에 플레이어를 그 자리에 세운다 */
const checkpoint = system(
  { reach: ref("event"), flag: ref("component"), lit: ref("picture"), player: ref("component"), event: emits() },
  "reach 이벤트(b=깃발)마다 그 깃발이 아직 lit 그림이 아니면 lit 으로 바꾸고 checkX·checkY 에 깃발 가운데·바닥을 적고 event / 씬 첫 틱에 checkX>0 이면 그 x 의 flag 깃발을 lit 으로 바꾸고 player 를 그 자리에 세운다 (발이 바닥에, 화면은 엔진이 씬 첫 틱 끝에 바로 맞춘다). checkX 는 goal 때 stage 가, 새 판은 title 씬 vars 가 0 으로 되돌린다. overlap 뒤에 둔다",
  (ctx, p) => {
    const v = ctx.game.vars;
    for (const { b } of ctx.events(p.reach)) {
      const at = b === undefined ? undefined : ctx.locate(b);
      if (!at) continue;
      const c = core(at.t);
      if (c.sprite[at.row] === p.lit) continue; // 이미 켠 깃발 (다시 지나가거나 그 자리에서 다시 시작)
      c.sprite[at.row] = p.lit;
      v[V.checkX] = c.x[at.row];
      v[V.checkY] = c.y[at.row] + c.h[at.row] / 2;
      ctx.emit(p.event, b);
    }
    if (ctx.game.sceneTick !== 0 || !(v[V.checkX] > 0)) return;
    for (const t of ctx.tables(p.flag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) if (c.x[r] === v[V.checkX]) c.sprite[r] = p.lit;
    }
    for (const t of ctx.tables(p.player)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) (c.x[r] = v[V.checkX]), (c.y[r] = v[V.checkY] - c.h[r] / 2);
    }
  },
);

/** 스테이지 진행: 목숨이 없으면(유령 연출이 끝난 뒤) 패배, 유령 연출이 끝나면(respawn) 다시 시작, 골이면 최고 기록·승리, 시간이 흐르고 다 되면 패배 */
const stage = system(
  { ghost: ref("component"), timeEveryTicks: num(), timeStep: num() },
  "lives<=0 이고 ghost 가 없으면 패배 / respawn: 지금 씬 다시 시작 / goal: best=max(best,coins)·checkX·checkY=0·승리 / timeEveryTicks 틱마다 time-timeStep, time<=0 이면 패배. 목숨 패배면 그 틱의 나머지는 하지 않고, 다시 시작·승리한 틱에는 시간 패배를 보지 않는다",
  (ctx, p) => {
    const v = ctx.game.vars;
    const has = (type: string) => ctx.events(type).length > 0;
    const ghostAlive = ctx.tables(p.ghost).some((t) => t.ids.some((id) => ctx.alive(id)));
    if (v[V.lives] <= 0 && !ghostAlive) return void (ctx.game.status = "lost");
    const restart = has(E.respawn);
    if (restart) ctx.goto(ctx.game.scene);
    if (has(E.goal)) {
      v[V.best] = Math.max(v[V.best], v[V.coins]);
      v[V.checkX] = v[V.checkY] = 0; // 다음 스테이지는 처음부터
      ctx.game.status = "won";
    }
    if (ctx.game.sceneTick % p.timeEveryTicks === p.timeEveryTicks - 1) v[V.time] -= p.timeStep;
    if (!restart && ctx.game.status === "playing" && v[V.time] <= 0) ctx.game.status = "lost";
  },
);

/** 일시정지 메뉴: 고른 버튼(focus 의 이벤트)에 붙은 컴포넌트로 할 일을 정한다 */
const pauseMenu = system(
  { select: ref("event"), resume: ref("component"), quit: ref("component"), scene: ref("scene") },
  "select 이벤트(a=고른 버튼)마다: 버튼에 resume 컴포넌트가 있으면 이 화면을 내려 이어 가고(ctx.pop), quit 컴포넌트가 있으면 scene 으로 간다. focus 뒤에 둔다",
  (ctx, p) => {
    for (const { a } of ctx.events(p.select)) {
      const button = a === undefined ? undefined : ctx.get(a);
      if (!button) continue;
      if (p.resume in button.components) ctx.pop();
      else if (p.quit in button.components) ctx.goto(p.scene);
    }
  },
);

export const systems: SystemRegistry = { ...builtinSystems, ...inputMove.systems, ...jump.systems, ...patrol.systems, ...stomp.systems, shuttle, rules, checkpoint, stage, pauseMenu };
