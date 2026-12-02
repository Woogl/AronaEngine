// Arona Run 전용 시스템: 저절로 달리기(autoRun, 점점 빨라짐), 미끄러지기·자세(runnerBody), 게임 규칙(코인·꿀단지·밟기·피격·줄어드는 체력·낙사·골·점수), 메뉴(시작·코스 선택·다시 도전·다음 코스)와 진행 저장, 움직이는 발판(shuttle). 이동·충돌·점프·적 같은 메커니즘은 빌트인·모듈. 수치·프리팹 이름은 game.json 의 with 파라미터와 vars.
import { core, fieldCol, numCol } from "../../../engine/sim/ecs.ts";
import { arr, emits, num, opt, ref, str, system } from "../../../engine/sim/params.ts";
import { solidAt } from "../../../engine/sim/tilemap.ts";
import type { SystemRegistry } from "../../../engine/sim/types.ts";
import { C, E, F, V, vars } from "./components.gen.ts";
import { angleOf, clamp, len } from "../../../engine/sim/math.ts";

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

/** 저절로 달리기: 버튼은 점프·미끄러지기뿐이다. 달릴수록 빨라지고, 달린 거리(칸)를 dist 에 적고, 땅에서는 가까이 공중에서는 넓게 보이도록 camZoom 을 정한다 */
const autoRun = system(
  { tag: ref("component"), finish: ref("component"), accel: num(), groundZoom: num(), airZoom: num() },
  "speed 를 초당 accel 만큼 topSpeed 까지 올리고 tag 엔티티의 가로 속도를 speed 로 둔다 (코스마다 씬 vars 의 speed·topSpeed). dist = 지나온 타일 칸 수, goal = finish 엔티티(깃발)가 선 칸 (진행 막대), camZoom = 땅에 있으면 groundZoom·공중이면 airZoom (카메라가 부드럽게 따라간다). jump·gravity 앞에 둔다",
  (ctx, p) => {
    const v = vars(ctx.game);
    v[V.speed] = Math.min(v[V.topSpeed], v[V.speed] + p.accel * ctx.dt);
    const ts = ctx.def.tilemap?.tileSize ?? 1;
    for (const { t, row } of ctx.rows(p.finish)) v[V.goal] = Math.floor(core(t).x[row] / ts);
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        c.vx[r] = v[V.speed];
        v[V.dist] = Math.floor(c.x[r] / ts);
        v[V.camZoom] = c.onGround[r] ? p.groundZoom : p.airZoom;
      }
    }
  },
);

/** 미끄러지기와 그림 자세: 땅에서 버튼을 누르고 있는 동안 키를 낮춰 가시덩굴 밑을 지나간다 */
const runnerBody = system(
  { tag: ref("component"), action: ref("action"), tall: num(), low: num(), hurtAbove: num() },
  "tag 엔티티(runner.sliding·pose): 땅에서 action 을 누르고 있으면 미끄러진다 (collider 높이 low, 발은 그대로), 떼거나 땅을 벗어나면 높이 tall 로 일어선다 (머리 위 tall 높이가 solid 타일로 막혀 있으면 계속 미끄러진다). pose = slide(미끄러지는 중)·hurt(blink.ticks > hurtAbove)·run(땅)·jump(올라가는 중)·fall 을 적는다 (animate 가 그림으로). moveAndCollide 뒤, animate·overlap 앞에 둔다",
  (ctx, p) => {
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      const sliding = numCol(t, F.runner.sliding), pose = fieldCol(t, F.runner.pose), blink = numCol(t, F.blink.ticks);
      if (!sliding || !pose) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const feet = c.y[r] + c.h[r] / 2;
        const roof = solidAt(ctx.def, c.x[r] - c.w[r] / 2 + 1, feet - p.tall) || solidAt(ctx.def, c.x[r] + c.w[r] / 2 - 1, feet - p.tall); // 일어설 자리가 막혔다
        const want = (c.onGround[r] && ctx.input.has(p.action)) || (sliding[r] > 0 && roof);
        if (want !== sliding[r] > 0) {
          const h = want ? p.low : p.tall;
          c.y[r] += (c.h[r] - h) / 2; // 발(아래 변)은 그 자리
          c.h[r] = h;
          sliding[r] = want ? 1 : 0;
        }
        pose[r] = sliding[r] ? "slide" : (blink?.[r] ?? 0) > p.hurtAbove ? "hurt" : c.onGround[r] ? "run" : c.vy[r] < 0 ? "jump" : "fall";
      }
    }
  },
);

