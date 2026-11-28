// 빌트인 시스템. 각 시스템은 system(파라미터 shape, 설명, run) 으로 정의한다.
// shape 하나가 TS 타입·game.json 검증·SYSTEM_DOCS 를 모두 만든다 (params.ts). 따로 문서를 적지 않는다.
import { arr, bool, either, emits, num, oneOf, opt, pair, ref, scalar, str, system, systemDoc, variant, variantDocs, type Infer } from "./params.ts";
import { BUILTIN_COMPONENTS, fieldOf, splitField } from "./components.ts";
import { overlappingTiles, solidAt, tileAt } from "./tilemap.ts";
import type { Ctx, Entity, SystemRegistry } from "./types.ts";

const overlaps = (a: Entity, b: Entity) => {
  if (a.shape === "circle" && b.shape === "circle") {
    const r = (a.size.x + b.size.x) / 2;
    return (a.pos.x - b.pos.x) ** 2 + (a.pos.y - b.pos.y) ** 2 < r * r;
  }
  // 그 외에는 중심 기준 AABB로 근사
  return Math.abs(a.pos.x - b.pos.x) * 2 < a.size.x + b.size.x && Math.abs(a.pos.y - b.pos.y) * 2 < a.size.y + b.size.y;
};

/** "컴포넌트.필드" 값이 0 보다 크면 true (무적 시간 등) */
const active = (e: Entity, field?: string) => !!field && Number(fieldOf(e.components, field) ?? 0) > 0;

const target = oneOf(["a", "b"] as const);
/** onEvent / everyTicks 의 do 에 들어가는 명령. a/b 는 이벤트의 두 엔티티 */
export const opParam = variant("Op", "op", {
  destroy: { target },
  addVar: { var: ref("var"), value: num() },
  setVar: { var: ref("var"), value: num() },
  max: { var: ref("var"), from: ref("var") },
  setStatus: { value: oneOf(["playing", "won", "lost"] as const) },
  spawn: { prefab: ref("prefab"), at: opt(target) },
  goto: { scene: ref("scene") },
  restart: {},
  setField: { target, field: ref("field"), value: scalar() },
});
type Op = Infer<typeof opParam>;
const ops = arr(opParam);

function runOps(ctx: Ctx, ops: Op[], a?: number, b?: number) {
  for (const o of ops) {
    if (o.op === "destroy") {
      const id = o.target === "a" ? a : b;
      if (id !== undefined) ctx.destroy(id);
    } else if (o.op === "addVar") ctx.state.vars[o.var] = (ctx.state.vars[o.var] ?? 0) + o.value;
    else if (o.op === "setStatus") ctx.state.status = o.value;
    else if (o.op === "spawn") {
      const src = o.at ? ctx.get(o.at === "a" ? a! : b!) : undefined;
      ctx.spawn(o.prefab, src ? { pos: { ...src.pos }, facing: src.facing ?? 1 } : {});
    } else if (o.op === "setVar") ctx.state.vars[o.var] = o.value;
    else if (o.op === "max") ctx.state.vars[o.var] = Math.max(ctx.state.vars[o.var] ?? 0, ctx.state.vars[o.from] ?? 0);
    else if (o.op === "goto") ctx.goto(o.scene);
    else if (o.op === "restart") ctx.goto(ctx.state.scene);
    else if (o.op === "setField") {
      const e = ctx.get((o.target === "a" ? a : b)!);
      const [c, f] = splitField(o.field);
      if (e) ctx.ensure(e, c)[f] = o.value; // 컴포넌트가 없으면 기본값으로 붙인다
    }
  }
}

