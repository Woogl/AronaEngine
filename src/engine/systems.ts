// 빌트인 시스템. 각 시스템은 (ctx, params) → void 이며 JSON의 systems[].with 로 파라미터를 받는다.
// 새 시스템을 추가하면 SYSTEM_DOCS 에도 반드시 한 줄 설명과 파라미터를 적는다 (AI가 읽는 카탈로그).
import { overlappingTiles, tileAt } from "./tilemap.ts";
import type { Ctx, Entity, Status, System, SystemRegistry } from "./types.ts";

const overlaps = (a: Entity, b: Entity) => {
  if (a.shape === "circle" && b.shape === "circle") {
    const r = (a.size.x + b.size.x) / 2;
    return (a.pos.x - b.pos.x) ** 2 + (a.pos.y - b.pos.y) ** 2 < r * r;
  }
  // 그 외에는 중심 기준 AABB로 근사
  return Math.abs(a.pos.x - b.pos.x) * 2 < a.size.x + b.size.x && Math.abs(a.pos.y - b.pos.y) * 2 < a.size.y + b.size.y;
};

type Op =
  | { op: "destroy"; target: "a" | "b" }
  | { op: "addVar"; var: string; value: number }
  | { op: "setStatus"; value: Status }
  | { op: "spawn"; prefab: string; at?: "a" | "b" }
  | { op: "setVar"; var: string; value: number }
  | { op: "max"; var: string; from: string }
  | { op: "goto"; scene: string };

function runOps(ctx: Ctx, ops: Op[], a?: number, b?: number) {
  for (const o of ops) {
    if (o.op === "destroy") {
      const id = o.target === "a" ? a : b;
      if (id !== undefined) ctx.destroy(id);
    } else if (o.op === "addVar") ctx.state.vars[o.var] = (ctx.state.vars[o.var] ?? 0) + o.value;
    else if (o.op === "setStatus") ctx.state.status = o.value;
    else if (o.op === "spawn") {
      const src = o.at ? ctx.get(o.at === "a" ? a! : b!) : undefined;
      ctx.spawn(o.prefab, src ? { pos: { ...src.pos } } : {});
    } else if (o.op === "setVar") ctx.state.vars[o.var] = o.value;
    else if (o.op === "max") ctx.state.vars[o.var] = Math.max(ctx.state.vars[o.var] ?? 0, ctx.state.vars[o.from] ?? 0);
    else if (o.op === "goto") ctx.goto(o.scene);
  }
}