/** 코인·꿀단지·밟기·피격·체력·낙사·골 (overlap·stomp·hurt·outside 가 낸 이벤트) */
const rules = system(
  {
    player: ref("component"),
    ghost: ref("prefab"),
    ghosts: ref("component"),
    coinScore: num(),
    stompScore: num(),
    hpScore: num(),
    fleeSpeed: num(),
    heal: num(),
    damage: num(),
    drain: num(),
    clutchHp: num(),
    clear: emits(),
  },
  "pickup(b=코인): 삭제·coins+1·coinsTotal+1·score+coinScore / sip(b=꿀단지): 삭제·hp=min(hpMax, hp+heal) / stomp(a=플레이어, b=적): 적 자리에 그 적의 enemy.corpse 프리팹(빈 글이면 없음)을 a 반대쪽으로 fleeSpeed 로 달아나게 놓고 적 삭제·score+stompScore·stompsTotal+1 / hurt: hp-damage / " +
    "플레이어가 있으면 hp 가 초당 drain 씩 준다. hp<=0 이거나 fell 이면 플레이어 자리에 ghost 를 놓고 플레이어 삭제 / goal: score+floor(hp)×hpScore·best=max(best,score)·progress=max(progress,course)·hp 가 clutchHp 미만이면 clutch=true·clear 이벤트·승리 / 플레이어도 ghosts 도 없으면(유령이 화면 밖으로 나간 뒤) best=max(best,score)·패배",
  (ctx, p) => {
    const v = vars(ctx.game);
    for (const { b } of ctx.events(E.pickup)) {
      if (!ctx.alive(b)) continue;
      ctx.destroy(b);
      v[V.coins] += 1;
      v[V.coinsTotal] += 1; // 업적용 누적 (save.vars)
      v[V.score] += p.coinScore;
    }
    for (const { b } of ctx.events(E.sip)) {
      if (!ctx.alive(b)) continue;
      ctx.destroy(b);
      v[V.hp] = Math.min(v[V.hpMax], v[V.hp] + p.heal);
    }
    // 지우기 전에 그 자리에 만든다 (지운 엔티티는 바로 get 에서 사라진다). 이미 지운 엔티티의 두 번째 이벤트는 무시
    for (const { a, b } of ctx.events(E.stomp)) {
      const at = ctx.locate(b);
      if (!at) continue;
      const corpse = String(fieldCol(at.t, F.enemy.corpse)?.[at.row] ?? "");
      if (corpse !== "") {
        const from = ctx.locate(a);
        const dir = from && core(from.t).x[from.row] > core(at.t).x[at.row] ? -1 : 1; // 밟은 쪽 반대로
        ctx.spawn(corpse, { at: b, vel: { x: dir * p.fleeSpeed, y: 0 }, facing: dir });
      }
      ctx.destroy(b);
      v[V.score] += p.stompScore;
      v[V.stompsTotal] += 1;
    }
    v[V.hp] -= p.damage * ctx.events(E.hurt).length;
    const runners = ctx.rows(p.player);
    if (runners.length > 0 && ctx.game.status === "playing") v[V.hp] -= p.drain * ctx.dt;
    const fell = ctx.events(E.fell).length > 0;
    if (ctx.events(E.goal).length > 0 && v[V.hp] > 0 && !fell) {
      v[V.score] += Math.floor(v[V.hp]) * p.hpScore;
      v[V.best] = Math.max(v[V.best], v[V.score]);
      v[V.progress] = Math.max(v[V.progress], v[V.course]); // 깬 코스까지 저장된다 (save.vars)
      if (v[V.hp] < p.clutchHp) v[V.clutch] = true;
      ctx.emit(p.clear);
      ctx.game.status = "won";
      return;
    }
    if (v[V.hp] <= 0 || fell) {
      v[V.hp] = Math.max(0, v[V.hp]);
      for (const { t, row } of runners) {
        const id = t.ids[row];
        ctx.spawn(p.ghost, { at: id });
        ctx.destroy(id);
      }
    }
    if (runners.length === 0 && ctx.rows(p.ghosts).length === 0) {
      v[V.best] = Math.max(v[V.best], v[V.score]);
      ctx.game.status = "lost";
    }
  },
);