export const builtinSystems: SystemRegistry = {
  controlVelocity: system({ tag: ref("component"), speed: num() }, "액션 left/right/up/down 으로 tag 엔티티 속도 설정", (ctx, p) => {
    for (const e of ctx.query(p.tag)) {
      const i = ctx.input;
      e.vel.x = ((i.has("right") ? 1 : 0) - (i.has("left") ? 1 : 0)) * p.speed;
      e.vel.y = ((i.has("down") ? 1 : 0) - (i.has("up") ? 1 : 0)) * p.speed;
    }
  }),

  move: system({ tag: opt(ref("component")), exceptTag: opt(ref("component")) }, "엔티티 pos += vel*dt (타일 충돌 없음)", (ctx, p) => {
    for (const e of ctx.state.entities) {
      if (p.tag && !Object.hasOwn(e.components, p.tag)) continue;
      if (p.exceptTag && Object.hasOwn(e.components, p.exceptTag)) continue;
      e.pos.x += e.vel.x * ctx.dt;
      e.pos.y += e.vel.y * ctx.dt;
    }
  }),

  clampToWorld: system({ tag: ref("component") }, "tag 컴포넌트 엔티티를 월드 안에 가둠", (ctx, p) => {
    const { width, height } = ctx.def.world;
    for (const e of ctx.query(p.tag)) {
      e.pos.x = Math.min(width - e.size.x / 2, Math.max(e.size.x / 2, e.pos.x));
      e.pos.y = Math.min(height - e.size.y / 2, Math.max(e.size.y / 2, e.pos.y));
    }
  }),

  despawnOutside: system({ tag: ref("component"), margin: opt(num(), 32), event: opt(emits()) }, "월드 밖으로 나간 엔티티 제거 (+이벤트)", (ctx, p) => {
    const m = p.margin;
    const { width, height } = ctx.def.world;
    for (const e of ctx.query(p.tag)) {
      if (e.pos.x < -m || e.pos.y < -m || e.pos.x > width + m || e.pos.y > height + m) {
        ctx.destroy(e.id);
        if (p.event) ctx.emit(p.event, e.id);
      }
    }
  }),

  spawner: system(
    {
      prefab: ref("prefab"),
      prefabs: opt(arr(ref("prefab"))),
      everyTicks: num(),
      minEveryTicks: opt(num(), 1),
      rampPerSpawn: opt(num(), 0),
      y: opt(num()),
      speedY: opt(pair(num())),
      speedX: opt(pair(num())),
    },
    "상단 랜덤 x에 주기적 스폰(prefabs 가 있으면 그중 랜덤), 스폰할 때마다 간격이 rampPerSpawn 씩 줄어듦",
    (ctx, p) => {
    const key = `__spawn_${p.prefab}`;
    const vars = ctx.state.vars;
    vars[key + "_t"] = (vars[key + "_t"] ?? 0) + 1;
    const interval = Math.max(p.minEveryTicks, p.everyTicks - (vars[key + "_n"] ?? 0) * p.rampPerSpawn);
    if (vars[key + "_t"] < interval) return;
    vars[key + "_t"] = 0;
    vars[key + "_n"] = (vars[key + "_n"] ?? 0) + 1;
    const name = p.prefabs?.length ? p.prefabs[ctx.rng.int(0, p.prefabs.length - 1)] : p.prefab;
    const pre = ctx.def.prefabs[name];
    const w = pre?.size?.x ?? 16;
    const e = ctx.spawn(name, { pos: { x: ctx.rng.range(w / 2, ctx.def.world.width - w / 2), y: p.y ?? -w } });
    if (p.speedY) e.vel.y = ctx.rng.range(p.speedY[0], p.speedY[1]);
    if (p.speedX) e.vel.x = ctx.rng.range(p.speedX[0], p.speedX[1]);
  }),

  collide: system({ a: ref("component"), b: ref("component"), event: emits(), skipIf: opt(ref("numberField")) }, "컴포넌트 a·b 를 가진 엔티티가 겹치면 event(a.id, b.id). skipIf: a 의 컴포넌트.필드 > 0 이면 무시 (무적 시간)", (ctx, p) => {
    for (const a of ctx.query(p.a)) {
      if (active(a, p.skipIf)) continue;
      for (const b of ctx.query(p.b)) if (a.id !== b.id && overlaps(a, b)) ctx.emit(p.event, a.id, b.id);
    }
  }),

  onEvent: system({ event: ref("event"), do: ops }, "이벤트마다 Op 실행", (ctx, p) => {
    for (const ev of [...ctx.state.events]) if (ev.type === p.event) runOps(ctx, p.do, ev.a, ev.b);
  }),

  everyTicks: system({ every: num(), do: ops }, "N틱마다 Op 실행", (ctx, p) => {
    if (ctx.state.tick % p.every === p.every - 1) runOps(ctx, p.do);
  }),

  loseWhen: system({ var: ref("var"), lte: num(), unlessTag: opt(ref("component")) }, "vars[var] <= lte 이면 패배. unlessTag 엔티티가 남아 있으면 기다림 (사망 연출)", (ctx, p) => {
    if (p.unlessTag && ctx.query(p.unlessTag).length) return; // 사망 연출이 끝날 때까지 대기
    if ((ctx.state.vars[p.var] ?? 0) <= p.lte) ctx.state.status = "lost";
  }),

  gravity: system({ tag: ref("component"), g: num(), maxFall: opt(num()) }, "아래로 가속 (px/s²)", (ctx, p) => {
    for (const e of ctx.query(p.tag)) e.vel.y = Math.min(p.maxFall ?? Infinity, e.vel.y + p.g * ctx.dt);
  }),

  platformerControl: system(
    {
      tag: ref("component"),
      speed: num(),
      jump: num(),
      accel: opt(num()),
      decel: opt(num()),
      airControl: opt(num(), 0.65),
      coyoteTicks: opt(num(), 6),
      bufferTicks: opt(num(), 6),
      jumpCut: opt(num()),
    },
    "좌우 이동(accel 있으면 가감속, decel 기본 accel)과 점프. 코요테 타임·점프 버퍼 내장, jumpCut(0~1) 이면 일찍 떼면 낮게 점프. 'jump' 이벤트",
    (ctx, p) => {
    const i = ctx.input;
    const held = i.has("jump");
    for (const e of ctx.query(p.tag)) {
      const dir = (i.has("right") ? 1 : 0) - (i.has("left") ? 1 : 0);
      const target = dir * p.speed;
      const ground = !!e.onGround;
      const j = ctx.ensure(e, "jumper");
      if (p.accel) {
        // 가속/감속: 목표 속도로 서서히. 공중에서는 airControl 배율
        const rate = (dir ? p.accel : (p.decel ?? p.accel)) * (ground ? 1 : p.airControl) * ctx.dt;
        const dv = target - e.vel.x;
        e.vel.x += Math.abs(dv) <= rate ? dv : Math.sign(dv) * rate;
      } else e.vel.x = target;
      // 코요테 타임(발판을 막 벗어나도 잠깐 점프 가능) + 점프 버퍼(착지 직전 입력 기억)
      const pressed = held && !j.held;
      j.coyote = ground ? p.coyoteTicks : Math.max(0, Number(j.coyote) - 1);
      j.jumpBuf = pressed ? p.bufferTicks : Math.max(0, Number(j.jumpBuf) - 1);
      if (Number(j.jumpBuf) > 0 && Number(j.coyote) > 0) {
        e.vel.y = -p.jump;
        e.onGround = false;
        j.coyote = 0;
        j.jumpBuf = 0;
        ctx.emit("jump", e.id);
      }
      // 가변 점프: 올라가는 중에 버튼을 떼면 속도를 줄인다
      if (!held && j.held && e.vel.y < 0 && p.jumpCut !== undefined) e.vel.y *= p.jumpCut;
      j.held = held;
    }
  }),

  moveAndCollide: system(
    { tag: ref("component"), hazardEvent: opt(emits()), fallEvent: opt(emits()), landEvent: opt(emits()) },
    "solid 타일과 충돌하며 이동, onGround 갱신. hazard 타일 닿으면 hazardEvent, 월드 아래로 떨어지면 fallEvent, 세게 착지하면 landEvent. 이 태그는 move 에서 exceptTag 로 빼야 함",
    (ctx, p) => {
    const def = ctx.def;
    const ts = def.tilemap?.tileSize ?? 1;
    for (const e of ctx.query(p.tag)) {
      const wasGround = !!e.onGround;
      const fallSpeed = e.vel.y;
      e.onGround = false;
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
          if (axis === "y" && d > 0) e.onGround = true;
          e.vel[axis] = 0;
        }
      }
      e.pos.x = Math.min(def.world.width - e.size.x / 2, Math.max(e.size.x / 2, e.pos.x));
      if (p.landEvent && !wasGround && e.onGround && fallSpeed > 200) ctx.emit(p.landEvent, e.id);
      if (p.hazardEvent && overlappingTiles(def, e).some(([tx, ty]) => tileAt(def, tx, ty).hazard)) ctx.emit(p.hazardEvent, e.id);
      if (p.fallEvent && e.pos.y - e.size.y / 2 > def.world.height) ctx.emit(p.fallEvent, e.id);
    }
  }),

  winWhen: system({ var: ref("var"), gte: num() }, "vars[var] >= gte 이면 승리 (씬에 onWin 이 있으면 그 씬으로 전환)", (ctx, p) => {
    if ((ctx.state.vars[p.var] ?? 0) >= p.gte) ctx.state.status = "won";
  }),

  animate: system(
    { tag: ref("component"), idle: ref("picture"), run: opt(ref("picture")), jump: opt(ref("picture")), fall: opt(ref("picture")), minSpeed: opt(num(), 1) },
    "움직임에 따라 sprite 를 애니메이션/스프라이트 이름으로 바꿈, facing 갱신(좌우 반전). 이동 시스템 뒤에 둔다",
    (ctx, p) => {
    const min = p.minSpeed;
    for (const e of ctx.query(p.tag)) {
      if (e.vel.x > min) e.facing = 1;
      else if (e.vel.x < -min) e.facing = -1;
      const air = e.onGround === false;
      const name =
        air && e.vel.y < 0 && p.jump ? p.jump
        : air && e.vel.y > 0 && p.fall ? p.fall
        : Math.abs(e.vel.x) > min && p.run ? p.run
        : p.idle;
      if (e.sprite !== name) {
        e.sprite = name;
        e.animStart = ctx.state.tick;
      }
    }
  }),

  gotoOnAction: system(
    { action: either(ref("action"), arr(ref("action"))), scene: ref("scene"), minTicks: opt(num(), 20) },
    "씬에 들어온 지 minTicks 이후 action 을 누르면 scene 으로 전환 (타이틀/메뉴 화면)",
    (ctx, p) => {
    // minTicks: 이전 씬에서 누르고 있던 키로 바로 넘어가지 않도록 잠깐 무시
    const acts = Array.isArray(p.action) ? p.action : [p.action];
    if (ctx.state.sceneTick >= p.minTicks && acts.some((a) => ctx.input.has(a))) ctx.goto(p.scene);
  }),

  gotoAfter: system({ ticks: num(), scene: ref("scene") }, "씬에 들어온 지 ticks 틱 후 scene 으로 전환 (스플래시/컷신)", (ctx, p) => {
    if (ctx.state.sceneTick >= p.ticks) ctx.goto(p.scene);
  }),

  followPointer: system(
    { tag: ref("component"), speed: num(), action: opt(ref("action")), deadZone: opt(num(), 4) },
    "포인터(마우스/터치) 쪽으로 speed 로 이동. action 이 있으면 누르는 동안만. game.json 에 pointer: true 필요",
    (ctx, p) => {
    const t = ctx.pointer;
    const on = t && (!p.action || ctx.input.has(p.action));
    for (const e of ctx.query(p.tag)) {
      if (!on) continue;
      const dx = t.x - e.pos.x, dy = t.y - e.pos.y;
      const d = Math.hypot(dx, dy);
      const k = d > p.deadZone ? Math.min(p.speed, d / ctx.dt) / d : 0;
      e.vel.x = dx * k;
      e.vel.y = dy * k;
    }
  }),

  patrol: system(
    { tag: ref("component"), speed: num(), turnAtLedge: opt(bool(), true) },
    "좌우 순찰. 벽이나 (바닥 위일 때) 낭떠러지에서 돌아섬. facing 사용. gravity/moveAndCollide 앞에 둔다",
    (ctx, p) => {
    const def = ctx.def;
    for (const e of ctx.query(p.tag)) {
      let dir = e.facing || -1;
      const front = e.pos.x + dir * (e.size.x / 2 + 1);
      const feet = e.pos.y + e.size.y / 2;
      const wall = solidAt(def, front, e.pos.y) || front < 0 || front > def.world.width;
      const ledge = p.turnAtLedge && e.onGround === true && !solidAt(def, front, feet + 2);
      if (wall || ledge) dir = -dir;
      e.facing = dir;
      e.vel.x = dir * p.speed;
    }
  }),

  stomp: system(
    { a: ref("component"), b: ref("component"), stompEvent: emits(), hitEvent: emits(), bounce: num(), skipIf: opt(ref("numberField")) },
    "a 가 떨어지며 b 위를 밟으면 a 를 튕기고 stompEvent(a,b), 아니면 hitEvent(a,b). skipIf: a 의 컴포넌트.필드 > 0 이면 hitEvent 없음 (무적)",
    (ctx, p) => {
    for (const a of ctx.query(p.a)) {
      for (const b of ctx.query(p.b)) {
        if (!overlaps(a, b)) continue;
        // 떨어지는 중이고 지난 틱의 발 위치가 상대 머리 근처보다 위였으면 밟기 (빠르게 떨어져도 놓치지 않게)
        const prevFeet = a.pos.y + a.size.y / 2 - a.vel.y * ctx.dt;
        if (a.vel.y > 0 && prevFeet <= b.pos.y - b.size.y / 2 + 6) {
          a.vel.y = -p.bounce;
          ctx.emit(p.stompEvent, a.id, b.id);
        } else if (!active(a, p.skipIf)) ctx.emit(p.hitEvent, a.id, b.id);
      }
    }
  }),

  countdown: system(
    { tag: ref("component"), field: ref("numberField"), destroyAtZero: opt(bool()), event: opt(emits()) },
    "매 틱 field(컴포넌트.필드) 를 1씩 줄임 (무적 시간·수명). 0 이 되면 event / 제거",
    (ctx, p) => {
    for (const e of ctx.query(p.tag)) {
      const [c, f] = splitField(p.field);
      const comp = Object.hasOwn(e.components, c) ? e.components[c] : undefined;
      const v = Number(comp?.[f] ?? 0);
      if (!comp || v <= 0) continue;
      comp[f] = v - 1;
      if (v - 1 === 0) {
        if (p.event) ctx.emit(p.event, e.id);
        if (p.destroyAtZero) ctx.destroy(e.id);
      }
    }
  }),
};

