// Windmill Putt 전용 시스템 (게임 규칙): 홀 놓기·홀 넘기기(course), 겨누고 치기(swing), 코스 조각 모델의 면 그대로 구르는 공(roll), 겨눔 점선(sight), 카메라 자리(frame).
import { core, numCol, type SystemTable } from "../../../engine/sim/ecs.ts";
import { clamp, cosSin, len } from "../../../engine/sim/math.ts";
import { arr, dict, emits, num, obj, pair, ref, str, system, text } from "../../../engine/sim/params.ts";
import { screenRay } from "../../../engine/sim/spatial.ts";
import type { GameDef, SystemRegistry } from "../../../engine/sim/types.ts";
import { C, F, V, vars } from "./components.gen.ts";

// ── 코스 조각의 면: 그림(glTF 모델)의 삼각형을 그대로 충돌에 쓴다 ─────────────────────────────

/** 삼각형들: 한 삼각형에 숫자 9개 (ax, ay, az, bx, by, bz, cx, cy, cz), 엔진 좌표 px */
type Tris = Float64Array;
interface Gltf {
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number }[];
  bufferViews: { byteOffset?: number; byteStride?: number }[];
  meshes: { primitives: { attributes: { POSITION: number }; indices?: number }[] }[];
  nodes: { mesh?: number }[];
}
const FLOAT = 5126, UINT8 = 5121, UINT16 = 5123;
const GLB_HEAD = 12, CHUNK_HEAD = 8, BASE64_AT = ",";

/** 모델 그림의 삼각형 (모델 원점 기준, 그림 배율을 곱한 px). 노드 자리·돌리기가 없는 모델만 (이 게임의 조각은 모두 그렇다). glTF (X, Y, Z) → 엔진 (Z, -X, Y) */
function parseModel(src: string, scale: number): Tris {
  const raw = atob(src.slice(src.indexOf(BASE64_AT) + 1));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  const view = new DataView(bytes.buffer);
  const jsonLen = view.getUint32(GLB_HEAD, true), jsonAt = GLB_HEAD + CHUNK_HEAD, binAt = jsonAt + jsonLen + CHUNK_HEAD;
  const gltf = JSON.parse(raw.slice(jsonAt, jsonAt + jsonLen)) as Gltf;
  const out: number[] = [];
  for (const node of gltf.nodes)
    for (const prim of node.mesh === undefined ? [] : gltf.meshes[node.mesh].primitives) {
      const pa = gltf.accessors[prim.attributes.POSITION], pv = gltf.bufferViews[pa.bufferView];
      const pAt = binAt + (pv.byteOffset ?? 0) + (pa.byteOffset ?? 0), pStep = pv.byteStride ?? 3 * 4;
      const vertex = (i: number) => {
        const o = pAt + i * pStep;
        out.push(view.getFloat32(o + 2 * 4, true) * scale, -view.getFloat32(o, true) * scale, view.getFloat32(o + 4, true) * scale);
      };
      if (prim.indices === undefined) for (let i = 0; i < pa.count; i++) vertex(i);
      else {
        const ia = gltf.accessors[prim.indices], iv = gltf.bufferViews[ia.bufferView], iAt = binAt + (iv.byteOffset ?? 0) + (ia.byteOffset ?? 0);
        for (let i = 0; i < ia.count; i++) vertex(ia.componentType === UINT8 ? view.getUint8(iAt + i) : ia.componentType === UINT16 ? view.getUint16(iAt + i * 2, true) : view.getUint32(iAt + i * 4, true));
      }
      if (pa.componentType !== FLOAT) out.length = 0;
    }
  return Float64Array.from(out);
}

/** 한 홀의 멈춰 있는 면들과, 공 둘레 삼각형만 빨리 찾는 격자 */
interface Geo {
  key: string;
  tris: Tris;
  grid: Map<number, number[]>;
}
const GRID = 48, GRID_SPAN = 4096;
const cellKey = (ix: number, iy: number) => ix * GRID_SPAN + iy;
// 상태에서 다시 만들 수 있는 것만 담아 둔다 (정의마다: 모델 삼각형, 지금 홀의 면). 판의 결과는 State 만으로 정해진다
const modelCache = new WeakMap<GameDef, Map<string, Tris>>();
const geoCache = new WeakMap<GameDef, Geo>();

function modelTris(def: GameDef, sprite: string): Tris {
  let per = modelCache.get(def);
  if (!per) modelCache.set(def, (per = new Map()));
  let tris = per.get(sprite);
  if (!tris) {
    const sp = def.sprites?.[sprite], model = sp && "model" in sp ? def.models?.[sp.model] : undefined;
    tris = model && sp && "model" in sp ? parseModel(model.src, sp.scale ?? 1) : new Float64Array(0);
    per.set(sprite, tris);
  }
  return tris;
}