/** 메뉴 버튼이 낸 이벤트로 코스에 들어간다 (타이틀·코스 선택·결과 화면이 함께 쓴다). 코스의 체력·점수 등은 그 씬의 vars 가 처음 값으로 되돌린다 */
const menu = system(
  { start: opt(ref("event")), pick: opt(ref("event")), retry: opt(ref("event")), next: opt(ref("event")), lockedEvent: opt(emits()), stages: arr(ref("scene")), select: ref("scene") },
  "그 화면에 있는 버튼의 이벤트만 적는다. start: 아직 깨지 않은 첫 코스 stages[progress] 로 (다 깼으면 select 씬으로) / pick(a=버튼): 그 버튼의 stage_button.stage 가 열려 있으면(progress+1 이하) 그 코스로, 아니면 lockedEvent / retry: 지금 course 의 코스로 / next: course 다음 코스로 (마지막이면 select). focus 뒤에 둔다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const count = p.stages.length;
    const enter = (no: number) => ctx.goto(p.stages[clamp(no, 1, count) - 1]);
    const open = Math.min(Math.max(Math.floor(v[V.progress]), 0) + 1, count); // 열린 마지막 코스 (저장값이 이상해도 범위 안)
    if (p.start && ctx.events(p.start).length) v[V.progress] < count ? enter(open) : ctx.goto(p.select);
    for (const { a } of p.pick ? ctx.events(p.pick) : []) {
      const at = ctx.locate(a);
      const no = at ? (numCol(at.t, F.stage_button.stage)?.[at.row] ?? 0) : 0;
      if (no >= 1 && no <= open) enter(no);
      else if (p.lockedEvent) ctx.emit(p.lockedEvent, a);
    }
    if (p.retry && ctx.events(p.retry).length) enter(v[V.course]);
    if (p.next && ctx.events(p.next).length) v[V.course] < count ? enter(v[V.course] + 1) : ctx.goto(p.select);
  },
);

/** 코스 선택 화면의 버튼: 코스마다 하나씩 한 줄로 만들고, 아직 못 여는 코스는 흐리게 */
const stageButtons = system(
  { button: ref("prefab"), labels: arr(str()), x: num(), y: num(), gap: num(), lockedAlpha: num() },
  "씬 첫 틱에 button 프리팹을 labels 하나마다 (x, y) 부터 오른쪽으로 gap 간격으로 만든다: 글은 labels[i], stage_button.stage 는 1부터. progress+1 보다 뒤 코스는 look.alpha 를 lockedAlpha 로, 열린 마지막 코스에 처음 포커스. focus 앞에 둔다",
  (ctx, p) => {
    if (ctx.game.sceneTick !== 0) return;
    const open = Math.min(Math.max(Math.floor(vars(ctx.game)[V.progress]), 0) + 1, p.labels.length);
    p.labels.forEach((text, i) => {
      const no = i + 1;
      const id = ctx.spawn(p.button, { pos: { x: p.x + i * p.gap, y: p.y } });
      ctx.setField(id, F.stage_button.stage, no);
      ctx.setField(id, F.label.text, text);
      ctx.setField(id, F.button.focused, no === open);
      if (no > open) ctx.setField(id, F.look.alpha, p.lockedAlpha);
    });
  },
);

