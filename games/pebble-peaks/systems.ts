// Pebble Peaks 전용 시스템 (게임 규칙): 조각 줍기, 길을 찾아 조각으로 이끄는 길잡이, 깨어난 수정에 닿으면 승리, 발밑 그림자, 걸음, 섬에서 떨어지면 되돌아오기, 타이틀의 도는 카메라.
import { core, fieldCol, numCol } from "../../engine/sim/ecs.ts";
import { emits, num, ref, str, system, tags } from "../../engine/sim/params.ts";
import type { SystemRegistry, Vec } from "../../engine/sim/types.ts";
import { F, V, vars } from "./components.gen.ts";

const collect = system(
  { on: ref("event"), wake: ref("component"), glow: str(), event: emits(), hint: str() },
  "on 이벤트(a=플레이어, b=조각)마다 조각을 지우고 score+1. total 개를 모으면 wake 엔티티(수정)의 beacon.state 를 awake 로·색을 glow 로, 안내 글 hint, event 를 한 번 낸다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const before = v[V.score];
    for (const { b } of ctx.events(p.on)) {
      if (!ctx.alive(b)) continue;
      ctx.destroy(b);
      v[V.score] += 1;
    }
    if (before >= v[V.total] || v[V.score] < v[V.total]) return;
    for (const t of ctx.tables(p.wake)) {
      const state = fieldCol(t, F.beacon.state), color = core(t).color;
      for (let r = 0; state && r < t.ids.length; r++) [state[r], color[r]] = ["awake", p.glow];
    }
    v[V.hint] = p.hint;
    ctx.emit(p.event);
  },
);

const finish = system({ on: ref("event") }, "on 이벤트(b=수정)의 수정이 깨어 있으면 승리", (ctx, p) => {
  for (const { b } of ctx.events(p.on)) {
    const at = ctx.locate(b);
    if (at && fieldCol(at.t, F.beacon.state)?.[at.row] === "awake") ctx.game.status = "won";
  }
});

const shadowDrop = system({ tag: tags(), to: num() }, "tag 엔티티(그림자)의 높이를 to 로 내려 둔다. 바로 뒤의 standOnTerrain 이 땅이 있는 자리에서만 다시 올리므로, to 에 남아 있으면 발밑에 땅이 없는 것이다", (ctx, p) => {
  for (const t of ctx.tables(p.tag)) {
    const z = numCol(t, F.height.z);
    for (let r = 0; z && r < t.ids.length; r++) z[r] = p.to;
  }
});

const shadowUnder = system(
  { tag: tags(), none: num(), lift: num(), fade: num(), shrink: num(), minScale: num() },
  "tag 엔티티(그림자, 부모의 자식)를 부모 발밑에 맞춘다 (x·y 는 followParent, 땅 높이는 standOnTerrain 이 먼저 둔다): 부모가 서 있으면 그 발 높이 + lift (상자 위), 높이 뜰수록 작아지고 (shrink px 마다 1 씩, minScale 까지), 높이가 none 이거나 (발밑에 땅이 없다) 부모가 그림자보다 아래면 감춘다 (fade: 평소 투명도)",
  (ctx, p) => {
    for (const t of ctx.tables(p.tag)) {
      const hz = numCol(t, F.height.z), alpha = numCol(t, F.look.alpha), scale = numCol(t, F.look.scale), parent = numCol(t, F.parent.id);
      if (!hz || !alpha || !scale || !parent) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const at = ctx.locate(parent[r]);
        const z = at && numCol(at.t, F.height.z)?.[at.row];
        if (!at || z === undefined) continue;
        if (core(at.t).onGround[at.row] === true) hz[r] = z + p.lift;
        alpha[r] = hz[r] === p.none || z + p.lift < hz[r] ? 0 : p.fade;
        scale[r] = Math.max(p.minScale, 1 - Math.max(0, z - hz[r]) / p.shrink);
      }
    }
  },
);

const turnCamera = system({ var: ref("numberVar"), speed: num() }, "var(카메라 yaw 를 담은 변수)를 초당 speed 도씩 돌린다", (ctx, p) => {
  ctx.game.vars[p.var] = (Number(ctx.game.vars[p.var]) + p.speed * ctx.dt) % 360;
});

