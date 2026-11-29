// Platformer 전용 시스템: 게임 규칙(코인·밟기·죽음·재시작·골·제한 시간), 메뉴(시작·스테이지 선택·다시 도전)와 진행 저장, 6스테이지의 저절로 달리기(dash), 보스 슬라임 왕(king). 이동·충돌·적 같은 메커니즘은 빌트인. 수치·프리팹 이름은 game.json 의 with 파라미터.
import { core, fieldCol, numCol } from "../../engine/sim/ecs.ts";
import { arr, emits, num, opt, ref, str, system } from "../../engine/sim/params.ts";
import { DEFAULT_COLLIDER, resolvePrefab } from "../../engine/sim/prefabs.ts";
import { solidAt } from "../../engine/sim/tilemap.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { C, E, F, V, vars } from "./components.gen.ts";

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

/** 6스테이지(사막 질주) 저절로 달리기: 버튼은 점프 하나뿐이다. 달린 거리(칸)를 dist 에 적고, 땅에서는 가까이 공중에서는 넓게 보이도록 camZoom 을 정한다 */
const dash = system(
  { tag: ref("component"), speed: num(), groundZoom: num(), airZoom: num() },
  "tag 엔티티의 가로 속도를 speed 로 두고, dist = 지나온 타일 칸 수, camZoom = 땅에 있으면 groundZoom·공중이면 airZoom (카메라가 부드럽게 따라간다). jump·gravity 앞에 둔다",
  (ctx, p) => {
    const ts = ctx.def.tilemap?.tileSize ?? 1;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        c.vx[r] = p.speed;
        vars(ctx.game)[V.dist] = Math.floor(c.x[r] / ts);
        vars(ctx.game)[V.camZoom] = c.onGround[r] ? p.groundZoom : p.airZoom;
      }
    }
  },
);

/** 코인·밟기·스프링·죽음 (overlap·stomp·jump 가 낸 이벤트) */
const rules = system(
  { ghost: ref("prefab"), coinValue: num(), deathLives: num(), spring: opt(ref("event")), springPicture: opt(ref("picture")) },
  "pickup: 코인 삭제·coins+coinValue / stomp: 적 자리에 그 적의 enemy.corpse 프리팹(빈 글이면 없음)·적 삭제 / spring(b=스프링): 스프링 그림을 springPicture 로 처음부터 / hurt·spiked·fell: 플레이어 자리에 ghost·플레이어 삭제·lives-deathLives (한 틱에 여러 번 죽어도 한 번)",
  (ctx, p) => {
    const v = vars(ctx.game);
    for (const { b } of ctx.events(E.pickup)) {
      ctx.destroy(b);
      v[V.coins] += p.coinValue;
    }
    // 지우기 전에 그 자리에 만든다 (지운 엔티티는 바로 get 에서 사라진다). 이미 지운 엔티티의 두 번째 이벤트는 무시
    for (const { b } of ctx.events(E.stomp)) {
      const at = ctx.locate(b);
      if (!at) continue;
      const corpse = String(fieldCol(at.t, F.enemy.corpse)?.[at.row] ?? "");
      if (corpse !== "") ctx.spawn(corpse, { at: b });
      ctx.destroy(b);
    }
    for (const { b } of p.spring ? ctx.events(p.spring) : []) {
      const at = ctx.locate(b);
      if (!at || !p.springPicture) continue;
      const c = core(at.t);
      c.sprite[at.row] = p.springPicture;
      c.animStart[at.row] = ctx.game.sceneTick;
    }
    for (const death of [E.hurt, E.spiked, E.fell])
      for (const { a } of ctx.events(death)) {
        if (!ctx.alive(a)) continue;
        ctx.spawn(p.ghost, { at: a });
        ctx.destroy(a);
        v[V.lives] -= p.deathLives;
      }
  },
);

/** 그림 버튼: 포커스가 있으면 skin.on, 없으면 skin.normal 그림 (Kenney UI 버튼의 노랑·파랑) */
const buttonSkin = system({}, "button·skin 엔티티의 sprite 를 button.focused 면 skin.on, 아니면 skin.normal 로 둔다. focus 뒤에 둔다", (ctx) => {
  for (const t of ctx.tables(C.skin, C.button)) {
    const c = core(t);
    const focused = fieldCol(t, F.button.focused), normal = fieldCol(t, F.skin.normal), on = fieldCol(t, F.skin.on);
    if (!focused || !normal || !on) continue;
    for (let r = 0; r < t.ids.length; r++) c.sprite[r] = String(focused[r] === true ? on[r] : normal[r]);
  }
});