/** 조각 엔티티(piece)들의 면을 월드 좌표로: 그림 삼각형을 look.angle 만큼 z 축 둘레로 돌리고 pos·height.z 로 옮긴다 */
function courseGeo(def: GameDef, tables: SystemTable[], hole: number): Geo {
  let key = String(hole);
  for (const t of tables) if (t.ids.length) key += `:${t.ids[0]}-${t.ids[t.ids.length - 1]}`;
  const had = geoCache.get(def);
  if (had && had.key === key) return had;
  const all: number[] = [];
  for (const t of tables) {
    const c = core(t), zs = numCol(t, F.height.z), angles = numCol(t, F.look.angle);
    for (let r = 0; r < t.ids.length; r++) {
      const m = modelTris(def, c.sprite[r] ?? ""), [cos, sin] = cosSin(angles?.[r] ?? 0), z = zs?.[r] ?? 0;
      for (let i = 0; i < m.length; i += 3) all.push(c.x[r] + m[i] * cos - m[i + 1] * sin, c.y[r] + m[i] * sin + m[i + 1] * cos, z + m[i + 2]);
    }
  }
  const tris = Float64Array.from(all), grid = new Map<number, number[]>();
  for (let i = 0; i < tris.length; i += 9) {
    const x0 = Math.floor(Math.min(tris[i], tris[i + 3], tris[i + 6]) / GRID), x1 = Math.floor(Math.max(tris[i], tris[i + 3], tris[i + 6]) / GRID);
    const y0 = Math.floor(Math.min(tris[i + 1], tris[i + 4], tris[i + 7]) / GRID), y1 = Math.floor(Math.max(tris[i + 1], tris[i + 4], tris[i + 7]) / GRID);
    for (let ix = x0; ix <= x1; ix++)
      for (let iy = y0; iy <= y1; iy++) {
        const k = cellKey(ix, iy), cell = grid.get(k);
        if (cell) cell.push(i);
        else grid.set(k, [i]);
      }
  }
  const geo = { key, tris, grid };
  geoCache.set(def, geo);
  return geo;
}

/** 점 p 에서 삼각형 i 의 가장 가까운 점까지: 거리 제곱과 그 점 (out 에 x, y, z) */
function closest(t: Tris, i: number, px: number, py: number, pz: number, out: number[]): number {
  const ax = t[i], ay = t[i + 1], az = t[i + 2];
  const abx = t[i + 3] - ax, aby = t[i + 4] - ay, abz = t[i + 5] - az, acx = t[i + 6] - ax, acy = t[i + 7] - ay, acz = t[i + 8] - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  let u = 0, w = 0; // 가장 가까운 점 = a + ab·u + ac·w
  if (d1 <= 0 && d2 <= 0) [u, w] = [0, 0];
  else {
    const bpx = apx - abx, bpy = apy - aby, bpz = apz - abz, d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) [u, w] = [1, 0];
    else {
      const vc = d1 * d4 - d3 * d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) [u, w] = [d1 / (d1 - d3), 0];
      else {
        const cpx = apx - acx, cpy = apy - acy, cpz = apz - acz, d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
        if (d6 >= 0 && d5 <= d6) [u, w] = [0, 1];
        else {
          const vb = d5 * d2 - d1 * d6;
          if (vb <= 0 && d2 >= 0 && d6 <= 0) [u, w] = [0, d2 / (d2 - d6)];
          else {
            const va = d3 * d6 - d5 * d4;
            if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
              const k = (d4 - d3) / (d4 - d3 + (d5 - d6));
              [u, w] = [1 - k, k];
            } else {
              const sum = va + vb + vc;
              [u, w] = [vb / sum, vc / sum];
            }
          }
        }
      }
    }
  }
  out[0] = ax + abx * u + acx * w;
  out[1] = ay + aby * u + acy * w;
  out[2] = az + abz * u + acz * w;
  const dx = px - out[0], dy = py - out[1], dz = pz - out[2];
  return dx * dx + dy * dy + dz * dz;
}

/** 움직이는 면 (풍차 날개·미는 기둥): 이번 틱 자리의 삼각형과, 면 위의 점이 움직이는 속도 = 선속도 l + 각속도 w × (점 − 중심 c) */
interface Mover {
  tris: Tris;
  lx: number; ly: number;
  wx: number; wy: number; wz: number;
  cx: number; cy: number; cz: number;
}
const DEG = Math.PI / 180, FULL = 360;

/** 벡터 (x, y, z) 를 쿼터니언 (qx, qy, qz, qw) 으로 돌린다 (out 에) */
function turn(x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number, out: number[]) {
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[0] = x + qw * tx + (qy * tz - qz * ty);
  out[1] = y + qw * ty + (qz * tx - qx * tz);
  out[2] = z + qw * tz + (qx * ty - qy * tx);
}

/** 움직이는 조각(spin·slide)들의 지금 면: 그림 삼각형을 tilt 로 돌려 pos·height.z 에 놓는다 */
function moverGeo(def: GameDef, tables: SystemTable[]): Mover[] {
  const out: Mover[] = [], q = [0, 0, 0];
  for (const t of tables) {
    const c = core(t), zs = numCol(t, F.height.z), tx = numCol(t, F.tilt.x), ty = numCol(t, F.tilt.y), tz = numCol(t, F.tilt.z), tw = numCol(t, F.tilt.w);
    const rate = numCol(t, F.spin.rate), flat = t.cols[F.spin.flat], yaw = numCol(t, F.spin.yaw);
    for (let r = 0; r < t.ids.length; r++) {
      const m = modelTris(def, c.sprite[r] ?? ""), tris = new Float64Array(m.length), z = zs?.[r] ?? 0;
      const [qx, qy, qz, qw] = tx && ty && tz && tw ? [tx[r], ty[r], tz[r], tw[r]] : [0, 0, 0, 1];
      for (let i = 0; i < m.length; i += 3) {
        turn(m[i], m[i + 1], m[i + 2], qx, qy, qz, qw, q);
        [tris[i], tris[i + 1], tris[i + 2]] = [c.x[r] + q[0], c.y[r] + q[1], z + q[2]];
      }
      // 도는 축: flat 이면 z 축, 아니면 조각이 보는 쪽(yaw)의 앞 축
      const w = (rate?.[r] ?? 0) * DEG, [cos, sin] = cosSin(yaw?.[r] ?? 0);
      const [wx, wy, wz] = flat?.[r] ? [0, 0, w] : [w * cos, w * sin, 0];
      out.push({ tris, lx: c.vx[r], ly: c.vy[r], wx, wy, wz, cx: c.x[r], cy: c.y[r], cz: z });
    }
  }
  return out;
}

