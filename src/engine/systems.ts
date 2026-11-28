// 빌트인 시스템. 각 시스템은 system(파라미터 shape, 설명, run) 으로 정의한다.
// shape 하나가 TS 타입·game.json 검증·SYSTEM_DOCS 를 모두 만든다 (params.ts). 따로 문서를 적지 않는다.
// 저장소는 아키타입 테이블 + 열 배열(ecs.ts). 시스템은 ctx.tables(컴포넌트) 의 열을 행 번호로 순회한다:
//   for (const t of ctx.tables("player")) { const c = core(t); for (let r = 0; r < t.ids.length; r++) c.x[r] += c.vx[r] * ctx.dt; }
// 생성·삭제·컴포넌트 추가는 시스템이 끝난 뒤 반영된다 (ctx.spawn/destroy/addComponent/setField).
import { cond, evalCond, evalExpr, expr, EXPR_DOCS, type Cond, type Expr } from "./expr.ts";
import { arr, bool, either, emits, lazy, num, obj, oneOf, opt, pair, ref, scalar, system, systemDoc, variant, variantDocs, type Param, type Shape } from "./params.ts";
import { BUILTIN_COMPONENTS } from "./components.ts";
import { core, fieldCol, numCol, type CoreCols } from "./ecs.ts";
import { resolvePrefab } from "./prefabs.ts";
import { overlappingTiles, solidAt, tileAt } from "./tilemap.ts";
import type { Ctx, Scalar, Status, SystemRegistry } from "./types.ts";

/** 두 행이 겹치는가. 원끼리는 정확히, 그 외에는 중심 기준 AABB 로 근사 */
function overlaps(a: CoreCols, i: number, b: CoreCols, j: number) {
  if (a.shape[i] === "circle" && b.shape[j] === "circle") {
    const r = (a.w[i] + b.w[j]) / 2;
    return (a.x[i] - b.x[j]) ** 2 + (a.y[i] - b.y[j]) ** 2 < r * r;
  }
  return Math.abs(a.x[i] - b.x[j]) * 2 < a.w[i] + b.w[j] && Math.abs(a.y[i] - b.y[j]) * 2 < a.h[i] + b.h[j];
}

const target = oneOf(["a", "b"] as const);
const vecExpr = obj({ x: opt(expr()), y: opt(expr()) });

/** Op: onEvent / everyTicks 의 do 에 들어가는 명령. a/b 는 이벤트의 두 엔티티. 값 자리에는 수식(Expr)을 쓸 수 있다 */
export type Op =
  | { op: "destroy"; target: "a" | "b" }
  | { op: "addVar"; var: string; value: Expr }
  | { op: "setVar"; var: string; value: Expr }
  | { op: "max"; var: string; from: string }
  | { op: "setStatus"; value: Status }
  | { op: "spawn"; prefab: string; at?: "a" | "b"; pos?: { x?: Expr; y?: Expr }; vel?: { x?: Expr; y?: Expr } }
  | { op: "goto"; scene: string }
  | { op: "restart" }
  | { op: "setField"; target: "a" | "b"; field: string; value: Scalar | Expr }
  | { op: "if"; cond: Cond; then: Op[]; else?: Op[] };

const ops: Param<Op[]> = arr(lazy(() => opParam, "Op"));
export const opParam: Param<Op> & { cases: Record<string, Shape> } = variant("Op", "op", {
  destroy: { target },
  addVar: { var: ref("var"), value: expr() },
  setVar: { var: ref("var"), value: expr() },
  max: { var: ref("var"), from: ref("var") },
  setStatus: { value: oneOf(["playing", "won", "lost"] as const) },
  spawn: { prefab: ref("prefab"), at: opt(target), pos: opt(vecExpr), vel: opt(vecExpr) },
  goto: { scene: ref("scene") },
  restart: {},
  setField: { target, field: ref("field"), value: either(scalar(), expr()) },
  if: { cond: cond(), then: ops, else: opt(ops) },
});

/** 무한/NaN 은 0 (State 를 JSON 으로 저장·해시할 수 있게) */
const fin = (v: number) => (Number.isFinite(v) ? v : 0);