/** 체크포인트: 깃발에 닿으면(overlap enterEvent, 서 있는 동안 한 번) 처음일 때만 켜고 자리를 기억한다. 다시 시작한 씬의 첫 틱에 플레이어를 그 자리에 세운다 */
const checkpoint = system(
  { reach: ref("event"), flag: ref("component"), lit: ref("picture"), player: ref("component"), event: emits() },
  "reach 이벤트(b=깃발)마다 그 깃발이 아직 lit 그림이 아니면 lit 으로 바꾸고 checkX·checkY 에 깃발 가운데·바닥을 적고 event / 씬 첫 틱에 checkX>0 이면 그 x 의 flag 깃발을 lit 으로 바꾸고 player 를 그 자리에 세운다 (발이 바닥에, 화면은 엔진이 씬 첫 틱 끝에 바로 맞춘다). checkX 는 goal 때 stage 가, 새 판은 title 씬 vars 가 0 으로 되돌린다. overlap 뒤에 둔다",
  (ctx, p) => {
    const v = vars(ctx.game);
    for (const { b } of ctx.events(p.reach)) {
      const at = ctx.locate(b);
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
  "lives<=0 이고 ghost 가 없으면 패배 / respawn: 지금 씬 다시 시작 / goal: best=max(best,coins)·progress=max(progress,stage)·checkX·checkY=0·승리 / timeEveryTicks 틱마다 time-timeStep, time<=0 이면 패배. 목숨 패배면 그 틱의 나머지는 하지 않고, 다시 시작·승리한 틱에는 시간 패배를 보지 않는다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const has = (type: string) => ctx.events(type).length > 0;
    const ghostAlive = ctx.tables(p.ghost).some((t) => t.ids.some((id) => ctx.alive(id)));
    if (v[V.lives] <= 0 && !ghostAlive) return void (ctx.game.status = "lost");
    const restart = has(E.respawn);
    if (restart) ctx.goto(ctx.game.scene);
    if (has(E.goal)) {
      v[V.best] = Math.max(v[V.best], v[V.coins]);
      v[V.progress] = Math.max(v[V.progress], v[V.stage]); // 깬 스테이지까지 저장된다 (save.vars)
      v[V.checkX] = v[V.checkY] = 0; // 다음 스테이지는 처음부터
      ctx.game.status = "won";
    }
    if (ctx.game.sceneTick % p.timeEveryTicks === p.timeEveryTicks - 1) v[V.time] -= p.timeStep;
    if (!restart && ctx.game.status === "playing" && v[V.time] <= 0) ctx.game.status = "lost";
  },
);

/** 메뉴 버튼이 낸 이벤트로 스테이지에 들어간다 (타이틀·스테이지 선택·게임 오버 화면이 함께 쓴다) */
const menu = system(
  { start: opt(ref("event")), pick: opt(ref("event")), retry: opt(ref("event")), lockedEvent: opt(emits()), stages: arr(ref("scene")), select: ref("scene"), lives: num() },
  "그 화면에 있는 버튼의 이벤트만 적는다. start: 아직 깨지 않은 첫 스테이지 stages[progress] 로 (다 깼으면 select 씬으로) / pick(a=버튼): 그 버튼의 stage_button.stage 가 열려 있으면(progress+1 이하) 그 스테이지로, 아니면 lockedEvent / retry: 지금 stage 의 스테이지로. 스테이지에 들어갈 때 lives=lives·coins=0·checkX·checkY=0. focus 뒤에 둔다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const enter = (stageNo: number) => {
      v[V.lives] = p.lives;
      v[V.coins] = v[V.checkX] = v[V.checkY] = 0;
      ctx.goto(p.stages[stageNo - 1]);
    };
    const open = Math.min(Math.max(Math.floor(v[V.progress]), 0) + 1, p.stages.length); // 열린 마지막 스테이지 (저장값이 이상해도 범위 안)
    if (p.start && ctx.events(p.start).length) v[V.progress] < p.stages.length ? enter(open) : ctx.goto(p.select);
    for (const { a } of p.pick ? ctx.events(p.pick) : []) {
      const at = ctx.locate(a);
      const stageNo = at ? (numCol(at.t, F.stage_button.stage)?.[at.row] ?? 0) : 0;
      if (stageNo >= 1 && stageNo <= open) enter(stageNo);
      else if (p.lockedEvent) ctx.emit(p.lockedEvent, a);
    }
    if (p.retry && ctx.events(p.retry).length) enter(Math.min(Math.max(v[V.stage], 1), p.stages.length));
  },
);

