// 빌트인 시스템. 각 시스템은 system(파라미터 shape, 설명, run) 으로 정의한다.
// shape 하나가 TS 타입·game.json 검증·schema/systems.md 를 모두 만든다 (params.ts). 따로 문서를 적지 않는다.
// 저장소는 아키타입 테이블 + 열 배열(ecs.ts). 시스템은 ctx.tables(컴포넌트) 의 열을 행 번호로 순회한다:
//   for (const t of ctx.tables("player")) { const c = core(t); for (let r = 0; r < t.ids.length; r++) c.x[r] += c.vx[r] * ctx.dt; }
// 생성·삭제·컴포넌트 추가는 시스템이 끝난 뒤 반영된다 (ctx.spawn/destroy/addComponent/setField).
import { arr, bool, CHILDREN_TAG, dict, either, emits, num, oneOf, opt, ref, stageOf, system, tags } from "./params.ts";
import { visibleSize } from "./camera.ts";
import { angleOf, isoProject } from "./math.ts";
import { splitField } from "./components.ts";
import { core, fieldCol, numCol, type CoreCols } from "./ecs.ts";
import { forEachCandidate } from "./spatial.ts";
import { obstacleField } from "./obstacle.ts";
import { overlappingTiles, platformTiles, slopeStep, slopeSurface, STAND_EPS, tileAt, type PlatformTop } from "./tilemap.ts";
import { dialogueSystems } from "./dialogue.ts";
import { listSystems } from "./list.ts";
import { uiSystems } from "./ui.ts";
import { tweenSystems } from "./tween.ts";
import { spaceSystems } from "./space.ts";
import { heightProblem } from "./prefabs.ts";
import type { SystemRegistry } from "./types.ts";

/** 두 행이 겹치는가 (원·사각 모든 조합 정확히, 원은 w 가 지름).
 *  dt 를 주면 이번 틱 이동 경로(pos - vel*dt → pos)를 쓸어 본다: 서로에 대한 이동을 두 물체 중 가장 작은 변의 반보다 짧은 조각으로 나눠
 *  조각 끝마다 판정한다 (빠른 총알이 얇은 상대를 건너뛰지 않게). 지난 틱 끝 위치는 지난 틱에 봤으니 다시 보지 않는다 */
export function overlaps(a: CoreCols, i: number, b: CoreCols, j: number, dt = 0) {
  const dx = a.x[i] - b.x[j], dy = a.y[i] - b.y[j]; // 지금 b 에 대한 a 의 위치
  const mx = (a.vx[i] - b.vx[j]) * dt, my = (a.vy[i] - b.vy[j]) * dt; // 이번 틱에 b 에 대해 a 가 움직인 거리
  const steps = Math.ceil(Math.max(Math.abs(mx), Math.abs(my)) / (Math.min(a.w[i], a.h[i], b.w[j], b.h[j]) / 2));
  const n = steps > 1 && Number.isFinite(steps) ? steps : 1; // 크기 0·무한 속도면 지금 위치만
  for (let k = 1; k <= n; k++) {
    const back = (n - k) / n; // 0 이면 지금 위치
    if (shapesOverlap(a, i, b, j, dx - mx * back, dy - my * back)) return true;
  }
  return false;
}

/** a 중심이 b 중심에서 (dx, dy) 떨어져 있을 때 겹치는가 */
function shapesOverlap(a: CoreCols, i: number, b: CoreCols, j: number, dx: number, dy: number) {
  const ac = a.shape[i] === "circle", bc = b.shape[j] === "circle";
  if (ac && bc) {
    const r = (a.w[i] + b.w[j]) / 2;
    return dx * dx + dy * dy < r * r;
  }
  if (!ac && !bc) return Math.abs(dx) * 2 < a.w[i] + b.w[j] && Math.abs(dy) * 2 < a.h[i] + b.h[j];
  // 원-사각: 사각형에서 원 중심에 가장 가까운 점까지 거리가 반지름보다 짧거나, 원 중심이 사각형 안
  const [r, hw, hh] = ac ? [a.w[i] / 2, b.w[j] / 2, b.h[j] / 2] : [b.w[j] / 2, a.w[i] / 2, a.h[i] / 2];
  const ex = Math.max(0, Math.abs(dx) - hw), ey = Math.max(0, Math.abs(dy) - hh);
  return ex * ex + ey * ey < r * r || (ex === 0 && ey === 0 && Math.abs(dx) < hw && Math.abs(dy) < hh);
}