export const builtinSystems: SystemRegistry = {
  controlVelocity: ((ctx, p: { tag: string; speed: number }) => {
    for (const e of ctx.byTag(p.tag)) {
      const i = ctx.input;
      e.vel.x = ((i.has("right") ? 1 : 0) - (i.has("left") ? 1 : 0)) * p.speed;
      e.vel.y = ((i.has("down") ? 1 : 0) - (i.has("up") ? 1 : 0)) * p.speed;
    }
  }) as System,

  move: ((ctx, p: { tag?: string; exceptTag?: string }) => {
    for (const e of ctx.state.entities) {
      if (p.tag && !e.tags.includes(p.tag)) continue;
      if (p.exceptTag && e.tags.includes(p.exceptTag)) continue;
      e.pos.x += e.vel.x * ctx.dt;
      e.pos.y += e.vel.y * ctx.dt;
    }
  }) as System,

  clampToWorld: ((ctx, p: { tag: string }) => {
    const { width, height } = ctx.def.world;
    for (const e of ctx.byTag(p.tag)) {
      e.pos.x = Math.min(width - e.size.x / 2, Math.max(e.size.x / 2, e.pos.x));
      e.pos.y = Math.min(height - e.size.y / 2, Math.max(e.size.y / 2, e.pos.y));
    }
  }) as System,

  despawnOutside: ((ctx, p: { tag: string; margin?: number; event?: string }) => {
    const m = p.margin ?? 32;
    const { width, height } = ctx.def.world;
    for (const e of ctx.byTag(p.tag)) {
      if (e.pos.x < -m || e.pos.y < -m || e.pos.x > width + m || e.pos.y > height + m) {
        ctx.destroy(e.id);
        if (p.event) ctx.emit(p.event, e.id);
      }
    }
  }) as System,

  spawner: ((
    ctx,
    p: { prefab: string; everyTicks: number; minEveryTicks?: number; rampPerSpawn?: number; y?: number; speedY?: [number, number] },
  ) => {
    const key = `__spawn_${p.prefab}`;
    const vars = ctx.state.vars;
    vars[key + "_t"] = (vars[key + "_t"] ?? 0) + 1;
    const interval = Math.max(p.minEveryTicks ?? 1, p.everyTicks - (vars[key + "_n"] ?? 0) * (p.rampPerSpawn ?? 0));
    if (vars[key + "_t"] < interval) return;
    vars[key + "_t"] = 0;
    vars[key + "_n"] = (vars[key + "_n"] ?? 0) + 1;
    const pre = ctx.def.prefabs[p.prefab];
    const w = pre?.size?.x ?? 16;
    const e = ctx.spawn(p.prefab, { pos: { x: ctx.rng.range(w / 2, ctx.def.world.width - w / 2), y: p.y ?? -w } });
    if (p.speedY) e.vel.y = ctx.rng.range(p.speedY[0], p.speedY[1]);
  }) as System,

  collide: ((ctx, p: { a: string; b: string; event: string }) => {
    for (const a of ctx.byTag(p.a)) for (const b of ctx.byTag(p.b)) if (a.id !== b.id && overlaps(a, b)) ctx.emit(p.event, a.id, b.id);
  }) as System,

  onEvent: ((ctx, p: { event: string; do: Op[] }) => {
    for (const ev of [...ctx.state.events]) if (ev.type === p.event) runOps(ctx, p.do, ev.a, ev.b);
  }) as System,

  everyTicks: ((ctx, p: { every: number; do: Op[] }) => {
    if (ctx.state.tick % p.every === p.every - 1) runOps(ctx, p.do);
  }) as System,

  loseWhen: ((ctx, p: { var: string; lte: number }) => {
    if ((ctx.state.vars[p.var] ?? 0) <= p.lte) ctx.state.status = "lost";
  }) as System,

  gravity: ((ctx, p: { tag: string; g: number; maxFall?: number }) => {
    for (const e of ctx.byTag(p.tag)) e.vel.y = Math.min(p.maxFall ?? Infinity, e.vel.y + p.g * ctx.dt);
  }) as System,

  platformerControl: ((ctx, p: { tag: string; speed: number; jump: number }) => {
    const i = ctx.input;
    for (const e of ctx.byTag(p.tag)) {
      e.vel.x = ((i.has("right") ? 1 : 0) - (i.has("left") ? 1 : 0)) * p.speed;
      if (i.has("jump") && e.data.onGround) {
        e.vel.y = -p.jump;
        e.data.onGround = false;
        ctx.emit("jump", e.id);
      }
    }
  }) as System,

  moveAndCollide: ((ctx, p: { tag: string; hazardEvent?: string; fallEvent?: string }) => {
    const def = ctx.def;
    const ts = def.tilemap?.tileSize ?? 1;
    for (const e of ctx.byTag(p.tag)) {
      e.data.onGround = false;
      // 축 분리 이동: x 먼저, 그다음 y. 겹친 solid 타일 경계로 밀어낸다.
      for (const axis of ["x", "y"] as const) {
        const d = e.vel[axis] * ctx.dt;
        if (!d) continue;
        e.pos[axis] += d;
        const half = e.size[axis] / 2;
        for (const [tx, ty] of overlappingTiles(def, e)) {
          if (!tileAt(def, tx, ty).solid) continue;
          const t = axis === "x" ? tx : ty;
          if (d > 0) e.pos[axis] = Math.min(e.pos[axis], t * ts - half);
          else e.pos[axis] = Math.max(e.pos[axis], (t + 1) * ts + half);
          if (axis === "y" && d > 0) e.data.onGround = true;
          e.vel[axis] = 0;
        }
      }
      e.pos.x = Math.min(def.world.width - e.size.x / 2, Math.max(e.size.x / 2, e.pos.x));
      if (p.hazardEvent && overlappingTiles(def, e).some(([tx, ty]) => tileAt(def, tx, ty).hazard)) ctx.emit(p.hazardEvent, e.id);
      if (p.fallEvent && e.pos.y - e.size.y / 2 > def.world.height) ctx.emit(p.fallEvent, e.id);
    }
  }) as System,

  winWhen: ((ctx, p: { var: string; gte: number }) => {
    if ((ctx.state.vars[p.var] ?? 0) >= p.gte) ctx.state.status = "won";
  }) as System,

  animate: ((ctx, p: { tag: string; idle: string; run?: string; jump?: string; fall?: string; minSpeed?: number }) => {
    const min = p.minSpeed ?? 1;
    for (const e of ctx.byTag(p.tag)) {
      if (e.vel.x > min) e.data.facing = 1;
      else if (e.vel.x < -min) e.data.facing = -1;
      const air = e.data.onGround === false;
      const name =
        air && e.vel.y < 0 && p.jump ? p.jump
        : air && e.vel.y > 0 && p.fall ? p.fall
        : Math.abs(e.vel.x) > min && p.run ? p.run
        : p.idle;
      if (e.sprite !== name) {
        e.sprite = name;
        e.data.animStart = ctx.state.tick;
      }
    }
  }) as System,

  gotoOnAction: ((ctx, p: { action: string; scene: string; minTicks?: number }) => {
    // minTicks: 이전 씬에서 누르고 있던 키로 바로 넘어가지 않도록 잠깐 무시
    if (ctx.state.sceneTick >= (p.minTicks ?? 20) && ctx.input.has(p.action)) ctx.goto(p.scene);
  }) as System,

  gotoAfter: ((ctx, p: { ticks: number; scene: string }) => {
    if (ctx.state.sceneTick >= p.ticks) ctx.goto(p.scene);
  }) as System,

  followPointer: ((ctx, p: { tag: string; speed: number; action?: string; deadZone?: number }) => {
    const t = ctx.pointer;
    const active = t && (!p.action || ctx.input.has(p.action));
    for (const e of ctx.byTag(p.tag)) {
      if (!active) continue;
      const dx = t.x - e.pos.x, dy = t.y - e.pos.y;
      const d = Math.hypot(dx, dy);
      const k = d > (p.deadZone ?? 4) ? Math.min(p.speed, d / ctx.dt) / d : 0;
      e.vel.x = dx * k;
      e.vel.y = dy * k;
    }
  }) as System,
};