/** 줄 타기: 공중에서 앞 위의 고리에 닿을 만큼 가까워지면 저절로 줄(빌트인 tether)을 잡고, 고리 앞으로 충분히 감아 오르면 놓는다 (매달린 동안 점프를 눌렀으면 놓으며 높이 튄다) */
const rope = system(
  { tag: ref("component"), hooks: ref("component"), reach: num(), action: ref("action"), fling: num(), letGo: num(), line: ref("prefab"), grabEvent: emits() },
  "줄이 없는 tag 엔티티가 공중에 있고 hooks 엔티티가 앞(오른쪽) reach 안이면 그 고리에 tether 를 그 거리 길이로 걸고 line 프리팹(rope_line.owner = 몸)을 만들어 grabEvent(a=몸, b=고리). " +
    "달리는 힘이 줄을 앞으로 감아 올려 고리 앞으로 줄 길이 × letGo 넘게 나가거나 땅에 서면 놓는다. 매달린 동안 action 을 눌렀으면 (runner.release 에 기억) 놓을 때 위로 적어도 fling 으로 튄다. 매달린 동안 runner.hang = 1 (jump 의 skipIf 로 점프를 막는다). jump 앞, tether 앞에 둔다",
  (ctx, p) => {
    for (const t of ctx.tables(p.tag)) {
      const c = core(t), on = fieldCol(t, F.tether.on), ax = numCol(t, F.tether.x), ay = numCol(t, F.tether.y), length = numCol(t, F.tether.length), want = numCol(t, F.runner.release), hang = numCol(t, F.runner.hang);
      if (!on || !ax || !ay || !length || !want || !hang) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (on[r]) {
          if (ctx.pressed.has(p.action)) want[r] = 1; // 누른 것은 기억했다가 놓을 때 튀어 오른다
          const ahead = c.x[r] - ax[r];
          if (ahead >= length[r] * p.letGo || c.onGround[r]) on[r] = false;
          if (!on[r] && want[r]) c.vy[r] = Math.min(c.vy[r], -p.fling);
          hang[r] = on[r] ? 1 : 0;
          continue;
        }
        if (c.onGround[r]) continue;
        let best = 0, bx = 0, by = 0, bd = p.reach;
        for (const { t: ht, row } of ctx.rows(p.hooks)) {
          const h = core(ht), id = ht.ids[row], dx = h.x[row] - c.x[r], dy = h.y[row] - c.y[r], d = len(dx, dy);
          if (dx > 0 && d <= bd) [best, bx, by, bd] = [id, h.x[row], h.y[row], d];
        }
        if (!best) continue;
        [on[r], ax[r], ay[r], length[r], want[r], hang[r]] = [true, bx, by, bd, ctx.pressed.has(p.action) ? 1 : 0, 1]; // 잡는 틱에 누른 것도 기억한다
        const id = ctx.spawn(p.line, { pos: { x: (c.x[r] + bx) / 2, y: (c.y[r] + by) / 2 } });
        ctx.setField(id, F.rope_line.owner, t.ids[r]);
        ctx.emit(p.grabEvent, t.ids[r], best);
      }
    }
  },
);

/** 줄 그리기: rope_line 엔티티를 주인의 손에서 고리까지 늘이고 돌린다 (그림만, 몸이 옮겨진 뒤). 주인이 줄을 놓았거나 없어지면 지운다 */
const ropeLine = system({ hand: num() }, "rope_line 엔티티마다 주인(rope_line.owner)이 tether.on 이면 손(몸 가운데 위 hand)과 고정점 가운데에 두고 길이를 collider h 로, 방향을 look.angle 로 맞춘다. 아니면 지운다. 이동 뒤에 둔다", (ctx, p) => {
  for (const t of ctx.tables(C.rope_line)) {
    const c = core(t), owner = numCol(t, F.rope_line.owner), angle = numCol(t, F.look.angle);
    if (!owner || !angle) continue;
    for (let r = 0; r < t.ids.length; r++) {
      const o = ctx.locate(owner[r]), on = o && fieldCol(o.t, F.tether.on), ax = o && numCol(o.t, F.tether.x), ay = o && numCol(o.t, F.tether.y);
      if (!o || !on?.[o.row] || !ax || !ay) {
        ctx.destroy(t.ids[r]);
        continue;
      }
      const oc = core(o.t), hx = oc.x[o.row], hy = oc.y[o.row] - p.hand, dx = ax[o.row] - hx, dy = ay[o.row] - hy;
      [c.x[r], c.y[r], c.h[r]] = [(hx + ax[o.row]) / 2, (hy + ay[o.row]) / 2, len(dx, dy)];
      angle[r] = angleOf(dx, dy) - 90; // 세로 막대를 줄 쪽으로
    }
  }
});

export const systems: SystemRegistry = { shuttle, autoRun, runnerBody, rules, menu, stageButtons, rope, ropeLine };