/** 구르는 공 하나의 값 (엔티티 열에서 읽어 한 틱 굴린 뒤 다시 쓴다) */
interface Ball {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  /** 지난 걸음에 닿아 있던 바닥의 법선 (ground 일 때) */
  nx: number; ny: number; nz: number;
  ground: boolean;
  /** 이번 틱에 벽·바닥에 부딪힌 가장 큰 속력 */
  hit: number;
}
interface Feel { g: number; roll: number; drag: number; wallBounce: number; floorBounce: number; minBounce: number; radius: number; skin: number }
const FLOOR_NZ = 0.6, SUBSTEP = 0.4, MAX_SUBSTEPS = 24, SOLVE = 4, TINY = 1e-9;

/** 공을 dt 만큼 굴린다: 중력 → (바닥에 닿아 있으면) 바닥으로 파고드는 속도를 지우고 구름 마찰 → 옮기기 → 면에서 밀어내고 튕기기. 한 걸음은 반지름의 SUBSTEP 배보다 짧게 나눈다 (얇은 벽을 건너뛰지 않게) */
function rollBall(b: Ball, geo: Geo, movers: Mover[], f: Feel, dt: number) {
  const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz) + f.g * dt;
  const steps = clamp(Math.ceil((speed * dt) / (f.radius * SUBSTEP)), 1, MAX_SUBSTEPS), h = dt / steps, q = [0, 0, 0];
  for (let s = 0; s < steps; s++) {
    b.vz -= f.g * h;
    if (b.ground) {
      const vn = b.vx * b.nx + b.vy * b.ny + b.vz * b.nz;
      if (vn < 0) {
        b.vx -= vn * b.nx;
        b.vy -= vn * b.ny;
        b.vz -= vn * b.nz;
        const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz), left = Math.max(0, sp - (f.roll + f.drag * sp) * h);
        const k = sp > TINY ? left / sp : 0;
        b.vx *= k;
        b.vy *= k;
        b.vz *= k;
      }
    }
    b.x += b.vx * h;
    b.y += b.vy * h;
    b.z += b.vz * h;
    b.ground = false;
    const reach = f.radius + f.skin, reach2 = reach * reach;
    for (let it = 0; it < SOLVE; it++) {
      // 가장 깊이 파고든 면부터 푼다 (이웃한 면의 모서리에 걸려 튀지 않게)
      let best = reach2, bx = 0, by = 0, bz = 0, found = false, on: Mover | undefined;
      let floor = reach2, fx = 0, fy = 0, fz = 0; // 닿아 있는 바닥 (벽이 더 가까워도 바닥에 얹혀 있으면 구르는 것으로 친다)
      const x0 = Math.floor((b.x - reach) / GRID), x1 = Math.floor((b.x + reach) / GRID), y0 = Math.floor((b.y - reach) / GRID), y1 = Math.floor((b.y + reach) / GRID);
      for (let ix = x0; ix <= x1; ix++)
        for (let iy = y0; iy <= y1; iy++) {
          const cell = geo.grid.get(cellKey(ix, iy));
          if (!cell) continue;
          for (const i of cell) {
            const d2 = closest(geo.tris, i, b.x, b.y, b.z, q);
            if (d2 < best) [best, bx, by, bz, found] = [d2, q[0], q[1], q[2], true];
            if (d2 < floor && d2 > TINY && b.z - q[2] > FLOOR_NZ * Math.sqrt(d2)) [floor, fx, fy, fz] = [d2, q[0], q[1], q[2]];
          }
        }
      for (const m of movers)
        for (let i = 0; i < m.tris.length; i += 9) {
          const d2 = closest(m.tris, i, b.x, b.y, b.z, q);
          if (d2 < best) [best, bx, by, bz, found, on] = [d2, q[0], q[1], q[2], true, m];
        }
      if (!found) break;
      const d = Math.sqrt(best);
      if (d < TINY) break;
      const nx = (b.x - bx) / d, ny = (b.y - by) / d, nz = (b.z - bz) / d;
      if (floor < reach2) {
        const fd = Math.sqrt(floor);
        [b.ground, b.nx, b.ny, b.nz] = [true, (b.x - fx) / fd, (b.y - fy) / fd, (b.z - fz) / fd];
      }
      if (d >= f.radius) break; // 살짝 떠 있다 (skin 안): 닿아 있는 것으로만 친다
      const push = f.radius - d;
      b.x += nx * push;
      b.y += ny * push;
      b.z += nz * push;
      // 움직이는 면이면 그 면에 대한 속도로 튕긴다 (날개가 공을 쳐 낸다)
      const rx = bx - (on?.cx ?? 0), ry = by - (on?.cy ?? 0), rz = bz - (on?.cz ?? 0);
      const sx = on ? on.lx + on.wy * rz - on.wz * ry : 0, sy = on ? on.ly + on.wz * rx - on.wx * rz : 0, sz = on ? on.wx * ry - on.wy * rx : 0;
      const vn = (b.vx - sx) * nx + (b.vy - sy) * ny + (b.vz - sz) * nz;
      if (vn < 0) {
        const bounce = -vn > f.minBounce ? (nz > FLOOR_NZ ? f.floorBounce : f.wallBounce) : 0;
        b.vx -= (1 + bounce) * vn * nx;
        b.vy -= (1 + bounce) * vn * ny;
        b.vz -= (1 + bounce) * vn * nz;
        if (nz <= FLOOR_NZ) b.hit = Math.max(b.hit, -vn);
      }
    }
  }
}

