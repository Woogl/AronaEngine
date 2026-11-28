// 빌트인 시스템. 각 시스템은 system(파라미터 shape, 설명, run) 으로 정의한다.
// shape 하나가 TS 타입·game.json 검증·schema/systems.md 를 모두 만든다 (params.ts). 따로 문서를 적지 않는다.
// 저장소는 아키타입 테이블 + 열 배열(ecs.ts). 시스템은 ctx.tables(컴포넌트) 의 열을 행 번호로 순회한다:
//   for (const t of ctx.tables("player")) { const c = core(t); for (let r = 0; r < t.ids.length; r++) c.x[r] += c.vx[r] * ctx.dt; }
// 생성·삭제·컴포넌트 추가는 시스템이 끝난 뒤 반영된다 (ctx.spawn/destroy/addComponent/setField).
import { arr, bool, either, emits, num, oneOf, opt, ref, system, systemDoc, tags } from "./params.ts";
import { cameraAt, viewSize } from "./camera.ts";
import { BUILTIN_COMPONENTS, splitField } from "./components.ts";
import { core, fieldCol, numCol, type CoreCols } from "./ecs.ts";
import { forEachCandidate } from "./spatial.ts";
import { overlappingTiles, slopeStep, slopeSurface, STAND_EPS, tileAt } from "./tilemap.ts";
import type { SystemRegistry } from "./types.ts";

/** 두 행이 겹치는가. 원끼리는 정확히, 그 외에는 중심 기준 AABB 로 근사 */
export function overlaps(a: CoreCols, i: number, b: CoreCols, j: number) {
  if (a.shape[i] === "circle" && b.shape[j] === "circle") {
    const r = (a.w[i] + b.w[j]) / 2;
    const dx = a.x[i] - b.x[j], dy = a.y[i] - b.y[j];
    return dx * dx + dy * dy < r * r;
  }
  return Math.abs(a.x[i] - b.x[j]) * 2 < a.w[i] + b.w[j] && Math.abs(a.y[i] - b.y[j]) * 2 < a.h[i] + b.h[j];
}