/** 스테이지 선택 화면의 버튼: 월드마다 스테이지 수만큼 한 줄로 만들고, 아직 못 여는 스테이지는 흐리게 */
const stageButtons = system(
  { button: ref("prefab"), worlds: arr(num()), x: num(), y: num(), gap: num(), lockedAlpha: num() },
  "씬 첫 틱에 button 프리팹을 (x, y) 부터 오른쪽으로 gap 간격으로 만든다: worlds = 월드마다 스테이지 수, 글은 \"월드-순서\", stage_button.stage 는 1부터 이어지는 번호. progress+1 보다 뒤 스테이지는 look.alpha 를 lockedAlpha 로, 열린 마지막 스테이지에 처음 포커스. focus 앞에 둔다",
  (ctx, p) => {
    if (ctx.game.sceneTick !== 0) return;
    const open = Math.min(Math.max(Math.floor(vars(ctx.game)[V.progress]), 0) + 1, p.worlds.reduce((a, b) => a + b, 0));
    let stageNo = 0;
    p.worlds.forEach((count, w) => {
      for (let i = 1; i <= count; i++) {
        stageNo++;
        const id = ctx.spawn(p.button, { pos: { x: p.x + (stageNo - 1) * p.gap, y: p.y } });
        ctx.setField(id, F.stage_button.stage, stageNo);
        ctx.setField(id, F.label.text, `${w + 1}-${i}`);
        ctx.setField(id, F.button.focused, stageNo === open);
        if (stageNo > open) ctx.setField(id, F.look.alpha, p.lockedAlpha);
      }
    });
  },
);