// ── 시스템 ────────────────────────────────────────────────────────────────────

const PHASE = { aim: "aim", roll: "roll", sunk: "sunk", next: "next" } as const;

const hole = obj({
  title: text("홀 이름"),
  par: num("기준 타수"),
  tee: pair(num(), "공을 놓는 칸 [x, y]"),
  aim: num("처음 겨누는 쪽 (도, 0 = +x, -90 = 위쪽 -y)"),
  yaw: num("카메라가 보는 쪽 (도, -90 = 위쪽 -y 를 본다)"),
  route: arr(obj({ x: num(), y: num(), z: num() }), "티에서 컵까지 지나갈 길목들 (칸 x, y 와 높이 층 z. 봇이 따라 친다)"),
  movers: arr(obj({ p: ref("prefab"), x: num(), y: num(), z: num(), dx: num(), dy: num(), period: num(), phase: num() }), "오가는 것: 칸 (x, y) 층 z 에서 (dx, dy) 칸만큼 period 틱마다"),
  pieces: arr(obj({ p: ref("prefab", "조각 프리팹"), x: num("칸 x"), y: num("칸 y"), r: num("돌리기 (도, 시계 방향)"), z: num("층 (0 = 물 위 첫 층)") })),
});

const course = system(
  {
    holes: arr(hole, "홀 목록 (차례대로)"), tile: num(), level: num(), origin: obj({ x: num(), y: num() }),
    ball: ref("prefab"), flags: arr(ref("prefab")), cups: arr(ref("prefab")), cupLift: num(), ballLift: num(), dot: ref("prefab"), dots: num(), marker: ref("prefab"),
    attach: dict(obj({ p: ref("prefab"), x: num(), y: num(), z: num() })), fit: obj({ wide: num(), deep: num(), margin: num() }),
    sunkTicks: num(), coverTicks: num(), maxStrokes: num(), results: dict(str()), done: ref("scene"), next: emits(),
  },
  "코스: 공이 없으면 hole 변수 번째 홀을 놓는다 (holes[i].pieces 의 조각을 origin + 칸 × tile, 높이 층 × level 에 r 도 돌려 놓고 (attach 에 있는 조각이면 딸린 프리팹도 함께, movers 의 오가는 것도), cups 조각 가운데에 깃발(flags 를 홀마다 돌려 쓴다, 바닥에서 cupLift 위가 컵 입구), tee 칸에 공 ball(바닥에서 ballLift 위), 겨눔 점 dot 을 dots 개와 marker 하나). 카메라는 yaw 쪽을 보고 camDist 는 홀 전체가 보이는 거리 (fit). 공이 들어가면(phase sunk) 타수를 합계·card 에 적고 banner 에 results 의 글(ace·eagle·birdie·par·bogey·double·over, 타수가 maxStrokes 에 닿아 넘어가면 limit)을 띄운 뒤 sunkTicks 뒤에 next 이벤트(화면 전환), 그 coverTicks 뒤에 다음 홀을 놓는다. 마지막 홀이면 done 씬으로 (best 는 가장 적은 합계)",
  (ctx, p) => {
    const v = vars(ctx.game), count = p.holes.length;
    v[V.holes] = count;
    const balls = ctx.rows(C.ball);
    const build = () => {
      for (const { t, row } of ctx.rows([C.piece, C.cup, C.ball, C.dot, C.player, C.spin, C.slide])) ctx.destroy(t.ids[row]);
      const h = p.holes[clamp(v[V.hole], 1, count) - 1];
      const at = (gx: number, gy: number) => ({ x: p.origin.x + gx * p.tile, y: p.origin.y + gy * p.tile });
      let floor = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const piece of h.pieces) {
        const pos = at(piece.x, piece.y), id = ctx.spawn(piece.p, { pos });
        ctx.setField(id, F.height.z, piece.z * p.level);
        ctx.setField(id, F.look.angle, piece.r);
        [x0, x1, y0, y1] = [Math.min(x0, pos.x), Math.max(x1, pos.x), Math.min(y0, pos.y), Math.max(y1, pos.y)];
        // 조각에 딸린 것 (풍차 날개): 조각을 돌린 만큼 자리도 돌려 놓고 그쪽을 보게 한다
        const extra = Object.hasOwn(p.attach, piece.p) ? p.attach[piece.p] : undefined;
        if (extra) {
          const [cos, sin] = cosSin(piece.r), part = ctx.spawn(extra.p, { pos: { x: pos.x + extra.x * cos - extra.y * sin, y: pos.y + extra.x * sin + extra.y * cos } });
          ctx.setField(part, F.height.z, piece.z * p.level + extra.z);
          ctx.setField(part, F.spin.yaw, piece.r);
        }
        if (piece.x === h.tee[0] && piece.y === h.tee[1]) floor = Math.max(floor, piece.z * p.level);
        if (p.cups.includes(piece.p)) ctx.setField(ctx.spawn(p.flags[(v[V.hole] - 1) % p.flags.length], { pos }), F.height.z, piece.z * p.level + p.cupLift);
      }
      for (const m of h.movers) {
        const id = ctx.spawn(m.p, { pos: at(m.x, m.y) });
        ctx.setField(id, F.height.z, m.z * p.level);
        ctx.setField(id, F.slide.dx, m.dx * p.tile);
        ctx.setField(id, F.slide.dy, m.dy * p.tile);
        ctx.setField(id, F.slide.period, m.period);
        ctx.setField(id, F.slide.phase, m.phase);
      }
      const tee = at(h.tee[0], h.tee[1]), ball = ctx.spawn(p.ball, { pos: tee });
      ctx.setField(ball, F.height.z, floor + p.ballLift);
      ctx.setField(ball, F.ball.rx, tee.x);
      ctx.setField(ball, F.ball.ry, tee.y);
      ctx.setField(ball, F.ball.rz, floor + p.ballLift);
      for (let i = 0; i < p.dots; i++) ctx.setField(ctx.spawn(p.dot, { pos: tee }), F.dot.i, i);
      ctx.spawn(p.marker, { pos: tee });
      const [cos, sin] = cosSin(h.aim);
      [v[V.aimX], v[V.aimY], v[V.power], v[V.charge], v[V.dragOn]] = [cos, sin, 0, 0, false];
      // 카메라: 홀을 감싼 네모를 보는 쪽(yaw)에서 본 가로·깊이가 화면에 다 들어오는 거리 (가로는 wide, 깊이는 deep 배)
      const [fx, fy] = cosSin(h.yaw), w = x1 - x0 + p.tile, d = y1 - y0 + p.tile;
      [v[V.midX], v[V.midY], v[V.camYaw]] = [(x0 + x1) / 2, (y0 + y1) / 2, h.yaw];
      v[V.camDist] = Math.max((Math.abs(fy) * w + Math.abs(fx) * d + p.fit.margin) * p.fit.wide, (Math.abs(fx) * w + Math.abs(fy) * d + p.fit.margin) * p.fit.deep);
      [v[V.par], v[V.strokes], v[V.holeTitle], v[V.banner], v[V.phase], v[V.wait]] = [h.par, 0, h.title, "", PHASE.aim, 0];
    };
    if (!balls.length) {
      if (v[V.hole] === 1) [v[V.total], v[V.parSum], v[V.card], v[V.diff]] = [0, 0, "", p.results.even ?? ""];
      build();
      return;
    }
    if (v[V.phase] === PHASE.sunk) {
      if (v[V.wait] === 0) {
        const over = v[V.strokes] - v[V.par], r = p.results;
        v[V.total] += v[V.strokes];
        v[V.parSum] += v[V.par];
        v[V.card] = v[V.card] ? `${v[V.card]} ${v[V.strokes]}` : String(v[V.strokes]);
        const d = v[V.total] - v[V.parSum];
        v[V.diff] = d === 0 ? (r.even ?? "") : d > 0 ? `+${d}` : String(d);
        v[V.banner] = (v[V.strokes] >= p.maxStrokes ? r.limit : v[V.strokes] === 1 ? r.ace : over <= -2 ? r.eagle : over === -1 ? r.birdie : over === 0 ? r.par : over === 1 ? r.bogey : over === 2 ? r.double : r.over) ?? "";
      }
      v[V.wait] += 1;
      if (v[V.wait] >= p.sunkTicks) {
        if (v[V.hole] >= count) {
          if (v[V.best] === 0 || v[V.total] < v[V.best]) v[V.best] = v[V.total];
          v[V.hole] = 1;
          ctx.goto(p.done);
        } else {
          ctx.emit(p.next);
          [v[V.phase], v[V.wait]] = [PHASE.next, 0];
        }
      }
    } else if (v[V.phase] === PHASE.next) {
      v[V.wait] += 1;
      if (v[V.wait] >= p.coverTicks) {
        v[V.hole] += 1;
        build();
      }
    }
  },
);

