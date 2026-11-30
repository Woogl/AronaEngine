// 3D 장치 (빌트인 시스템): move3d (높이까지 움직이며 지형·상자와 충돌), standOnTerrain (땅 높이에 세우기), tether (줄에 매달려 흔들리기), glide (활공). 높이는 선택 컴포넌트 height, 지형 높이는 terrain.ts.
import { core, fieldCol, numCol } from "./ecs.ts";
import { emits, num, opt, stageOf, system, tags } from "./params.ts";
import { STAND_EPS } from "./tilemap.ts";
import { cosSin } from "./math.ts";
import { floorHeight } from "./terrain.ts";
import { heightProblem } from "./prefabs.ts";
import type { SystemRegistry } from "./types.ts";

/** 상자 하나: 바닥 평면의 사각형(collider w·h)과 높이 구간 (height.z ~ z + tall) */
interface Block {
  id: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  z0: number;
  z1: number;
}

export const spaceSystems: SystemRegistry = {
  move3d: system(
    { tag: tags(), blocks: opt(tags()), step: opt(num(), 0), climb: opt(num(), 1), landEvent: opt(emits()), landSpeed: opt(num(), 200) },
    "height 가 있는 tag 엔티티를 높이까지 움직이며(height.z += vz*dt) 지형(terrain, 없으면 z 0 평면)과 blocks 엔티티(멈춰 있는 상자: collider 가 바닥 넓이, height.z ~ z+tall 이 높이)에 부딪힌다. 몸은 collider 를 감싼 사각형 × tall. " +
      "땅·윗면에 서면 onGround, 옆면·밑면에 막히면 그 축 속도 0. 지형은 기울기 climb(기본 1 = 45도)까지 걸어 오르고(더 가파르면 벽, 뛰어서는 오른다) 내리막은 붙어 내려간다. step px 이하의 상자 턱은 걸어 오른다. " +
      "땅이 없는 칸·지형 밖에서는 떨어진다 (낙사는 게임 규칙이 height.z 로). landSpeed 보다 빠르게 떨어지다 서면 landEvent. 중력·점프는 gravity·jump 의 axis z. move 와 함께 못 쓴다",
    (ctx, p) => {
      const def = ctx.def, dt = ctx.dt;
      const blocks: Block[] = (p.blocks ? ctx.rows(p.blocks) : []).map(({ t, row }) => {
        const c = core(t), z = numCol(t, "height.z")?.[row] ?? 0;
        return { id: t.ids[row], x0: c.x[row] - c.w[row] / 2, x1: c.x[row] + c.w[row] / 2, y0: c.y[row] - c.h[row] / 2, y1: c.y[row] + c.h[row] / 2, z0: z, z1: z + (numCol(t, "height.tall")?.[row] ?? 0) };
      });
      const cell = def.terrain?.cell ?? Infinity;
      for (const t of ctx.tables(p.tag)) {
        const c = core(t), zs = numCol(t, "height.z"), vzs = numCol(t, "height.vz"), talls = numCol(t, "height.tall");
        if (!zs || !vzs || !talls) continue;
        for (let r = 0; r < t.ids.length; r++) {
          const id = t.ids[r], tall = talls[r];
          const half = { x: c.w[r] / 2, y: c.h[r] / 2 };
          const pos = { x: c.x[r], y: c.y[r] };
          const vel = { x: c.vx[r], y: c.vy[r] };
          let z = zs[r], vz = vzs[r];
          const wasGround = !!c.onGround[r], fallSpeed = -vz;
          // 내 몸과 바닥 평면에서 겹치는 상자인가
          const over = (b: Block) => b.id !== id && pos.x + half.x > b.x0 && pos.x - half.x < b.x1 && pos.y + half.y > b.y0 && pos.y - half.y < b.y1;
          // 터널링 막기: 한 틱 이동이 몸·지형 칸보다 길면 그보다 짧은 조각으로 나눈다 (대부분 n = 1)
          const piece = Math.min(cell, c.w[r] || Infinity, c.h[r] || Infinity, tall || Infinity);
          const steps = Math.ceil(Math.max(Math.abs(vel.x * dt), Math.abs(vel.y * dt), Math.abs(vz * dt)) / piece);
          const n = steps > 1 && Number.isFinite(steps) ? steps : 1;
          let ground = wasGround;
          // 땅보다 낮게 놓였으면(처음 자리의 height.z 를 안 맞춘 엔티티) 먼저 땅 위로 올린다: 땅속에서 옆으로 가다 벽으로 보지 않게
          const under = floorHeight(def, pos.x, pos.y);
          if (under !== undefined && z < under) z = under;
          for (let k = 0; k < n; k++) {
            const stood = ground && vz <= 0;
            ground = false;
            let walked = 0; // 이 조각에서 바닥 평면으로 간 거리 (오르막·내리막을 따라갈 수 있는 높이를 정한다)
            // 1) 바닥 평면: x 먼저, 그다음 y. 상자 옆면·가파른 땅에 막히면 그 축은 되돌린다. 낮은 턱·오르막은 올라선다
            for (const axis of ["x", "y"] as const) {
              const d = (vel[axis] * dt) / n;
              if (!d) continue;
              const from = pos[axis];
              pos[axis] += d;
              let up = z;
              let blocked = false;
              for (const b of blocks) {
                if (!over(b) || z >= b.z1 || z + tall <= b.z0) continue;
                if (stood && b.z1 - z <= p.step) up = Math.max(up, b.z1);
                else blocked = true;
              }
              const h = floorHeight(def, pos.x, pos.y);
              if (h !== undefined && h > z) {
                if (h - z <= Math.abs(d) * p.climb + STAND_EPS) up = Math.max(up, h);
                else blocked = true;
              }
              // 올라선 자리에서 머리가 다른 상자에 걸리면 못 오른다
              if (!blocked && up > z && blocks.some((b) => over(b) && up < b.z1 && up + tall > b.z0)) blocked = true;
              if (blocked) {
                pos[axis] = from;
                vel[axis] = 0;
                continue;
              }
              walked += Math.abs(d);
              // 오르막·턱에 올라선다. 뛰어오르는 중이면 땅에 선 것으로 치지 않는다 (공중에서 다시 뛰지 못하게)
              if (up > z) (z = up), (ground = vz <= 0);
            }
            // 2) 높이: 발 아래 가장 높은 받침(땅·상자 윗면)에 서고, 올라가다 상자 밑면에 머리가 닿으면 멈춘다
            const before = z;
            z += (vz * dt) / n;
            let floor = floorHeight(def, pos.x, pos.y) ?? -Infinity;
            for (const b of blocks) {
              if (!over(b)) continue;
              if (b.z1 <= before + STAND_EPS) floor = Math.max(floor, b.z1);
              else if (vz > 0 && b.z0 >= before + tall - STAND_EPS && z + tall > b.z0) (z = b.z0 - tall), (vz = 0);
            }
            // 서 있다가 내리막·낮은 턱이면 땅에 붙어 내려간다 (뛰어오르는 중이 아닐 때)
            const follow = stood ? p.step + walked * p.climb + STAND_EPS : 0;
            if (z <= floor || (vz <= 0 && z - floor <= follow)) (z = floor), (vz = 0), (ground = true);
          }
          c.x[r] = pos.x;
          c.y[r] = pos.y;
          c.vx[r] = vel.x;
          c.vy[r] = vel.y;
          zs[r] = z;
          vzs[r] = vz;
          c.onGround[r] = ground;
          if (p.landEvent && !wasGround && ground && fallSpeed > p.landSpeed) ctx.emit(p.landEvent, id);
        }
      }
    },
    { topic: "3d", stages: (p) => [{ stage: "move", tag: p.tag }, { stage: "sense", tag: p.blocks ?? [] }], check: (p, def) => heightProblem(def, p.tag, "tag", true) ?? heightProblem(def, p.blocks, "blocks", true) },
  ),

  standOnTerrain: system(
    { tag: tags(), lift: opt(num(), 0) },
    "tag 엔티티의 발(height.z)을 그 자리의 땅 높이 + lift 에 둔다 (나무·바위·아이템을 지형 위에). 땅이 없으면 그대로",
    (ctx, p) => {
      for (const t of ctx.tables(p.tag)) {
        const c = core(t), zs = numCol(t, "height.z");
        if (!zs) continue;
        for (let r = 0; r < t.ids.length; r++) {
          const h = floorHeight(ctx.def, c.x[r], c.y[r]);
          if (h !== undefined) zs[r] = h + p.lift;
        }
      }
    },
    { topic: "3d", stages: stageOf("place"), check: (p, def) => heightProblem(def, p.tag, "tag") },
  ),

  tether: system(
    { tag: tags() },
    "tether.on 인 tag 의 몸 위끝(발 + tall)이 다음 틱에 고정점에서 length 보다 멀어지면 그 구 위로 오게 속도를 고친다 (팽팽하면 흔들리고 늘어지면 그대로)",
    (ctx, p) => {
      const dt = ctx.dt;
      if (!(dt > 0)) return;
      for (const t of ctx.tables(p.tag)) {
        const c = core(t), on = fieldCol(t, "tether.on"), ax = numCol(t, "tether.x"), ay = numCol(t, "tether.y"), az = numCol(t, "tether.z"), len = numCol(t, "tether.length");
        const zs = numCol(t, "height.z"), vzs = numCol(t, "height.vz"), talls = numCol(t, "height.tall");
        if (!on || !ax || !ay || !az || !len || !zs || !vzs || !talls) continue;
        for (let r = 0; r < t.ids.length; r++) {
          if (!on[r]) continue;
          const hz = zs[r] + talls[r];
          // 이번 틱 끝에 갈 자리 (고정점 기준)
          const dx = c.x[r] + c.vx[r] * dt - ax[r], dy = c.y[r] + c.vy[r] * dt - ay[r], dz = hz + vzs[r] * dt - az[r];
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz), L = Math.max(0, len[r]);
          if (d <= L || d === 0) continue;
          const k = L / d;
          c.vx[r] = (ax[r] + dx * k - c.x[r]) / dt;
          c.vy[r] = (ay[r] + dy * k - c.y[r]) / dt;
          vzs[r] = (az[r] + dz * k - hz) / dt;
        }
      }
    },
    { topic: "3d", stages: stageOf("steer"), check: (p, def) => heightProblem(def, p.tag, "tag") },
  ),

  glide: system(
    { tag: tags() },
    "glide.on 이고 공중인 tag 에 날개를 적용한다 (앞은 가로 속도 쪽, 멈춰 있으면 look.angle. 방향은 게임이 vel 로 튼다)",
    (ctx, p) => {
      const dt = ctx.dt;
      for (const t of ctx.tables(p.tag)) {
        const c = core(t), on = fieldCol(t, "glide.on"), sink = numCol(t, "glide.sink"), brake = numCol(t, "glide.brake"), lift = numCol(t, "glide.lift"), cruise = numCol(t, "glide.cruise"), drag = numCol(t, "glide.drag");
        const vzs = numCol(t, "height.vz"), angle = numCol(t, "look.angle");
        if (!on || !sink || !brake || !lift || !cruise || !drag || !vzs) continue;
        for (let r = 0; r < t.ids.length; r++) {
          if (!on[r] || c.onGround[r]) continue;
          let h = Math.sqrt(c.vx[r] * c.vx[r] + c.vy[r] * c.vy[r]);
          let fx = 1, fy = 0;
          if (h > 0) (fx = c.vx[r] / h), (fy = c.vy[r] / h);
          else if (angle) [fx, fy] = cosSin(angle[r]);
          const slow = Math.max(0, Math.min(-sink[r] - vzs[r], brake[r] * dt)); // 이번 틱에 줄일 낙하 속력
          vzs[r] += slow;
          if (h < cruise[r]) h = Math.min(cruise[r], h + slow * lift[r]); // 떨어지는 힘은 cruise 까지만 앞으로 바꾼다 (그보다 빠른 것은 줄·다이빙 몫)
          else h -= (h - cruise[r]) * Math.min(1, drag[r] * dt);
          c.vx[r] = fx * h;
          c.vy[r] = fy * h;
        }
      }
    },
    { topic: "3d", stages: stageOf("steer"), check: (p, def) => heightProblem(def, p.tag, "tag") },
  ),
};