function runOps(ctx: Ctx, ops: Op[], a?: number, b?: number) {
  const ev = (e: Expr) => evalExpr(ctx, e, a, b);
  for (const o of ops) {
    if (o.op === "destroy") {
      const id = o.target === "a" ? a : b;
      if (id !== undefined) ctx.destroy(id);
    } else if (o.op === "addVar") ctx.state.vars[o.var] = fin((ctx.state.vars[o.var] ?? 0) + ev(o.value));
    else if (o.op === "setStatus") ctx.state.status = o.value;
    else if (o.op === "spawn") {
      const id = o.at === "a" ? a : o.at === "b" ? b : undefined;
      const src = id !== undefined ? ctx.get(id) : undefined;
      const pos = { ...src?.pos, ...(o.pos?.x !== undefined ? { x: ev(o.pos.x) } : {}), ...(o.pos?.y !== undefined ? { y: ev(o.pos.y) } : {}) };
      const vel = { ...(o.vel?.x !== undefined ? { x: ev(o.vel.x) } : {}), ...(o.vel?.y !== undefined ? { y: ev(o.vel.y) } : {}) };
      ctx.spawn(o.prefab, { pos, ...(o.vel ? { vel } : {}), ...(src ? { facing: src.facing ?? 1 } : {}) });
    } else if (o.op === "setVar") ctx.state.vars[o.var] = ev(o.value);
    else if (o.op === "max") ctx.state.vars[o.var] = Math.max(ctx.state.vars[o.var] ?? 0, ctx.state.vars[o.from] ?? 0);
    else if (o.op === "goto") ctx.goto(o.scene);
    else if (o.op === "restart") ctx.goto(ctx.state.scene);
    else if (o.op === "setField") {
      const id = o.target === "a" ? a : b;
      const v = typeof o.value === "object" ? ev(o.value) : o.value;
      if (id !== undefined) ctx.setField(id, o.field, v); // 컴포넌트가 없으면 기본값으로 붙인다
    } else if (o.op === "if") runOps(ctx, evalCond(ctx, o.cond, a, b) ? o.then : (o.else ?? []), a, b);
  }
}