const swing = system(
  {
    left: ref("action"), right: ref("action"), putt: ref("action"), aim: ref("action"),
    turn: num(), turnSlow: num(), slowTicks: num(), charge: num(), maxSpeed: num(), minPower: num(), dragFull: num(), dragDead: num(),
    event: emits(),
  },
  "겨누고 치기 (phase aim 일 때): aim 을 누른 채 끌면 누른 자리에서 끈 쪽의 반대로 겨누고 (바닥에서 dragDead 넘게 끌어야, dragFull 만큼 끌면 힘 100) 떼면 친다. left·right 는 겨누는 쪽을 초당 turn 도 돌린다 (처음 slowTicks 틱은 turnSlow 로 천천히: 미세 조정). putt 을 누르고 있으면 힘이 초당 charge 씩 0~100 을 오가고 떼면 친다. 힘이 minPower 보다 작으면 치지 않는다. 치면 공 속력 = maxSpeed × 힘/100, strokes+1, phase roll, event(a=공)",
  (ctx, p) => {
    const v = vars(ctx.game);
    if (v[V.phase] !== PHASE.aim) return;
    const ball = ctx.rows(C.ball)[0];
    if (!ball) return;
    const c = core(ball.t), r = ball.row, z = numCol(ball.t, F.height.z)?.[r] ?? 0;
    let shoot = false;
    // 끌어서 겨누기: 화면의 두 점을 공 높이의 바닥 평면에 내려 그 사이 벡터를 쓴다
    const ground = (sx: number, sy: number) => {
      const ray = screenRay(ctx.def, ctx.game, { x: sx, y: sy });
      if (!ray || ray.dir.z >= 0) return undefined;
      const k = (z - ray.from.z) / ray.dir.z;
      return { x: ray.from.x + ray.dir.x * k, y: ray.from.y + ray.dir.y * k };
    };
    const ptr = ctx.pointer;
    if (ptr && ctx.pressed.has(p.aim)) [v[V.dragOn], v[V.dragX], v[V.dragY], v[V.power]] = [true, ptr.x, ptr.y, 0];
    if (v[V.dragOn]) {
      const a = ground(v[V.dragX], v[V.dragY]), b = ptr ? ground(ptr.x, ptr.y) : undefined;
      if (a && b) {
        const dx = a.x - b.x, dy = a.y - b.y, d = len(dx, dy);
        if (d > p.dragDead) [v[V.aimX], v[V.aimY]] = [dx / d, dy / d];
        v[V.power] = d > p.dragDead ? clamp(((d - p.dragDead) / p.dragFull) * 100, 0, 100) : 0;
      }
      if (!ctx.input.has(p.aim)) {
        v[V.dragOn] = false;
        shoot = true;
      }
    } else {
      const turn = (ctx.input.has(p.right) ? 1 : 0) - (ctx.input.has(p.left) ? 1 : 0);
      // 같은 쪽을 이어서 누른 틱 수 (방향을 바꾸면 다시 천천히)
      v[V.turnHeld] = turn && turn === v[V.turnDir] ? v[V.turnHeld] + 1 : 0;
      v[V.turnDir] = turn;
      if (turn) {
        const [cos, sin] = cosSin(turn * (v[V.turnHeld] > p.slowTicks ? p.turn : p.turnSlow) * ctx.dt);
        [v[V.aimX], v[V.aimY]] = [v[V.aimX] * cos - v[V.aimY] * sin, v[V.aimX] * sin + v[V.aimY] * cos];
        const n = len(v[V.aimX], v[V.aimY]) || 1;
        [v[V.aimX], v[V.aimY]] = [v[V.aimX] / n, v[V.aimY] / n];
      }
      if (ctx.input.has(p.putt)) {
        // 새로 눌렀을 때만 모으기 시작한다 (시작 화면에서 누르고 있던 것으로 치지 않게)
        if (v[V.charge] === 0 && ctx.pressed.has(p.putt)) [v[V.charge], v[V.power]] = [1, 0];
        if (v[V.charge] !== 0) {
          v[V.power] += v[V.charge] * p.charge * ctx.dt;
          if (v[V.power] >= 100) [v[V.power], v[V.charge]] = [100, -1];
          if (v[V.power] <= 0) [v[V.power], v[V.charge]] = [0, 1];
        }
      } else if (v[V.charge] !== 0) {
        v[V.charge] = 0;
        shoot = true;
      }
    }
    if (!shoot) return;
    if (v[V.power] >= p.minPower) {
      const sp = (p.maxSpeed * v[V.power]) / 100;
      [c.vx[r], c.vy[r]] = [v[V.aimX] * sp, v[V.aimY] * sp];
      [v[V.strokes], v[V.phase]] = [v[V.strokes] + 1, PHASE.roll];
      ctx.emit(p.event, ball.t.ids[r]);
    }
    v[V.power] = 0;
  },
);