export const SYSTEM_DOCS: Record<string, string> = {
  controlVelocity: "{tag, speed} 액션 left/right/up/down 으로 tag 엔티티 속도 설정",
  move: "{tag?, exceptTag?} 엔티티 pos += vel*dt (타일 충돌 없음)",
  clampToWorld: "{tag} tag 엔티티를 월드 안에 가둠",
  despawnOutside: "{tag, margin?, event?} 월드 밖으로 나간 엔티티 제거 (+이벤트)",
  spawner: "{prefab, everyTicks, minEveryTicks?, rampPerSpawn?, y?, speedY?:[min,max]} 상단 랜덤 x에 주기적 스폰, 점점 빨라짐",
  collide: "{a, b, event} 태그 a·b 겹치면 event(a.id, b.id) 발생",
  onEvent:
    "{event, do: Op[]} 이벤트마다 Op 실행. Op: destroy{target:a|b} addVar{var,value} setVar{var,value} max{var,from}(최고점 갱신) setStatus{value} spawn{prefab,at?} goto{scene}",
  everyTicks: "{every, do: Op[]} N틱마다 Op 실행",
  loseWhen: "{var, lte} vars[var] <= lte 이면 패배",
  gravity: "{tag, g, maxFall?} 아래로 가속 (px/s²)",
  platformerControl: "{tag, speed, jump} 액션 left/right 로 x 속도, jump 액션은 바닥(data.onGround)일 때만 점프. 'jump' 이벤트 발생",
  moveAndCollide: "{tag, hazardEvent?, fallEvent?} solid 타일과 충돌하며 이동, data.onGround 갱신. hazard 타일 닿으면 hazardEvent, 월드 아래로 떨어지면 fallEvent. 이 태그는 move 에서 exceptTag 로 빼야 함",
  winWhen: "{var, gte} vars[var] >= gte 이면 승리 (씬에 onWin 이 있으면 그 씬으로 전환)",
  animate:
    "{tag, idle, run?, jump?, fall?, minSpeed?} 움직임에 따라 sprite 를 애니메이션/스프라이트 이름으로 바꿈, data.facing 갱신(좌우 반전). 이동 시스템 뒤에 둔다",
  gotoOnAction: "{action, scene, minTicks?=20} 씬에 들어온 지 minTicks 이후 action 을 누르면 scene 으로 전환 (타이틀/메뉴 화면)",
  gotoAfter: "{ticks, scene} 씬에 들어온 지 ticks 틱 후 scene 으로 전환 (스플래시/컷신)",
  followPointer: "{tag, speed, action?, deadZone?} 포인터(마우스/터치) 쪽으로 speed 로 이동. action 이 있으면 누르는 동안만. def.pointer: true 필요",
};