export const builtinSystems: SystemRegistry = {
  move: system({ tag: opt(tags()) }, "엔티티 pos += vel*dt (타일 충돌 없음). tag 가 없으면 모든 엔티티. moveAndCollide 가 움직이는 엔티티는 고르지 않는다 (검증기가 막는다)", (ctx, p) => {
    const dt = ctx.dt;
    for (const t of p.tag ? ctx.tables(p.tag) : ctx.tables()) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        c.x[r] += c.vx[r] * dt;
        c.y[r] += c.vy[r] * dt;
      }
    }
  }),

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
  ),

  despawnOutside: system(
    { tag: tags(), margin: opt(num(), 32), bounds: opt(oneOf(["world", "view"]), "world"), event: opt(emits()) },
    "월드 밖(bounds: view 면 카메라 화면 밖)으로 margin 넘게 나간 엔티티 제거 (+이벤트). view 는 camera 목표 위치 기준, 가로는 돌아설 때를 위해 lookahead 의 두 배만큼 넓게 (그 밖의 늦음은 margin 으로)",
    (ctx, p) => {
    const m = p.margin;
    // 남길 영역 [x0, x1] × [y0, y1]
    let [x0, y0, x1, y1] = [0, 0, ctx.def.world.width, ctx.def.world.height];
    if (p.bounds === "view") {
      const view = viewSize(ctx.def);
      const f = ctx.def.camera && ctx.rows(ctx.def.camera.follow)[0];
      const fc = f && core(f.t);
      const cam = cameraAt(ctx.def, f && fc ? { x: fc.x[f.row], y: fc.y[f.row], facing: fc.facing[f.row] ?? 0 } : undefined, view);
      // 돌아서면 목표가 lookahead 의 두 배만큼 바로 옮겨 가지만 브라우저 카메라는 늦게 따라가니 그만큼 가로로 넓게 본다
      const turn = 2 * (ctx.def.camera?.lookahead ?? 0);
      [x0, y0, x1, y1] = [cam.x - turn, cam.y, cam.x + view.width + turn, cam.y + view.height];
    }
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        if (c.x[r] < x0 - m || c.y[r] < y0 - m || c.x[r] > x1 + m || c.y[r] > y1 + m) {
          ctx.destroy(t.ids[r]);
          if (p.event) ctx.emit(p.event, t.ids[r]);
        }
      }
    }
  }),

  overlap: system(
    { a: ref("component"), b: ref("component"), event: emits() },
    "컴포넌트 a·b 를 가진 엔티티가 겹치면 event(a.id, b.id). 무적 같은 거르기는 이벤트를 받는 쪽(hurt·게임 규칙)이 한다",
    (ctx, p) => {
      // 이벤트 순서가 반응 결과를 바꾸므로 엔티티 번호 순서로 짝을 맞춘다
      const bs = ctx.rows(p.b);
      const as = ctx.rows(p.a);
      // 공간 해시로 후보만 비교 (순서는 모든 쌍 비교와 같다)
      forEachCandidate(as, bs, ({ t: ta, row: i }, k) => {
        const { t: tb, row: j } = bs[k];
        if (ta.ids[i] !== tb.ids[j] && overlaps(core(ta), i, core(tb), j)) ctx.emit(p.event, ta.ids[i], tb.ids[j]);
      });
    },
  ),

  gravity: system({ tag: tags(), g: num(), maxFall: opt(num()) }, "아래로 가속 (px/s²)", (ctx, p) => {
    const max = p.maxFall ?? Infinity;
    const dv = p.g * ctx.dt;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) c.vy[r] = Math.min(max, c.vy[r] + dv);
    }
  }),

  moveAndCollide: system(
    { tag: tags(), platforms: opt(tags()), hazardEvent: opt(emits()), fallEvent: opt(emits()), landEvent: opt(emits()), landSpeed: opt(num(), 200) },
    "solid 타일과 충돌하며 이동, onGround 갱신. slope 타일(45°)은 표면을 따라 오르내린다 (위에서 내려오거나 낮은 쪽에서 걸어 올라올 때만 받친다. 올라가는 중이거나 아래·옆에서는 통과). platforms 컴포넌트 엔티티는 위에서만 밟히는 발판: 올라탄 엔티티는 발판이 이번 틱 움직인 만큼(vel*dt) 같이 간다 (발판은 이 시스템 앞에서 move 로 움직인다. 발판 위로 올렸을 때 solid 와 겹치면 올리지 않는다). hazard 타일 닿으면 hazardEvent, 월드 아래로 떨어지면 fallEvent, landSpeed px/s 보다 빠르게 떨어지다 착지하면 landEvent. 같은 엔티티를 move 로도 움직이면 검증기가 거부한다",
    (ctx, p) => {
      const def = ctx.def;
      const dt = ctx.dt;
      const ts = def.tilemap?.tileSize ?? 1;

      // 발판: 이번 틱 위치와 이번 틱 이동량. 지난 틱 위치 = 지금 - 이동량
      const plats = (p.platforms ? ctx.rows(p.platforms) : []).map(({ t, row }) => {
        const c = core(t);
        return { id: t.ids[row], x: c.x[row], top: c.y[row] - c.h[row] / 2, half: c.w[row] / 2, dx: c.vx[row] * dt, dy: c.vy[row] * dt };
      });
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
          const half = { x: size.x / 2, y: size.y / 2 };
          const startBottom = pos.y + half.y;
          // 1) 지난 틱에 발판 위에 서 있었으면 발판이 움직인 만큼 함께 (충돌은 아래 축 이동이 함께 본다)
          const carry = { x: 0, y: 0 };
          const ride = wasGround ? plats.find((q) => q.id !== id && Math.abs(startBottom - (q.top - q.dy)) <= STAND_EPS && Math.abs(pos.x - (q.x - q.dx)) < q.half + half.x) : undefined;
          if (ride) (carry.x = ride.dx), (carry.y = ride.dy);
          const move = { x: vel.x * dt + carry.x, y: vel.y * dt + carry.y }; // 이번 틱에 가려던 거리 (경사가 받칠 수 있는 깊이)
          // 2) 축 분리 이동: x 먼저, 그다음 y. 겹친 solid 타일 경계로 밀어낸다.
          for (const axis of ["x", "y"] as const) {
            const d = vel[axis] * dt + carry[axis];
            if (!d) continue;
            pos[axis] += d;
            for (const [tx, ty] of overlappingTiles(def, pos, size)) {
              if (!tileAt(def, tx, ty).solid) continue;
              // 경사 꼭대기 옆 칸: 발이 윗면에서 반 너비 안이면 옆으로는 막지 않고 (경사에서 올라서게),
              // 중심이 아직 경사 위면 세로로도 받치지 않는다 (높이는 경사 표면이 정한다)
              if (slopeStep(def, tx, ty, pos.y + half.y, half.x) && (axis === "x" || Math.floor(pos.x / ts) !== tx)) continue;
              const k = axis === "x" ? tx : ty;
              if (d > 0) pos[axis] = Math.min(pos[axis], k * ts - half[axis]);
              else pos[axis] = Math.max(pos[axis], (k + 1) * ts + half[axis]);
              if (axis === "y" && d > 0) ground = true;
              vel[axis] = 0;
            }
          }
          // 3) 경사: 중심 아래 경사 표면에 발을 맞춘다. 이번 틱 이동만큼 파고들었으면(위에서 내려왔거나 낮은 쪽에서 걸어 올라옴) 올리고,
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
              const ok = bottom >= s ? bottom - s <= sink : !ground && wasGround && s - bottom <= follow;
              if (ok && (surface === undefined || s < surface)) surface = s;
            }
            if (surface !== undefined) (pos.y = surface - half.y), (vel.y = 0), (ground = true);
          }
          // 4) 발판 착지: 위에서 내려와 윗면을 지났으면 올린다 (아래에서는 통과). 더 높은 바닥에 섰거나 올린 자리가 solid 와 겹치면(천장) 올리지 않는다
          if (vel.y >= 0 && plats.length) {
            const bottom = pos.y + half.y;
            let top: number | undefined;
            for (const q of plats) {
              if (q.id === id || Math.abs(pos.x - q.x) >= q.half + half.x) continue;
              const before = startBottom - (q.top - q.dy); // 지난 틱 윗면 기준 높이 (탄 발판이면 0)
              if (before <= STAND_EPS && bottom >= q.top - STAND_EPS && (top === undefined || q.top < top)) top = q.top;
            }
            const at = top === undefined ? undefined : { x: pos.x, y: top - half.y };
            if (at && bottom >= at.y + half.y - STAND_EPS && !overlappingTiles(def, at, size).some(([tx, ty]) => tileAt(def, tx, ty).solid)) (pos.y = at.y), (vel.y = 0), (ground = true);
          }
          pos.x = Math.min(def.world.width - size.x / 2, Math.max(size.x / 2, pos.x));
          c.x[r] = pos.x;
          c.y[r] = pos.y;
          c.vx[r] = vel.x;
          c.vy[r] = vel.y;
          c.onGround[r] = ground;
          if (p.landEvent && !wasGround && ground && fallSpeed > p.landSpeed) ctx.emit(p.landEvent, id);
          if (p.hazardEvent && overlappingTiles(def, pos, size).some(([tx, ty]) => tileAt(def, tx, ty).hazard)) ctx.emit(p.hazardEvent, id);
          if (p.fallEvent && pos.y - size.y / 2 > def.world.height) ctx.emit(p.fallEvent, id);
        }
      }
    },
  ),

  animate: system(
    { tag: tags(), idle: ref("picture"), run: opt(ref("picture")), jump: opt(ref("picture")), fall: opt(ref("picture")), minSpeed: opt(num(), 1) },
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
            c.animStart[r] = ctx.game.tick;
          }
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
    { field: either(ref("numberField"), arr(ref("numberField"))), tag: opt(tags()), destroyAtZero: opt(bool()), event: opt(emits()) },
    "그 컴포넌트를 가진 모든 엔티티의 field(컴포넌트.필드, 여럿이면 배열) 를 매 틱 1씩 줄임 (깜빡임·수명·버프 시간). 0 이 되면 event / 제거. tag 는 같은 필드를 엔티티마다 다르게 끝낼 때만 (예: 보스만 event), 겹치게 두 번 줄이지 않는다",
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
};