export const builtinSystems: SystemRegistry = {
  controlVelocity: system({ tag: ref("component"), speed: num() }, "액션 left/right/up/down 으로 tag 엔티티 속도 설정", (ctx, p) => {
    const i = ctx.input;
    const vx = ((i.has("right") ? 1 : 0) - (i.has("left") ? 1 : 0)) * p.speed;
    const vy = ((i.has("down") ? 1 : 0) - (i.has("up") ? 1 : 0)) * p.speed;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        c.vx[r] = vx;
        c.vy[r] = vy;
      }
    }
  }),

  move: system({ tag: opt(ref("component")), exceptTag: opt(ref("component")) }, "엔티티 pos += vel*dt (타일 충돌 없음)", (ctx, p) => {
    const dt = ctx.dt;
    for (const t of p.tag ? ctx.tables(p.tag) : ctx.tables()) {
      if (p.exceptTag && t.components.includes(p.exceptTag)) continue;
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        c.x[r] += c.vx[r] * dt;
        c.y[r] += c.vy[r] * dt;
      }
    }
  }),

  clampToWorld: system({ tag: ref("component") }, "tag 컴포넌트 엔티티를 월드 안에 가둠", (ctx, p) => {
    const { width, height } = ctx.def.world;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        c.x[r] = Math.min(width - c.w[r] / 2, Math.max(c.w[r] / 2, c.x[r]));
        c.y[r] = Math.min(height - c.h[r] / 2, Math.max(c.h[r] / 2, c.y[r]));
      }
    }
  }),

  despawnOutside: system({ tag: ref("component"), margin: opt(num(), 32), event: opt(emits()) }, "월드 밖으로 나간 엔티티 제거 (+이벤트)", (ctx, p) => {
    const m = p.margin;
    const { width, height } = ctx.def.world;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        if (c.x[r] < -m || c.y[r] < -m || c.x[r] > width + m || c.y[r] > height + m) {
          ctx.destroy(t.ids[r]);
          if (p.event) ctx.emit(p.event, t.ids[r]);
        }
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
      const w = resolvePrefab(ctx.def, name)?.size?.x ?? 16;
      // 난수 순서: x → speedY → speedX (리플레이 호환)
      const x = ctx.rng.range(w / 2, ctx.def.world.width - w / 2);
      const vy = p.speedY ? ctx.rng.range(p.speedY[0], p.speedY[1]) : undefined;
      const vx = p.speedX ? ctx.rng.range(p.speedX[0], p.speedX[1]) : undefined;
      ctx.spawn(name, { pos: { x, y: p.y ?? -w }, vel: { ...(vx !== undefined ? { x: vx } : {}), ...(vy !== undefined ? { y: vy } : {}) } });
    },
  ),

  collide: system(
    { a: ref("component"), b: ref("component"), event: emits(), skipIf: opt(ref("numberField")) },
    "컴포넌트 a·b 를 가진 엔티티가 겹치면 event(a.id, b.id). skipIf: a 의 컴포넌트.필드 > 0 이면 무시 (무적 시간)",
    (ctx, p) => {
      // 이벤트 순서가 Op 결과를 바꾸므로 엔티티 번호 순서로 짝을 맞춘다
      const bs = ctx.rows(p.b);
      for (const { t: ta, row: i } of ctx.rows(p.a)) {
        if (p.skipIf && (numCol(ta, p.skipIf)?.[i] ?? 0) > 0) continue;
        const ca = core(ta);
        for (const { t: tb, row: j } of bs) if (ta.ids[i] !== tb.ids[j] && overlaps(ca, i, core(tb), j)) ctx.emit(p.event, ta.ids[i], tb.ids[j]);
      }
    },
  ),

  onEvent: system({ event: ref("event"), do: ops }, "이벤트마다 Op 실행", (ctx, p) => {
    for (const ev of [...ctx.state.events]) if (ev.type === p.event) runOps(ctx, p.do, ev.a, ev.b);
  }),

  everyTicks: system({ every: num(), do: ops }, "N틱마다 Op 실행", (ctx, p) => {
    if (ctx.state.tick % p.every === p.every - 1) runOps(ctx, p.do);
  }),

  loseWhen: system({ var: ref("var"), lte: num(), unlessTag: opt(ref("component")) }, "vars[var] <= lte 이면 패배. unlessTag 엔티티가 남아 있으면 기다림 (사망 연출)", (ctx, p) => {
    if (p.unlessTag && ctx.tables(p.unlessTag).some((t) => t.ids.some((id) => ctx.alive(id)))) return; // 사망 연출이 끝날 때까지 대기
    if ((ctx.state.vars[p.var] ?? 0) <= p.lte) ctx.state.status = "lost";
  }),

  gravity: system({ tag: ref("component"), g: num(), maxFall: opt(num()) }, "아래로 가속 (px/s²)", (ctx, p) => {
    const max = p.maxFall ?? Infinity;
    const dv = p.g * ctx.dt;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) c.vy[r] = Math.min(max, c.vy[r] + dv);
    }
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
      const dir = (i.has("right") ? 1 : 0) - (i.has("left") ? 1 : 0);
      const target = dir * p.speed;
      const init = BUILTIN_COMPONENTS.jumper.fields;
      for (const t of ctx.tables(p.tag)) {
        const c = core(t);
        // 내부 상태는 빌트인 컴포넌트 jumper. 없으면 기본값으로 계산하고 붙인다
        const coyoteCol = numCol(t, "jumper.coyote");
        const bufCol = numCol(t, "jumper.jumpBuf");
        const heldCol = t.cols["jumper.held"] as boolean[] | undefined;
        for (let r = 0; r < t.ids.length; r++) {
          const ground = !!c.onGround[r];
          if (p.accel) {
            // 가속/감속: 목표 속도로 서서히. 공중에서는 airControl 배율
            const rate = (dir ? p.accel : (p.decel ?? p.accel)) * (ground ? 1 : p.airControl) * ctx.dt;
            const dv = target - c.vx[r];
            c.vx[r] += Math.abs(dv) <= rate ? dv : Math.sign(dv) * rate;
          } else c.vx[r] = target;
          // 코요테 타임(발판을 막 벗어나도 잠깐 점프 가능) + 점프 버퍼(착지 직전 입력 기억)
          const wasHeld = heldCol ? heldCol[r] : Boolean(init.held);
          let coyote = ground ? p.coyoteTicks : Math.max(0, (coyoteCol ? coyoteCol[r] : Number(init.coyote)) - 1);
          let buf = held && !wasHeld ? p.bufferTicks : Math.max(0, (bufCol ? bufCol[r] : Number(init.jumpBuf)) - 1);
          if (buf > 0 && coyote > 0) {
            c.vy[r] = -p.jump;
            c.onGround[r] = false;
            coyote = 0;
            buf = 0;
            ctx.emit("jump", t.ids[r]);
          }
          // 가변 점프: 올라가는 중에 버튼을 떼면 속도를 줄인다
          if (!held && wasHeld && c.vy[r] < 0 && p.jumpCut !== undefined) c.vy[r] *= p.jumpCut;
          if (coyoteCol && bufCol && heldCol) {
            coyoteCol[r] = coyote;
            bufCol[r] = buf;
            heldCol[r] = held;
          } else ctx.addComponent(t.ids[r], "jumper", { coyote, jumpBuf: buf, held });
        }
      }
    },
  ),

  moveAndCollide: system(
    { tag: ref("component"), hazardEvent: opt(emits()), fallEvent: opt(emits()), landEvent: opt(emits()) },
    "solid 타일과 충돌하며 이동, onGround 갱신. hazard 타일 닿으면 hazardEvent, 월드 아래로 떨어지면 fallEvent, 세게 착지하면 landEvent. 이 태그는 move 에서 exceptTag 로 빼야 함",
    (ctx, p) => {
      const def = ctx.def;
      const ts = def.tilemap?.tileSize ?? 1;
      for (const t of ctx.tables(p.tag)) {
        const c = core(t);
        for (let r = 0; r < t.ids.length; r++) {
          const id = t.ids[r];
          const wasGround = !!c.onGround[r];
          const fallSpeed = c.vy[r];
          let ground = false;
          const pos = { x: c.x[r], y: c.y[r] };
          const vel = { x: c.vx[r], y: c.vy[r] };
          const size = { x: c.w[r], y: c.h[r] };
          // 축 분리 이동: x 먼저, 그다음 y. 겹친 solid 타일 경계로 밀어낸다.
          for (const axis of ["x", "y"] as const) {
            const d = vel[axis] * ctx.dt;
            if (!d) continue;
            pos[axis] += d;
            const half = size[axis] / 2;
            for (const [tx, ty] of overlappingTiles(def, pos, size)) {
              if (!tileAt(def, tx, ty).solid) continue;
              const k = axis === "x" ? tx : ty;
              if (d > 0) pos[axis] = Math.min(pos[axis], k * ts - half);
              else pos[axis] = Math.max(pos[axis], (k + 1) * ts + half);
              if (axis === "y" && d > 0) ground = true;
              vel[axis] = 0;
            }
          }
          pos.x = Math.min(def.world.width - size.x / 2, Math.max(size.x / 2, pos.x));
          c.x[r] = pos.x;
          c.y[r] = pos.y;
          c.vx[r] = vel.x;
          c.vy[r] = vel.y;
          c.onGround[r] = ground;
          if (p.landEvent && !wasGround && ground && fallSpeed > 200) ctx.emit(p.landEvent, id);
          if (p.hazardEvent && overlappingTiles(def, pos, size).some(([tx, ty]) => tileAt(def, tx, ty).hazard)) ctx.emit(p.hazardEvent, id);
          if (p.fallEvent && pos.y - size.y / 2 > def.world.height) ctx.emit(p.fallEvent, id);
        }
      }
    },
  ),

  winWhen: system({ var: ref("var"), gte: num() }, "vars[var] >= gte 이면 승리 (씬에 onWin 이 있으면 그 씬으로 전환)", (ctx, p) => {
    if ((ctx.state.vars[p.var] ?? 0) >= p.gte) ctx.state.status = "won";
  }),

  animate: system(
    { tag: ref("component"), idle: ref("picture"), run: opt(ref("picture")), jump: opt(ref("picture")), fall: opt(ref("picture")), minSpeed: opt(num(), 1) },
    "움직임에 따라 sprite 를 애니메이션/스프라이트 이름으로 바꿈, facing 갱신(좌우 반전). 이동 시스템 뒤에 둔다",
    (ctx, p) => {
      const min = p.minSpeed;
      for (const t of ctx.tables(p.tag)) {
        const c = core(t);
        for (let r = 0; r < t.ids.length; r++) {
          const vx = c.vx[r], vy = c.vy[r];
          if (vx > min) c.facing[r] = 1;
          else if (vx < -min) c.facing[r] = -1;
          const air = c.onGround[r] === false;
          const name =
            air && vy < 0 && p.jump ? p.jump
            : air && vy > 0 && p.fall ? p.fall
            : Math.abs(vx) > min && p.run ? p.run
            : p.idle;
          if (c.sprite[r] !== name) {
            c.sprite[r] = name;
            c.animStart[r] = ctx.state.tick;
          }
        }
      }
    },
  ),

  gotoOnAction: system(
    { action: either(ref("action"), arr(ref("action"))), scene: ref("scene"), minTicks: opt(num(), 20) },
    "씬에 들어온 지 minTicks 이후 action 을 누르면 scene 으로 전환 (타이틀/메뉴 화면)",
    (ctx, p) => {
      // minTicks: 이전 씬에서 누르고 있던 키로 바로 넘어가지 않도록 잠깐 무시
      const acts = Array.isArray(p.action) ? p.action : [p.action];
      if (ctx.state.sceneTick >= p.minTicks && acts.some((a) => ctx.input.has(a))) ctx.goto(p.scene);
    },
  ),

  gotoAfter: system({ ticks: num(), scene: ref("scene") }, "씬에 들어온 지 ticks 틱 후 scene 으로 전환 (스플래시/컷신)", (ctx, p) => {
    if (ctx.state.sceneTick >= p.ticks) ctx.goto(p.scene);
  }),

  followPointer: system(
    { tag: ref("component"), speed: num(), action: opt(ref("action")), deadZone: opt(num(), 4) },
    "포인터(마우스/터치) 쪽으로 speed 로 이동. action 이 있으면 누르는 동안만. game.json 에 pointer: true 필요",
    (ctx, p) => {
      const pt = ctx.pointer;
      if (!pt || (p.action && !ctx.input.has(p.action))) return;
      for (const t of ctx.tables(p.tag)) {
        const c = core(t);
        for (let r = 0; r < t.ids.length; r++) {
          const dx = pt.x - c.x[r], dy = pt.y - c.y[r];
          const d = Math.hypot(dx, dy);
          const k = d > p.deadZone ? Math.min(p.speed, d / ctx.dt) / d : 0;
          c.vx[r] = dx * k;
          c.vy[r] = dy * k;
        }
      }
    },
  ),

  patrol: system(
    { tag: ref("component"), speed: num(), turnAtLedge: opt(bool(), true) },
    "좌우 순찰. 벽이나 (바닥 위일 때) 낭떠러지에서 돌아섬. facing 사용. gravity/moveAndCollide 앞에 둔다",
    (ctx, p) => {
      const def = ctx.def;
      for (const t of ctx.tables(p.tag)) {
        const c = core(t);
        for (let r = 0; r < t.ids.length; r++) {
          let dir = c.facing[r] || -1;
          const front = c.x[r] + dir * (c.w[r] / 2 + 1);
          const feet = c.y[r] + c.h[r] / 2;
          const wall = solidAt(def, front, c.y[r]) || front < 0 || front > def.world.width;
          const ledge = p.turnAtLedge && c.onGround[r] === true && !solidAt(def, front, feet + 2);
          if (wall || ledge) dir = -dir;
          c.facing[r] = dir;
          c.vx[r] = dir * p.speed;
        }
      }
    },
  ),

  stomp: system(
    { a: ref("component"), b: ref("component"), stompEvent: emits(), hitEvent: emits(), bounce: num(), skipIf: opt(ref("numberField")) },
    "a 가 떨어지며 b 위를 밟으면 a 를 튕기고 stompEvent(a,b), 아니면 hitEvent(a,b). skipIf: a 의 컴포넌트.필드 > 0 이면 hitEvent 없음 (무적)",
    (ctx, p) => {
      // 첫 번째로 밟힌 상대만 밟기가 되므로 엔티티 번호 순서로 짝을 맞춘다
      const bs = ctx.rows(p.b);
      for (const { t: ta, row: i } of ctx.rows(p.a)) {
        const a = core(ta);
        const invincible = p.skipIf !== undefined && (numCol(ta, p.skipIf)?.[i] ?? 0) > 0;
        for (const { t: tb, row: j } of bs) {
          const b = core(tb);
          if (!overlaps(a, i, b, j)) continue;
          // 떨어지는 중이고 지난 틱의 발 위치가 상대 머리 근처보다 위였으면 밟기 (빠르게 떨어져도 놓치지 않게)
          const prevFeet = a.y[i] + a.h[i] / 2 - a.vy[i] * ctx.dt;
          if (a.vy[i] > 0 && prevFeet <= b.y[j] - b.h[j] / 2 + 6) {
            a.vy[i] = -p.bounce;
            ctx.emit(p.stompEvent, ta.ids[i], tb.ids[j]);
          } else if (!invincible) ctx.emit(p.hitEvent, ta.ids[i], tb.ids[j]);
        }
      }
    },
  ),

  followParent: system(
    { orphan: opt(oneOf(["destroy", "keep"] as const), "destroy") },
    "parent 컴포넌트(id, ox, oy, flip)를 가진 엔티티를 부모 위치 + 오프셋에 두고 부모 속도를 따라감. flip 이면 부모 facing 이 -1 일 때 ox 를 뒤집고 facing 도 따라감. 부모가 사라지면 orphan=destroy 면 함께 삭제. 이동·충돌 시스템 뒤에 둔다. 부모 번호가 자식보다 크면(실행 중에 parent.id 를 바꾼 경우) 한 틱 늦게 따라감",
    (ctx, p) => {
      // 번호 순: 부모(작은 번호)가 자식보다 먼저 갱신되어 손자까지 한 틱에 따라간다
      for (const { t, row } of ctx.rows("parent")) {
        const id = t.ids[row];
        if (!ctx.alive(id)) continue;
        const pid = numCol(t, "parent.id")![row];
        const at = ctx.locate(pid);
        if (!at) {
          if (!ctx.alive(pid) && p.orphan === "destroy") ctx.destroy(id);
          continue; // 부모가 아직 생성 대기 중이면 다음 틱에
        }
        const pc = core(at.t), c = core(t);
        const pf = pc.facing[at.row];
        const flip = fieldCol(t, "parent.flip")![row] === true;
        const f = flip ? (pf ?? 1) : 1;
        c.x[row] = pc.x[at.row] + numCol(t, "parent.ox")![row] * f;
        c.y[row] = pc.y[at.row] + numCol(t, "parent.oy")![row];
        c.vx[row] = pc.vx[at.row];
        c.vy[row] = pc.vy[at.row];
        if (flip && pf !== null) c.facing[row] = pf;
      }
    },
  ),

  countdown: system(
    { tag: ref("component"), field: ref("numberField"), destroyAtZero: opt(bool()), event: opt(emits()) },
    "매 틱 field(컴포넌트.필드) 를 1씩 줄임 (무적 시간·수명). 0 이 되면 event / 제거",
    (ctx, p) => {
      for (const t of ctx.tables(p.tag)) {
        const col = numCol(t, p.field);
        if (!col) continue;
        for (let r = 0; r < t.ids.length; r++) {
          const v = col[r];
          if (v <= 0) continue;
          col[r] = v - 1;
          if (v - 1 === 0) {
            if (p.event) ctx.emit(p.event, t.ids[r]);
            if (p.destroyAtZero) ctx.destroy(t.ids[r]);
          }
        }
      }
    },
  ),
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
    `Op (onEvent·everyTicks 의 do, a/b 는 이벤트의 두 엔티티, 값 자리에 Expr): ${OP_DOCS}`,
    "",
    EXPR_DOCS,
    "",
    `빌트인 컴포넌트 (선언 없이 사용): ${Object.entries(BUILTIN_COMPONENTS).map(([k, c]) => `${k}${JSON.stringify(c.fields)} ${c.doc}`).join(" / ")}`,
    "",
  ].join("\n");
}