/** AI가 읽는 시스템 카탈로그 (시스템 정의에서 자동 생성, npm run schema → schema/systems.md) */
export const SYSTEM_DOCS: Record<string, string> = Object.fromEntries(Object.entries(builtinSystems).map(([k, v]) => [k, systemDoc(v)]));
/** Op 목록 한 줄 */
export const OP_DOCS = variantDocs(opParam);

/** schema/systems.md 내용 (npm run schema 가 쓴다. 손으로 고치지 않는다) */
export function systemsMarkdown(): string {
  const lines = Object.entries(builtinSystems).map(([k, v]) => `- **${k}** \`${systemDoc({ ...v, doc: "" }).trim()}\` ${v.doc}`);
  return [
    "# 빌트인 시스템 카탈로그 (자동 생성: npm run schema)",
    "",
    "game.json `systems: [{ use, with }]` 에 순서대로 적는다. 파라미터 표기: `키?` 선택, `=값` 기본값, `:component`·`:field`(\"컴포넌트.필드\", `numberField` 는 숫자 필드)·`:prefab`·`:scene`·`:action`·`:picture`·`:var` 는 그 이름이 실제로 있어야 함(검증됨), `:event` 는 이 시스템이 발생시키는 이벤트. 키 이름과 종류가 같으면 생략(`{scene}` = `scene:scene`). 원본은 src/engine/systems.ts 의 system() 정의.",
    "",
    ...lines,
    "",
    `Op (onEvent·everyTicks 의 do, a/b 는 이벤트의 두 엔티티): ${OP_DOCS}`,
    "",
    `빌트인 컴포넌트 (선언 없이 사용): ${Object.entries(BUILTIN_COMPONENTS).map(([k, c]) => `${k}${JSON.stringify(c.fields)} ${c.doc}`).join(" / ")}`,
    "",
  ].join("\n");
}