const roll = system(
  {
    g: num(), roll: num(), drag: num(), wallBounce: num(), floorBounce: num(), minBounce: num(), radius: num(), skin: num(),
    restSpeed: num(), restTicks: num(), maxTicks: num(), cupRadius: num(), cupDrop: num(), fallZ: num(), knockSpeed: num(), maxStrokes: num(),
    knock: emits(), rest: emits(), sunk: emits(), splash: emits(),
  },
  "공 굴리기: 공(ball)이 조각(piece)과 움직이는 조각(spin·slide)의 그림 면 그대로 구른다. 중력 g, 바닥에 닿아 있으면 구름 마찰 roll(px/s²) + 속력에 비례한 drag, 면에 minBounce 넘게 부딪히면 벽은 wallBounce·바닥은 floorBounce 만큼 튕긴다 (공 반지름 radius, 닿았다고 치는 틈 skin). 벽에 knockSpeed 넘게 부딪히면 knock. 치는 중(phase roll): 속력이 restSpeed 아래로 restTicks 틱 있거나 maxTicks 가 지나면 멈춰 rest·phase aim (그 자리를 다음 타의 자리로 기억). 컵(cup) 가운데 cupRadius 안에서 컵 입구보다 cupDrop 넘게 내려가면 sunk·phase sunk. 높이가 fallZ 아래로 떨어지면 splash 와 함께 벌타 1 을 받고 이번 타를 친 자리로 돌아간다. 타수가 maxStrokes 에 닿으면 그 홀은 넘어간다 (phase sunk)",
  (ctx, p) => {
    const v = vars(ctx.game), geo = courseGeo(ctx.def, ctx.tables(C.piece), v[V.hole]), movers = moverGeo(ctx.def, ctx.tables([C.spin, C.slide]));
    const cups = ctx.rows(C.cup).map(({ t, row }) => ({ x: core(t).x[row], y: core(t).y[row], z: numCol(t, F.height.z)?.[row] ?? 0 }));
    for (const t of ctx.tables(C.ball)) {
      const c = core(t), zs = numCol(t, F.height.z), vzs = numCol(t, F.height.vz);
      const nx = numCol(t, F.ball.nx), ny = numCol(t, F.ball.ny), nz = numCol(t, F.ball.nz), ground = t.cols[F.ball.ground], still = numCol(t, F.ball.still), rolled = numCol(t, F.ball.rolled);
      const rx = numCol(t, F.ball.rx), ry = numCol(t, F.ball.ry), rz = numCol(t, F.ball.rz);
      if (!zs || !vzs || !nx || !ny || !nz || !ground || !still || !rolled || !rx || !ry || !rz) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (v[V.phase] === PHASE.sunk || v[V.phase] === PHASE.next) continue;
        const b: Ball = { x: c.x[r], y: c.y[r], z: zs[r], vx: c.vx[r], vy: c.vy[r], vz: vzs[r], nx: nx[r], ny: ny[r], nz: nz[r], ground: !!ground[r], hit: 0 };
        rollBall(b, geo, movers, p, ctx.dt);
        [c.x[r], c.y[r], zs[r], c.vx[r], c.vy[r], vzs[r], nx[r], ny[r], nz[r], ground[r]] = [b.x, b.y, b.z, b.vx, b.vy, b.vz, b.nx, b.ny, b.nz, b.ground];
        const id = t.ids[r], stop = () => ([c.vx[r], c.vy[r], vzs[r], still[r], rolled[r]] = [0, 0, 0, 0, 0]);
        if (b.hit > p.knockSpeed) ctx.emit(p.knock, id);
        if (cups.some((cup) => len(b.x - cup.x, b.y - cup.y) < p.cupRadius && b.z < cup.z + p.radius - p.cupDrop)) {
          stop();
          v[V.phase] = PHASE.sunk;
          ctx.emit(p.sunk, id);
          continue;
        }
        if (b.z < p.fallZ) {
          [c.x[r], c.y[r], zs[r], ground[r]] = [rx[r], ry[r], rz[r], false];
          stop();
          ctx.emit(p.splash, id);
          if (v[V.phase] === PHASE.roll) [v[V.strokes], v[V.phase]] = [Math.min(v[V.strokes] + 1, p.maxStrokes), PHASE.aim];
        }
        if (v[V.phase] === PHASE.aim && v[V.strokes] >= p.maxStrokes) v[V.phase] = PHASE.sunk;
        if (v[V.phase] !== PHASE.roll) continue;
        const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
        // 선 것으로 치는 곳: 구름 마찰이 붙잡는 완만한 바닥 (가파른 비탈에서 방향을 바꾸는 순간은 아니다)
        const holds = b.ground && p.g * Math.sqrt(Math.max(0, 1 - b.nz * b.nz)) < p.roll;
        still[r] = holds && speed < p.restSpeed ? still[r] + 1 : 0;
        rolled[r] += 1;
        if (still[r] >= p.restTicks || rolled[r] >= p.maxTicks) {
          stop();
          [rx[r], ry[r], rz[r]] = [b.x, b.y, b.z];
          v[V.phase] = PHASE.aim;
          ctx.emit(p.rest, id);
          if (v[V.strokes] >= p.maxStrokes) v[V.phase] = PHASE.sunk;
        }
      }
    }
  },
);