const fallBack = system({ tag: tags(), below: num(), x: num(), y: num(), z: num(), event: emits() }, "tag 엔티티가 높이 below 아래로 떨어지면 (x, y) 의 높이 z 로 되돌리고 event", (ctx, p) => {
  for (const t of ctx.tables(p.tag)) {
    const c = core(t), z = numCol(t, "height.z"), vz = numCol(t, "height.vz");
    if (!z || !vz) continue;
    for (let r = 0; r < t.ids.length; r++) {
      if (z[r] >= p.below) continue;
      [c.x[r], c.y[r], c.vx[r], c.vy[r], z[r], vz[r]] = [p.x, p.y, 0, 0, p.z, 0];
      ctx.emit(p.event, t.ids[r]);
    }
  }
});

const pace = system({ tag: tags(), walk: num(), run: num() }, "tag 엔티티의 pace.state 를 걸음에 맞춘다: 땅 위 빠르기가 run 이상이거나 공중이면 run, walk 이상이면 walk, 아니면 idle (animate 가 그림에 잇는다)", (ctx, p) => {
  for (const t of ctx.tables(p.tag)) {
    const c = core(t), state = fieldCol(t, "pace.state");
    if (!state) continue;
    for (let r = 0; r < t.ids.length; r++) {
      const speed2 = c.vx[r] * c.vx[r] + c.vy[r] * c.vy[r];
      state[r] = c.onGround[r] === false || speed2 >= p.run * p.run ? "run" : speed2 >= p.walk * p.walk ? "walk" : "idle";
    }
  }
});

const gap = (a: Vec, b: Vec) => Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y));

const lead = system(
  { tag: tags(), who: ref("component"), goals: ref("component"), speed: num(), turn: num(), ahead: num(), far: num(), near: num(), reach: num(), stop: num() },
  "tag 엔티티(길잡이)가 who 엔티티(플레이어)를 goals 엔티티로 이끈다: 길 찾기(ctx.path)로 걸어서 닿는 goals 가운데 길이 가장 짧은 것으로 간다. " +
    "who 가 ahead 넘게 뒤처지거나 길잡이까지 곧장 걸어올 수 없으면 (사이에 모퉁이가 있다) 기다리고, far 넘게 멀어지면 되돌아온다. " +
    "걸어서 닿는 goals 가 없으면 (길의 끝이 goals 에서 reach 밖) who 곁 near 안에 머문다. 빠르기는 speed, 속도는 초당 turn 배로 부드럽게 바뀐다 (stop 보다 느려지면 선다)",
  (ctx, p) => {
    const who = ctx.rows(p.who)[0];
    if (!who) return;
    const player = { x: core(who.t).x[who.row], y: core(who.t).y[who.row] };
    const goals = ctx.rows(p.goals).filter(({ t, row }) => ctx.alive(t.ids[row])).map(({ t, row }) => ({ x: core(t).x[row], y: core(t).y[row] }));
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        const me = { x: c.x[r], y: c.y[r] }, away = gap(me, player);
        const wait = away > p.ahead || ctx.path(player, me).length > 1;
        let next: Vec | undefined; // 이번 틱에 향할 점 (없으면 선다)
        let best = Infinity;
        for (const g of away > p.far ? [] : goals) {
          const path = ctx.path(me, g);
          if (gap(path[path.length - 1] ?? me, g) > p.reach) continue;
          let length = 0;
          path.forEach((q, i) => (length += gap(path[i - 1] ?? me, q)));
          if (length < best) [best, next] = [length, wait ? undefined : path[0]];
        }
        if (best === Infinity && away > p.near) next = ctx.path(me, player)[0];
        const d = next ? gap(me, next) : 0, v = Math.min(p.speed, d / ctx.dt), k = Math.min(1, p.turn * ctx.dt);
        const vx = c.vx[r] + ((next && d > 0 ? ((next.x - me.x) / d) * v : 0) - c.vx[r]) * k;
        const vy = c.vy[r] + ((next && d > 0 ? ((next.y - me.y) / d) * v : 0) - c.vy[r]) * k;
        const still = !next && Math.abs(vx) + Math.abs(vy) < p.stop;
        [c.vx[r], c.vy[r]] = still ? [0, 0] : [vx, vy];
      }
    }
  },
);

export const systems: SystemRegistry = { collect, fallBack, finish, lead, pace, shadowDrop, shadowUnder, turnCamera };