/** 보스 슬라임 왕: 걸어 다니다 뛰어올라 내려찍고(충격파), 머리를 밟히면 잠깐 기절한다. 단계(fsm.state)는 phases 모듈이 남은 체력으로 정한다 */
const king = system(
  {
    tag: ref("component"),
    target: ref("component"),
    stomp: ref("event"),
    touch: ref("event"),
    hurtEvent: emits(),
    hitEvent: emits(),
    landEvent: emits(),
    downEvent: emits(),
    states: arr(str()),
    speed: arr(num()),
    hopEveryTicks: arr(num()),
    hop: num(),
    chargeTicks: num(),
    stunTicks: num(),
    wave: ref("prefab"),
    waves: ref("component"),
    waveSpeed: num(),
    wallAhead: num(),
    corpse: ref("prefab"),
    flag: ref("prefab"),
    walk: ref("picture"),
    charge: ref("picture"),
    dazed: ref("picture"),
    leap: ref("picture"),
  },
  "tag 보스(king: hp·stun·wait·air): stomp(b=보스)마다 기절 중이 아니면 hp-1·stun=stunTicks(같은 시간 깜빡임)·hitEvent. hp 가 0 이면 땅에 닿은 틱에 corpse 와 flag 를 발밑에 두고 보스와 waves 엔티티를 지우고 downEvent (공중에서 쓰러지면 내려앉을 때) / touch(a=플레이어, b=보스)는 기절 중이 아닐 때만 hurtEvent(a) / " +
    "기절이 끝나면 target 쪽을 보고 (뛰는 단계면 바로 웅크린다), 단계 i(fsm.state 가 states[i])의 speed[i] 로 걷다 wallAhead 앞이 벽이면 돌아선다. hopEveryTicks[i](0 이면 안 뜀)마다 chargeTicks 동안 웅크렸다가 hop 으로 뛰고, 내려앉으면 landEvent 와 함께 양쪽 발밑에서 wave 를 waveSpeed 로 보낸다. " +
    "그림은 walk·charge·dazed·leap(뛰어오른 동안), bossHp = 남은 체력. stomp·overlap 뒤, phases·rules 앞에 둔다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const target = ctx.rows(p.target)[0];
    const halfHeight = (prefab: string) => ((resolvePrefab(ctx.def, prefab)?.collider ?? DEFAULT_COLLIDER).h ?? DEFAULT_COLLIDER.h ?? 0) / 2; // 발밑에 세울 때 쓴다
    const targetX = target ? core(target.t).x[target.row] : undefined;
    const stomped = new Set(ctx.events(p.stomp).map((e) => e.b));
    let left = 0;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      const hp = numCol(t, F.king.hp), stun = numCol(t, F.king.stun), wait = numCol(t, F.king.wait), air = numCol(t, F.king.air), blink = numCol(t, F.blink.ticks), state = fieldCol(t, F.fsm.state);
      if (!hp || !stun || !wait || !air || !blink || !state) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const id = t.ids[r];
        const show = (picture: string) => c.sprite[r] !== picture && ((c.sprite[r] = picture), (c.animStart[r] = ctx.game.sceneTick));
        if (stomped.has(id) && stun[r] <= 0) {
          hp[r] -= 1;
          stun[r] = blink[r] = p.stunTicks;
          ctx.emit(p.hitEvent, id);
        }
        const grounded = c.onGround[r];
        const feet = c.y[r] + c.h[r] / 2;
        if (hp[r] <= 0) {
          // 쓰러짐: 공중에서 마지막으로 밟혔으면 내려앉을 때까지 기다린다 (깃발이 공중에 뜨지 않게)
          c.vx[r] = 0;
          show(p.dazed);
          if (!grounded) continue;
          ctx.spawn(p.corpse, { at: id, pos: { y: feet - halfHeight(p.corpse) } });
          ctx.spawn(p.flag, { at: id, pos: { y: feet - halfHeight(p.flag) }, facing: 1 });
          ctx.emit(p.downEvent, id);
          ctx.destroy(id);
          for (const w of ctx.rows(p.waves)) ctx.destroy(w.t.ids[w.row]);
          continue;
        }
        left = Math.max(left, hp[r]);
        const phase = Math.max(0, p.states.indexOf(String(state[r])));
        if (air[r] && grounded) {
          // 내려찍기: 발밑에서 양쪽으로 충격파
          ctx.emit(p.landEvent, id);
          for (const dir of [-1, 1]) ctx.spawn(p.wave, { pos: { x: c.x[r] + (dir * c.w[r]) / 2, y: feet - halfHeight(p.wave) }, vel: { x: dir * p.waveSpeed, y: 0 }, facing: dir });
        }
        air[r] = grounded ? 0 : 1;
        if (stun[r] > 0) {
          stun[r] -= 1;
          c.vx[r] = 0;
          show(p.dazed);
          if (stun[r] === 0) {
            if (targetX !== undefined) c.facing[r] = targetX < c.x[r] ? -1 : 1;
            wait[r] = Math.max(0, (p.hopEveryTicks[phase] ?? 0) - p.chargeTicks); // 뛰는 단계에서는 깨어나자마자 웅크린다
          }
          continue;
        }
        if (!grounded) {
          show(p.leap); // 뛰어오른 동안 (제자리 뛰기)
          continue;
        }
        const every = p.hopEveryTicks[phase] ?? 0;
        if (every > 0 && ++wait[r] >= every - p.chargeTicks) {
          c.vx[r] = 0;
          show(p.charge);
          if (wait[r] >= every) (wait[r] = 0), (c.vy[r] = -p.hop);
          continue;
        }
        let dir = c.facing[r] ?? -1;
        if (solidAt(ctx.def, c.x[r] + dir * (c.w[r] / 2 + p.wallAhead), c.y[r])) dir = -dir;
        c.facing[r] = dir;
        c.vx[r] = dir * (p.speed[phase] ?? 0);
        show(p.walk);
      }
    }
    v[V.bossHp] = left;
    for (const e of ctx.events(p.touch)) {
      const at = ctx.locate(e.b);
      if (at && (numCol(at.t, F.king.stun)?.[at.row] ?? 0) <= 0 && (numCol(at.t, F.king.hp)?.[at.row] ?? 0) > 0) ctx.emit(p.hurtEvent, e.a, e.b);
    }
  },
);

export const systems: SystemRegistry = { shuttle, dash, rules, buttonSkin, checkpoint, stage, menu, stageButtons, king };