const sight = system(
  { dot: ref("component"), marker: ref("component"), reach: num(), gap: num(), stretch: num(), markerGap: num(), lift: num() },
  "겨눔 표시: phase aim 이면 공에서 겨누는 쪽으로 dot 엔티티들을 늘어놓는다 (첫 점은 reach, 점 사이는 gap + 힘 × stretch, 공 높이 + lift). marker 는 마지막 점에서 markerGap 더 나간 자리에 겨누는 쪽을 보게 둔다. 치는 중에는 숨긴다 (look.alpha 0)",
  (ctx, p) => {
    const v = vars(ctx.game), ball = ctx.rows(C.ball)[0];
    if (!ball) return;
    const c = core(ball.t), bx = c.x[ball.row], by = c.y[ball.row], bz = (numCol(ball.t, F.height.z)?.[ball.row] ?? 0) + p.lift;
    const show = v[V.phase] === PHASE.aim ? 1 : 0, step = p.gap + v[V.power] * p.stretch, ax = v[V.aimX], ay = v[V.aimY];
    let far = p.reach;
    for (const t of ctx.tables(p.dot)) {
      const d = core(t), zs = numCol(t, F.height.z), alpha = numCol(t, F.look.alpha), order = numCol(t, F.dot.i);
      for (let r = 0; r < t.ids.length; r++) {
        const at = p.reach + (order?.[r] ?? 0) * step;
        far = Math.max(far, at);
        [d.x[r], d.y[r]] = [bx + ax * at, by + ay * at];
        if (zs) zs[r] = bz;
        if (alpha) alpha[r] = show;
      }
    }
    for (const t of ctx.tables(p.marker)) {
      const d = core(t), zs = numCol(t, F.height.z), alpha = numCol(t, F.look.alpha), tx = numCol(t, F.tilt.x), ty = numCol(t, F.tilt.y), tz = numCol(t, F.tilt.z), tw = numCol(t, F.tilt.w);
      for (let r = 0; r < t.ids.length; r++) {
        [d.x[r], d.y[r]] = [bx + ax * (far + p.markerGap), by + ay * (far + p.markerGap)];
        if (zs) zs[r] = bz;
        if (alpha) alpha[r] = show;
        // 겨누는 쪽 (cos, sin) 으로 z 축 둘레 돌리기: 반각의 cos·sin 을 각도 없이 구한다
        if (tx && ty && tz && tw) {
          const half = Math.sqrt((1 + ax) / 2), s = half > TINY ? ay / (2 * half) : 1;
          [tx[r], ty[r], tz[r], tw[r]] = [0, 0, s, half];
        }
      }
    }
  },
);