export const builtinSystems: SystemRegistry = {
  move: system(
    { tag: opt(tags()) },
    "엔티티 pos += vel*dt (타일 충돌 없음). tag 가 없으면 모든 엔티티. moveAndCollide 가 움직이는 엔티티는 고르지 않는다 (검증기가 막는다)",
    (ctx, p) => {
      const dt = ctx.dt;
      for (const t of p.tag ? ctx.tables(p.tag) : ctx.tables()) {
        const c = core(t);
        for (let r = 0; r < t.ids.length; r++) {
          c.x[r] += c.vx[r] * dt;
          c.y[r] += c.vy[r] * dt;
        }
      }
    },
    { stages: stageOf("move") },
  ),

  clampToWorld: system(
    { tag: tags(), sides: opt(arr(oneOf(["left", "right", "top", "bottom"] as const))), bounce: opt(bool()), event: opt(emits()) },
    "tag 엔티티를 월드 안에 가둠 (sides 만, 기본 네 변). bounce 면 닿은 변에서 안쪽으로 튕김. 닿으면 event",
    (ctx, p) => {
      const { width, height } = ctx.def.world;
      const on = (s: "left" | "right" | "top" | "bottom") => !p.sides || p.sides.includes(s);
      for (const t of ctx.tables(p.tag)) {
        const c = core(t);
        for (let r = 0; r < t.ids.length; r++) {
          const hw = c.w[r] / 2, hh = c.h[r] / 2;
          let hit = false;
          // 축마다 한 변만: 월드보다 커도 한쪽으로 정한다
          if (on("left") && c.x[r] - hw < 0) [c.x[r], c.vx[r], hit] = [hw, p.bounce ? Math.abs(c.vx[r]) : c.vx[r], true];
          else if (on("right") && c.x[r] + hw > width) [c.x[r], c.vx[r], hit] = [width - hw, p.bounce ? -Math.abs(c.vx[r]) : c.vx[r], true];
          if (on("top") && c.y[r] - hh < 0) [c.y[r], c.vy[r], hit] = [hh, p.bounce ? Math.abs(c.vy[r]) : c.vy[r], true];
          else if (on("bottom") && c.y[r] + hh > height) [c.y[r], c.vy[r], hit] = [height - hh, p.bounce ? -Math.abs(c.vy[r]) : c.vy[r], true];
          if (hit && p.event) ctx.emit(p.event, t.ids[r]);
        }
      }
    },
    { stages: stageOf("place") },
  ),

  outside: system(
    { tag: tags(), sides: opt(arr(oneOf(["left", "right", "top", "bottom"] as const))), margin: opt(num(), 32), bounds: opt(oneOf(["world", "view"]), "world"), event: opt(emits()), destroy: opt(bool()) },
    "중심이 월드 밖(bounds: view 면 지금 화면 state.camera 밖)으로 margin 넘게 나가 있는 tag 엔티티마다 매 틱 event, destroy 면 제거 (둘 중 하나 이상). sides 를 주면 그 변으로 나간 것만 (예: 낙사는 bottom)",
    (ctx, p) => {
      const m = p.margin;
      // 남길 영역 [x0, x1] × [y0, y1]
      let [x0, y0, x1, y1] = [0, 0, ctx.def.world.width, ctx.def.world.height];
      if (p.bounds === "view") {
        const cam = ctx.game.camera;
        const view = visibleSize(ctx.def, cam.zoom);
        [x0, y0, x1, y1] = [cam.x, cam.y, cam.x + view.width, cam.y + view.height];
      }
      const on = (s: "left" | "right" | "top" | "bottom") => !p.sides || p.sides.includes(s);
      const iso = p.bounds === "view" ? ctx.def.camera?.iso : undefined; // 아이소 화면은 투영한 자리로 잰다 (state.camera 가 투영 평면 좌표)
      for (const t of ctx.tables(p.tag)) {
        const c = core(t);
        for (let r = 0; r < t.ids.length; r++) {
          const { x, y } = iso ? isoProject(iso, c.x[r], c.y[r]) : { x: c.x[r], y: c.y[r] };
          if ((on("left") && x < x0 - m) || (on("top") && y < y0 - m) || (on("right") && x > x1 + m) || (on("bottom") && y > y1 + m)) {
            if (p.destroy) ctx.destroy(t.ids[r]);
            if (p.event) ctx.emit(p.event, t.ids[r]);
          }
        }
      }
    },
    {
      stages: stageOf("sense"),
      check: (p) =>
        p.event === undefined && p.destroy !== true ? "event 나 destroy: true 중 하나 이상이 필요"
        : Array.isArray(p.sides) && !p.sides.length ? "sides 가 비어 있다 (네 변 모두면 sides 를 뺀다)"
        : undefined,
    },
  ),

  touchHazard: system({ tag: tags(), event: emits() }, "hazard 타일에 닿아 있는 tag 엔티티마다 매 틱 event", (ctx, p) => {
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        if (overlappingTiles(ctx.def, { x: c.x[r], y: c.y[r] }, { x: c.w[r], y: c.h[r] }).some(([tx, ty]) => tileAt(ctx.def, tx, ty).hazard)) ctx.emit(p.event, t.ids[r]);
      }
    }
  }, { stages: stageOf("sense") }),

  overlap: system(
    { a: ref("component"), b: ref("component"), event: opt(emits()), enterEvent: opt(emits()), exitEvent: opt(emits()) },
    "컴포넌트 a·b 를 가진 엔티티가 겹치면 매 틱 event(a.id, b.id), 겹치기 시작한 틱에 enterEvent, 지난 틱에 겹쳤는데 이번 틱에 떨어졌거나 한쪽이 사라졌으면 exitEvent (셋 중 하나 이상. 지난 틱 쌍은 state.touching 에 JSON 으로, 씬에 들어가면 비운다). 원·사각 조합은 정확히 판정하고, 이번 틱 이동 경로(pos - vel*dt → pos)를 쓸어 보므로 빠른 총알도 얇은 상대를 건너뛰지 않는다 (vel 을 이번 틱 실제 이동으로 본다). 둘 다 height 가 있으면 높이도 겹쳐야 한다 (3D). 무적 같은 거르기는 이벤트를 받는 쪽(hurt·게임 규칙)이 한다",
    (ctx, p) => {
      // 이벤트 순서가 반응 결과를 바꾸므로 엔티티 번호 순서로 짝을 맞춘다
      const bs = ctx.rows(p.b);
      const as = ctx.rows(p.a);
      // 공간 해시로 후보만 비교 (순서는 모든 쌍 비교와 같다)
      const key = p.enterEvent || p.exitEvent ? `${p.a}>${p.b}>${p.event ?? ""}>${p.enterEvent ?? ""}>${p.exitEvent ?? ""}` : undefined;
      const before = new Set<string>();
      const was = key ? (ctx.game.touching[key] ?? []) : [];
      for (let i = 0; i < was.length; i += 2) before.add(`${was[i]},${was[i + 1]}`);
      const now: number[] = [];
      forEachCandidate(as, bs, ({ t: ta, row: i }, k) => {
        const { t: tb, row: j } = bs[k];
        const a = ta.ids[i], b = tb.ids[j];
        if (a === b || !overlaps(core(ta), i, core(tb), j, ctx.dt)) return;
        // 둘 다 height 가 있으면 높이 구간(z ~ z + tall)도 겹쳐야 한다 (뛰어넘으면 닿지 않는다)
        const az = numCol(ta, "height.z"), bz = numCol(tb, "height.z");
        if (az && bz && (az[i] > bz[j] + (numCol(tb, "height.tall")?.[j] ?? 0) || bz[j] > az[i] + (numCol(ta, "height.tall")?.[i] ?? 0))) return;
        if (p.event) ctx.emit(p.event, a, b);
        if (!key) return;
        now.push(a, b);
        if (!before.delete(`${a},${b}`) && p.enterEvent) ctx.emit(p.enterEvent, a, b);
      }, ctx.dt);
      if (!key) return;
      // 지난 틱 쌍 중 이번에 겹치지 않은 것 (지난 틱 순서대로)
      if (p.exitEvent) for (let i = 0; i < was.length; i += 2) if (before.has(`${was[i]},${was[i + 1]}`)) ctx.emit(p.exitEvent, was[i], was[i + 1]);
      if (now.length) ctx.game.touching[key] = now;
      else delete ctx.game.touching[key];
    },
    { stages: (p) => [{ stage: "sense", tag: [p.a, p.b] }] },
  ),

  gravity: system({ tag: tags(), g: num(), maxFall: opt(num()), axis: opt(oneOf(["y", "z"] as const), "y") }, "아래로 가속 (px/s²). axis z 는 3D (height.vz)", (ctx, p) => {
    const max = p.maxFall ?? Infinity;
    const dv = p.g * ctx.dt;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t), vz = p.axis === "z" ? numCol(t, "height.vz") : undefined;
      if (p.axis === "z") {
        if (vz) for (let r = 0; r < t.ids.length; r++) vz[r] = Math.max(-max, vz[r] - dv);
      } else for (let r = 0; r < t.ids.length; r++) c.vy[r] = Math.min(max, c.vy[r] + dv);
    }
  }, { stages: stageOf("steer"), check: (p, def) => (p.axis === "z" ? heightProblem(def, p.tag, "tag") : undefined) }),

  moveAndCollide: system(
    { tag: tags(), platforms: opt(tags()), obstacles: opt(tags()), pushables: opt(tags()), pushAxes: opt(oneOf(["xy", "x"] as const), "xy"), landEvent: opt(emits()), landSpeed: opt(num(), 200) },
    "solid 타일과 충돌하며 이동, onGround 갱신. slope 타일(45°)은 표면을 따라 오르내린다 (위에서 내려오거나 낮은 쪽에서 올라올 때만 받치고 아래·옆에서는 통과). platforms 엔티티와 platform 타일은 위에서만 밟히는 발판 (아래·옆에서는 통과): 올라탄 엔티티는 발판이 움직인 만큼(vel*dt) 같이 간다 (발판 위로 올렸을 때 solid 와 겹치면 올리지 않는다). obstacles 엔티티는 solid 타일처럼 사방에서 막는다 (w·h 사각형. 위에 서면 onGround, 움직이면 실려 가고, 겹쳐 있으면 밀려난다. tag 와 같은 컴포넌트면 서로 막는다). pushables 는 tag 가 밀 수 있는 obstacles (상자): solid·slope 타일(경사는 오르지 못한다)·월드 좌우 끝·다른 obstacles 에 닿으면 멈추고 미는 쪽도 막힌다 (obstacles 에 없는 tag 엔티티에는 멈추지 않으니 서로 막으려면 tag 도 obstacles 에 적는다). pushAxes x 면 옆으로만 민다 (중력이 있는 게임: 위에 서거나 머리로 받으면 밀리지 않고 막는다). obstacles 는 이 줄보다 먼저 움직여 두지 않아도 된다 (늦게 움직인 것은 다음 틱에 밀어낸다). landSpeed px/s 보다 빠르게 떨어지다 착지하면 landEvent (닿은 타일·낙사는 touchHazard·outside). 같은 엔티티를 move 로도 움직이면 검증기가 거부한다",
    (ctx, p) => {
      const def = ctx.def;
      const dt = ctx.dt;
      const ts = def.tilemap?.tileSize ?? 1;

      // 발판: 이번 틱 위치와 이번 틱 이동량. 지난 틱 위치 = 지금 - 이동량
      const plats: PlatformTop[] = (p.platforms ? ctx.rows(p.platforms) : []).map(({ t, row }) => {
        const c = core(t);
        return { id: t.ids[row], x: c.x[row], top: c.y[row] - c.h[row] / 2, half: c.w[row] / 2, dx: c.vx[row] * dt, dy: c.vy[row] * dt };
      });
      // 막는 엔티티 (번호 순). 자리는 늘 열에서 읽으므로 이 줄에서 먼저 움직인 엔티티·밀린 상자도 지금 자리로 막는다
      const pushTables = new Set(p.pushables ? ctx.tables(p.pushables) : []);
      const solid = ctx.rows([p.obstacles ?? [], p.pushables ?? []].flat()).filter((o) => !((numCol(o.t, "pass.ticks")?.[o.row] ?? 0) > 0));
      // 한 몸이 한 틱에 갈 수 있는 가장 먼 거리: 제 속도 + 실려 가는 몫(가장 빠른 발판·막는 엔티티) + 더듬는 여유
      let lifts = 0;
      for (const q of plats) lifts = Math.max(lifts, Math.abs(q.dx), Math.abs(q.dy));
      for (const o of solid) lifts = Math.max(lifts, Math.abs(core(o.t).vx[o.row]) * dt, Math.abs(core(o.t).vy[o.row]) * dt);
      const field = p.obstacles || p.pushables ? obstacleField(def, solid, (o) => pushTables.has(o.t), p.pushAxes) : undefined;
      for (const t of ctx.tables(p.tag)) {
        const c = core(t);
        const pass = numCol(t, "pass.ticks");
        for (let r = 0; r < t.ids.length; r++) {
          const id = t.ids[r];
          const obs = pass && pass[r] > 0 ? undefined : field; // pass.ticks 동안은 막는 엔티티를 지나간다
          const reach = Math.max(Math.abs(c.vx[r]), Math.abs(c.vy[r])) * dt + lifts + 1;
          const wasGround = !!c.onGround[r];
          const fallSpeed = c.vy[r];
          const pos = { x: c.x[r], y: c.y[r] };
          const vel = { x: c.vx[r], y: c.vy[r] };
          const size = { x: c.w[r], y: c.h[r] };
          const half = { x: size.x / 2, y: size.y / 2 };
          // 1) 지난 틱에 발판 위에 서 있었으면 발판이 움직인 만큼 함께 (충돌은 아래 축 이동이 함께 본다)
          const carry = { x: 0, y: 0 };
          const ride = wasGround ? plats.find((q) => q.id !== id && Math.abs(pos.y + half.y - (q.top - q.dy)) <= STAND_EPS && Math.abs(pos.x - (q.x - q.dx)) < q.half + half.x) : undefined;
          if (ride) (carry.x = ride.dx), (carry.y = ride.dy);
          // 막는 엔티티: 겹쳐 있으면 먼저 빼내고 (움직이는 벽이 민다), 발밑의 것이 움직이면 실려 간다
          obs?.free(id, pos, half, reach);
          const lift = !ride && wasGround ? obs?.ride(id, pos, half, dt) : undefined;
          if (lift) (carry.x = lift.x), (carry.y = lift.y);
          // 터널링 막기: 한 틱 이동이 타일 한 칸이나 몸보다 길면 그보다 짧은 조각 n 개로 나눠 같은 판정(2~4)을 조각마다 되풀이한다
          // (발판도 조각마다 그 시점 위치로). 대부분은 n = 1 이라 한 번에 끝난다
          const piece = Math.min(def.tilemap ? ts : Infinity, size.x || Infinity, size.y || Infinity);
          const steps = Math.ceil(Math.max(Math.abs(vel.x * dt + carry.x), Math.abs(vel.y * dt + carry.y)) / piece);
          const n = steps > 1 && Number.isFinite(steps) ? steps : 1;
          let ground = wasGround;
          for (let k = 1; k <= n; k++) {
            const stood = ground;
            ground = false;
            // 앞 조각에서 착지해 세로 이동이 멈췄으면 이 조각은 STAND_EPS 만큼 아래로 더듬어 같은 판정으로 땅(바닥·경사·발판)을 다시 찾는다 (턱을 벗어났으면 공중)
            const probe = k > 1 && stood && vel.y * dt + carry.y === 0 ? STAND_EPS : 0;
            const startBottom = pos.y + half.y;
            const startX = pos.x;
            const back = (n - k) / n; // 이 조각 끝에서 틱 끝까지 남은 비율 (발판 위치를 그 시점으로)
            const subPlats = n === 1 ? plats : plats.map((q) => ({ ...q, x: q.x - q.dx * back, top: q.top - q.dy * back, dx: q.dx / n, dy: q.dy / n }));
            const move = { x: (vel.x * dt + carry.x) / n, y: (vel.y * dt + carry.y) / n + probe }; // 이 조각에 가려던 거리 (경사가 받칠 수 있는 깊이)
            // 2) 축 분리 이동: x 먼저, 그다음 y. 겹친 solid 타일 경계로 밀어낸다.
            for (const axis of ["x", "y"] as const) {
              const d = move[axis];
              if (!d) continue;
              const from = pos[axis];
              pos[axis] += d;
              for (const [tx, ty] of def.tilemap ? overlappingTiles(def, pos, size) : []) {
                if (!tileAt(def, tx, ty).solid) continue;
                // 경사 꼭대기 옆 칸: 발이 윗면에서 반 너비 안이면 옆으로는 막지 않고 (경사에서 올라서게),
                // 중심이 아직 경사 위면 세로로도 받치지 않는다 (높이는 경사 표면이 정한다).
                // 경사 위에서 이 칸 쪽으로 걸어 올 때는 발 높이가 가로로 움직이기 전 자리의 경사 표면이라 그 거리만큼 낮다: 두 축 모두 그만큼 더 봐준다
                // (아니면 꼭대기에서 막히거나 윗면으로 튀어 올랐다 떨어진다). 반대쪽(빈 공중)에서 오면 더 봐주지 않는다
                const startCol = Math.floor(startX / ts);
                const fromSlope = (move.x > 0 && startCol === tx - 1 && tileAt(def, tx - 1, ty).slope === "up") || (move.x < 0 && startCol === tx + 1 && tileAt(def, tx + 1, ty).slope === "down");
                if (slopeStep(def, tx, ty, pos.y + half.y, half.x + (fromSlope ? Math.abs(move.x) : 0)) && (axis === "x" || Math.floor(pos.x / ts) !== tx)) continue;
                const k2 = axis === "x" ? tx : ty;
                if (d > 0) pos[axis] = Math.min(pos[axis], k2 * ts - half[axis]);
                else pos[axis] = Math.max(pos[axis], (k2 + 1) * ts + half[axis]);
                if (axis === "y" && d > 0) ground = true;
                vel[axis] = 0;
                carry[axis] = 0;
              }
              // 막는 엔티티를 보기 전에 월드 좌우 끝부터: 밖으로 나간 자리에서 판정하면 틱 끝의 되돌리기가 몸을 막는 엔티티 안으로 넣는다
              if (obs && axis === "x") pos.x = Math.min(def.world.width - half.x, Math.max(half.x, pos.x));
              const hit = obs?.block(axis, id, pos, half, from);
              if (hit) {
                if (axis === "y" && hit > 0) ground = true;
                vel[axis] = 0;
                carry[axis] = 0;
              }
            }
            // 3) 경사: 중심 아래 경사 표면에 발을 맞춘다. 이번 조각 이동만큼 파고들었으면(위에서 내려왔거나 낮은 쪽에서 걸어 올라옴) 올리고,
            //    서 있다가 내리막이면 따라 내린다. 높은 쪽 옆면으로 들어오면 그보다 깊으니 받치지 않는다 (옆에서는 통과)
            if (vel.y >= 0) {
              const bottom = pos.y + half.y;
              const r0 = Math.floor((bottom - 0.001) / ts);
              const follow = Math.abs(move.x) + 1;
              const sink = follow + Math.max(0, move.y);
              let surface: number | undefined;
              // 중심이 칸 경계에 딱 걸리면 왼쪽 칸도 본다 (내리막 끝에서 한 틱 뜨지 않게)
              for (const tx of [Math.floor(pos.x / ts), Math.floor((pos.x - 0.001) / ts)]) for (const ty of [r0, r0 + 1]) {
                const s = slopeSurface(def, tx, ty, pos.x);
                if (s === undefined) continue;
                const ok = bottom >= s ? bottom - s <= sink : !ground && stood && s - bottom <= follow;
                if (ok && (surface === undefined || s < surface)) surface = s;
              }
              if (surface !== undefined) (pos.y = surface - half.y), (vel.y = 0), (carry.y = 0), (ground = true);
            }
            // 4) 발판 착지 (발판 엔티티·platform 타일): 위에서 내려와 윗면을 지났으면 올린다 (아래에서는 통과). 더 높은 바닥에 섰거나 올린 자리가 solid 와 겹치면(천장) 올리지 않는다
            const tilePlats = vel.y >= 0 ? platformTiles(def, pos.x - half.x, pos.x + half.x, startBottom - STAND_EPS, pos.y + half.y + STAND_EPS) : [];
            if (vel.y >= 0 && (subPlats.length || tilePlats.length)) {
              const bottom = pos.y + half.y;
              let on: PlatformTop | undefined;
              for (const q of subPlats.concat(tilePlats)) {
                if (q.id === id || Math.abs(pos.x - q.x) >= q.half + half.x) continue;
                const before = startBottom - (q.top - q.dy); // 조각 시작 때 윗면 기준 높이 (탄 발판이면 0)
                if (before <= STAND_EPS && bottom >= q.top - STAND_EPS && (on === undefined || q.top < on.top)) on = q;
              }
              const at = on === undefined ? undefined : { x: pos.x, y: on.top - half.y };
              if (on && at && bottom >= at.y + half.y - STAND_EPS && !overlappingTiles(def, at, size).some(([tx, ty]) => tileAt(def, tx, ty).solid)) {
                (pos.y = at.y), (vel.y = 0), (ground = true);
                // 남은 조각에서는 발판에 실려 간다 (carry 는 한 틱 전체 이동량, 조각마다 1/n). platform 타일은 움직이지 않으니 0
                (carry.x = on.dx * n), (carry.y = on.dy * n);
              }
            }
          }
          pos.x = Math.min(def.world.width - size.x / 2, Math.max(size.x / 2, pos.x));
          c.x[r] = pos.x;
          c.y[r] = pos.y;
          c.vx[r] = vel.x;
          c.vy[r] = vel.y;
          c.onGround[r] = ground;
          obs?.moved(id);
          if (p.landEvent && !wasGround && ground && fallSpeed > p.landSpeed) ctx.emit(p.landEvent, id);
        }
      }
    },
    { stages: (p) => [{ stage: "move", tag: p.tag }, { stage: "sense", tag: p.platforms ?? [] }] }, // 발판은 이미 움직인 뒤여야 한다
  ),

  animate: system(
    { tag: tags(), state: ref("field"), pictures: dict(ref("picture")) },
    "tag 엔티티의 sprite 를 state 필드(\"컴포넌트.필드\", 예: fsm.state·motion.state) 값에 맞는 그림 pictures[값](스프라이트/애니메이션 이름)으로 바꾼다 (그림이 바뀌면 처음부터 재생, pictures 에 없는 값이면 그대로)",
    (ctx, p) => {
      for (const t of ctx.tables(p.tag, splitField(p.state)[0])) {
        const c = core(t);
        const state = fieldCol(t, p.state);
        if (!state) continue;
        for (let r = 0; r < t.ids.length; r++) {
          const key = String(state[r]);
          if (!Object.hasOwn(p.pictures, key)) continue;
          const name = p.pictures[key];
          c.sprite[r] = name; // 바뀌면 처음부터 재생은 엔진이 틱 끝에 맞춘다 (world.ts step)
        }
      }
    },
  ),

  sceneChange: system(
    { scene: ref("scene"), action: opt(either(ref("action"), arr(ref("action")))), afterTicks: opt(num(), 20) },
    "씬에 들어온 지 afterTicks 틱이 지나면 scene 으로 전환. action 이 있으면 그때부터 action 을 누를 때 (타이틀·결과 화면), 없으면 바로 (스플래시·컷신)",
    (ctx, p) => {
      if (ctx.game.sceneTick < p.afterTicks) return; // action 이 있을 때: 이전 씬에서 누르고 있던 키로 바로 넘어가지 않도록
      const acts = p.action === undefined ? undefined : typeof p.action === "string" ? [p.action] : p.action;
      if (!acts || acts.some((a) => ctx.input.has(a))) ctx.goto(p.scene);
    },
  ),

  scenePush: system(
    { scene: ref("scene"), action: either(ref("action"), arr(ref("action"))) },
    "action 을 새로 누르면 지금 씬을 멈춰 둔 채 그 위에 scene 을 올린다 (일시정지·인벤토리). 올린 씬의 시스템만 돌고 아래 씬은 화면에 그대로 보인다",
    (ctx, p) => {
      if ((typeof p.action === "string" ? [p.action] : p.action).some((a) => ctx.pressed.has(a))) ctx.push(p.scene);
    },
  ),

  scenePop: system(
    { action: either(ref("action"), arr(ref("action"))) },
    "action 을 새로 누르면 지금 씬을 내리고 아래 씬을 멈춘 자리에서 이어 간다 (scenePush·ctx.push 로 올린 씬에 둔다)",
    (ctx, p) => {
      if ((typeof p.action === "string" ? [p.action] : p.action).some((a) => ctx.pressed.has(a))) ctx.pop();
    },
  ),

  faceVelocity: system(
    { tag: tags() },
    "tag 엔티티를 날아가는 쪽으로 돌려 그린다: look.angle 을 속도 방향(정수 도, 시계 방향, 0 = 오른쪽)으로 (look 이 없으면 붙인다), facing 은 1. 멈춰 있으면 그대로. 그림은 오른쪽을 보게 그린다. facing 을 덮어쓰니 날아가기만 하는 것(탄)에 쓴다 (걷는 몸·motionState 와 함께 쓰지 않는다)",
    (ctx, p) => {
      for (const t of ctx.tables(p.tag)) {
        const c = core(t);
        const angle = numCol(t, "look.angle");
        for (let r = 0; r < t.ids.length; r++) {
          if (c.vx[r] === 0 && c.vy[r] === 0) continue;
          const deg = angleOf(c.vx[r], c.vy[r]);
          c.facing[r] = 1;
          if (angle) angle[r] = deg;
          else ctx.addComponent(t.ids[r], "look", { angle: deg });
        }
      }
    },
    { stages: stageOf("sense") },
  ),

  followParent: system(
    {},
    "parent 컴포넌트(id, ox, oy, flip)를 가진 엔티티를 부모 위치 + 오프셋에 두고 부모 속도를 따라감 (flip 은 parent 컴포넌트 설명). 부모를 지우면(ctx.destroy) 자식도 같은 때 지워진다 (parent.id 를 없는 번호로 바꾼 자식은 여기서 삭제). 부모 번호가 자식보다 크면(실행 중에 parent.id 를 바꾼 경우) 한 틱 늦게 따라감",
    (ctx) => {
      // 번호 순: 부모(작은 번호)가 자식보다 먼저 갱신되어 손자까지 한 틱에 따라간다
      for (const { t, row } of ctx.rows("parent")) {
        const id = t.ids[row];
        if (!ctx.alive(id)) continue;
        const pid = numCol(t, "parent.id")![row];
        const at = ctx.locate(pid);
        if (!at) {
          if (!ctx.alive(pid)) ctx.destroy(id);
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
    { stages: () => [{ stage: "place", tag: "parent" }, { stage: "sense", tag: CHILDREN_TAG }] }, // 자식의 자리를 고치고, 그러려고 다 움직인 부모의 위치를 읽는다
  ),

  countdown: system(
    { field: either(ref("numberField"), arr(ref("numberField"))), tag: opt(tags()), destroyAtZero: opt(bool()), event: opt(emits()) },
    "그 컴포넌트를 가진 모든 엔티티의 field(컴포넌트.필드, 여럿이면 배열) 를 매 틱 1씩 줄임 (깜빡임·수명·버프 시간). 0 이 되는 틱에 event(a=엔티티) / 제거 (field 가 여럿이면 필드마다 0 이 될 때 같은 event). tag 는 같은 필드를 엔티티마다 다르게 끝낼 때만 (예: 보스만 event), 겹치게 두 번 줄이지 않는다",
    (ctx, p) => {
      for (const field of typeof p.field === "string" ? [p.field] : p.field) {
        for (const t of p.tag ? ctx.tables(splitField(field)[0], p.tag) : ctx.tables(splitField(field)[0])) {
          const col = numCol(t, field);
          if (!col) continue;
          for (let r = 0; r < t.ids.length; r++) {
            const v = col[r];
            if (v <= 0) continue;
            col[r] = v - 1;
            if (v - 1 === 0) {
              if (p.event) ctx.emit(p.event, t.ids[r]);
              if (p.destroyAtZero && ctx.alive(t.ids[r])) ctx.destroy(t.ids[r]);
            }
          }
        }
      }
    },
  ),

  ...uiSystems,
  ...listSystems,
  ...tweenSystems,
  ...spaceSystems,
  ...dialogueSystems,
};