/** 기능 모듈 하나 (modules/<name>/index.ts). 엔진은 모듈을 모르고, tools 가 모아서 넘긴다 */
export interface ModuleInfo {
  name: string;
  doc: string;
  systems: SystemRegistry;
}

/** schema/systems.md 내용 (npm run schema 가 쓴다. 손으로 고치지 않는다) */
export function systemsMarkdown(modules: ModuleInfo[]): string {
  const own = (v: SystemRegistry[string]) => Object.entries(v.components ?? {}).map(([c, d]) => ` (전용 컴포넌트 ${c}${JSON.stringify(d.fields)}: ${d.doc})`).join("");
  const line = ([k, v]: [string, SystemRegistry[string]]) => `- **${k}** \`${systemDoc({ ...v, doc: "" }).trim()}\` ${v.doc}${own(v)}`;
  const lines = Object.entries(builtinSystems).map(line);
  const mods = modules.flatMap((m) => [`### ${m.name} (\`modules/${m.name}\`) ${m.doc}`, ...Object.entries(m.systems).map(line)]);
  return [
    "# 빌트인 시스템 카탈로그 (자동 생성: npm run schema)",
    "",
    "game.json `systems: [{ use, with }]` 에 순서대로 적는다. 파라미터 표기: `키?` 선택, `=값` 기본값, `:component`·`:field`(\"컴포넌트.필드\", `numberField` 는 숫자 필드)·`:prefab`·`:scene`·`:action`·`:picture`·`:var` 는 그 이름이 실제로 있어야 함(검증됨), `:event` 는 이 시스템이 발생시키는 이벤트. 키 이름과 종류가 같으면 생략(`{scene}` = `scene:scene`). 원본은 engine/sim/systems.ts 의 system() 정의.",
    "",
    ...lines,
    "",
    "## 기능 모듈",
    "",
    "게임이 골라 켠다: `games/<id>/systems.ts` 에서 `import * as 이름 from \"../../modules/<모듈>/index.ts\"` 후 `{ ...builtinSystems, ...이름.systems, ... }`.",
    "",
    ...mods,
    "",
    `빌트인 컴포넌트 (선언 없이 사용): ${Object.entries(BUILTIN_COMPONENTS).map(([k, c]) => `${k}${JSON.stringify(c.fields)} ${c.doc}`).join(" / ")}`,
    "",
  ].join("\n");
}