const frame = system(
  { rig: ref("component"), follow: num() },
  "카메라 자리: rig 엔티티를 홀 가운데(midX·midY)에서 공 쪽으로 follow 만큼 간 자리에 둔다. 카메라는 rig 를 따라간다",
  (ctx, p) => {
    const v = vars(ctx.game), ball = ctx.rows(C.ball)[0];
    if (!ball) return;
    const b = core(ball.t);
    for (const t of ctx.tables(p.rig)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) [c.x[r], c.y[r]] = [v[V.midX] + (b.x[ball.row] - v[V.midX]) * p.follow, v[V.midY] + (b.y[ball.row] - v[V.midY]) * p.follow];
    }
  },
);

const spin = system(
  {},
  "도는 조각: spin 엔티티의 angle 을 초당 rate 도씩 늘리고 그 자세를 tilt 에 쓴다. flat 이면 z 축 둘레(바닥에서 도는 것), 아니면 조각이 보는 쪽 yaw 의 앞 축 둘레(풍차 날개)",
  (ctx) => {
    for (const t of ctx.tables(C.spin)) {
      const rate = numCol(t, F.spin.rate), angle = numCol(t, F.spin.angle), yaw = numCol(t, F.spin.yaw), flat = t.cols[F.spin.flat];
      const tx = numCol(t, F.tilt.x), ty = numCol(t, F.tilt.y), tz = numCol(t, F.tilt.z), tw = numCol(t, F.tilt.w);
      if (!rate || !angle || !yaw || !flat || !tx || !ty || !tz || !tw) continue;
      for (let r = 0; r < t.ids.length; r++) {
        angle[r] = (angle[r] + rate[r] * ctx.dt) % FULL;
        if (flat[r]) {
          const [cz, sz] = cosSin((yaw[r] + angle[r]) / 2);
          [tx[r], ty[r], tz[r], tw[r]] = [0, 0, sz, cz];
        } else {
          const [cz, sz] = cosSin(yaw[r] / 2), [cx, sx] = cosSin(angle[r] / 2);
          [tx[r], ty[r], tz[r], tw[r]] = [cz * sx, sz * sx, sz * cx, cz * cx];
        }
      }
    }
  },
);

const slide = system(
  {},
  "오가는 조각: slide 엔티티가 처음 자리(첫 틱에 기억)에서 (dx, dy) 만큼 떨어진 곳까지 period 틱마다 부드럽게 오간다 (phase 는 0~1 시작 위치). 속도는 vel 에 쓴다 (공이 밀린다)",
  (ctx) => {
    for (const t of ctx.tables(C.slide)) {
      const c = core(t), dx = numCol(t, F.slide.dx), dy = numCol(t, F.slide.dy), period = numCol(t, F.slide.period), phase = numCol(t, F.slide.phase), hx = numCol(t, F.slide.hx), hy = numCol(t, F.slide.hy), set = t.cols[F.slide.set];
      if (!dx || !dy || !period || !phase || !hx || !hy || !set) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (!set[r]) [hx[r], hy[r], set[r]] = [c.x[r], c.y[r], true];
        const [cos] = cosSin((ctx.game.sceneTick / Math.max(1, period[r]) + phase[r]) * FULL), k = (1 - cos) / 2;
        const nx = hx[r] + dx[r] * k, ny = hy[r] + dy[r] * k;
        [c.vx[r], c.vy[r]] = [(nx - c.x[r]) / ctx.dt, (ny - c.y[r]) / ctx.dt];
        [c.x[r], c.y[r]] = [nx, ny];
      }
    }
  },
);

export const systems: SystemRegistry = { course, swing, roll, sight, frame, spin, slide };
