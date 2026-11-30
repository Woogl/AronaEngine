// 부딪히는 파티클(particles 의 solid, 화면 연출 전용 물리): 조각이 벽·바닥·강체에 부딪혀 튀고, 구르다 멈춘다. State·해시와 무관 (브라우저에서만, fx.ts 가 부른다).
//   막는 것은 fx.ts 가 그 씬에서 모아 넘긴다 (blocks: 2D 는 solid 타일·강체 상자, 3D 는 바닥·지형 높이와 강체 상자). 축마다 따로 옮겨 막히면 되돌리고 튕긴다 (조각끼리는 부딪히지 않는다).
//   시뮬레이션 물리(rigid·rigid3d)와 달리 State 에 스냅샷을 남기지 않으므로 수가 많아도 저장·해시 비용이 없다.

/** 조각 하나 (fx.ts 의 파티클 중 solid 인 것). z 가 있으면 3D (z 는 상자 가운데 높이, 위가 +z). spin: 2D 는 도/초 (시계 방향), 3D 는 돌리는 축 (ax, ay, az) 둘레 도/초 */
export interface Piece {
  x: number;
  y: number;
  z?: number;
  vx: number;
  vy: number;
  vz: number;
  /** 한 변 (상자 반쪽은 size/2) */
  size: number;
  /** 중력 px/s² (2D 는 +y, 3D 는 −z 로) */
  g: number;
  bounce: number;
  angle: number;
  spin: number;
  ax: number;
  ay: number;
  az: number;
  /** 바닥에 닿아 있는가 (굴림·마찰) */
  grounded: boolean;
}

/** 조각을 막는 것: 상자 (x0..x1, y0..y1, 3D 는 z0..z1) 가 막힌 곳과 겹치는가 */
export interface Blocks {
  hits(x0: number, y0: number, x1: number, y1: number, z0?: number, z1?: number): boolean;
  /** 3D: (x, y) 의 바닥 높이 (지형, 없으면 0) */
  floor?(x: number, y: number): number;
}

/** 바닥에서 미끄러질 때 속도가 1초에 줄어드는 몫 */
const FRICTION = 3;
/** 이보다 느리게 튀어 오르면 튀지 않고 바닥에 붙는다 (px/s, 바닥에서 떨며 깜빡이지 않게) */
const SETTLE = 30;
/** 한 걸음에 이보다 멀리 가면 나눠 옮긴다 (조각 반쪽에 곱한다: 빠른 조각이 얇은 벽을 뚫지 않게) */
const STEP_OF_HALF = 1;
/** 나눠 옮기는 횟수의 끝 (느린 프레임 0.25초에도 빠른 조각이 얇은 벽을 뚫지 않을 만큼) */
const MAX_SUBSTEPS = 32;
/** 바닥에 멈춘 조각: 이보다 느리면 아래가 그대로 막혀 있는지만 보고 옮기지 않는다 (수천 개가 쉬어도 가볍게) */
const REST = 1;
/** 공중에서 도는 속도가 1초에 줄어드는 몫 (바닥에서는 굴림이 정한다) */
const SPIN_DRAG = 0.5;

/** 조각을 dt 초 옮긴다 */
export function moveDebris(p: Piece, dt: number, blocks: Blocks) {
  const half = p.size / 2, space = p.z !== undefined;
  if (p.grounded && Math.abs(p.vx) + Math.abs(p.vy) + Math.abs(p.vz) < REST && resting(p, half, blocks)) {
    p.vx = p.vy = p.vz = p.spin = 0;
    return;
  }
  const fast = Math.max(Math.abs(p.vx), Math.abs(p.vy), Math.abs(p.vz)) * dt;
  const n = Math.min(MAX_SUBSTEPS, Math.max(1, Math.ceil(fast / (half * STEP_OF_HALF))));
  const h = dt / n;
  for (let i = 0; i < n; i++) step(p, h, half, space, blocks);
  if (p.grounded) {
    // 바닥에서는 미끄러지며 느려지고, 굴러가는 만큼 돈다 (2D: 오른쪽으로 가면 시계 방향)
    const keep = Math.max(0, 1 - FRICTION * dt);
    p.vx *= keep;
    p.vy = space ? p.vy * keep : p.vy;
    const roll = (Math.hypot(p.vx, space ? p.vy : 0) / Math.max(half, 0.5)) * (180 / Math.PI);
    p.spin = space ? roll : (p.vx >= 0 ? 1 : -1) * roll;
  } else p.spin *= Math.max(0, 1 - SPIN_DRAG * dt);
  p.angle += p.spin * dt;
}

function step(p: Piece, dt: number, half: number, space: boolean, blocks: Blocks) {
  const hits = (x: number, y: number, z?: number) => (z === undefined ? blocks.hits(x - half, y - half, x + half, y + half) : blocks.hits(x - half, y - half, x + half, y + half, z - half, z + half));
  // 상자 안에서 태어난 조각(부서진 차·몸 가운데에서 터진 파편)은 빠져나올 때까지 상자를 지나간다 (바닥은 그대로 막는다)
  const inside = hits(p.x, p.y, p.z);
  const box = (x: number, y: number, z?: number) => (!inside && hits(x, y, z)) || (z !== undefined && (blocks.floor?.(x, y) ?? 0) > z - half);
  if (space) p.vz -= p.g * dt;
  else p.vy += p.g * dt;
  p.grounded = false;
  // 옆으로: 막히면 되돌리고 튕긴다
  const nx = p.x + p.vx * dt;
  if (box(nx, p.y, p.z)) p.vx = -p.vx * p.bounce;
  else p.x = nx;
  const ny = p.y + p.vy * dt;
  if (box(p.x, ny, p.z)) {
    if (!space) land(p, "vy");
    else p.vy = -p.vy * p.bounce;
  } else p.y = ny;
  if (!space || p.z === undefined) return;
  const nz = p.z + p.vz * dt;
  if (box(p.x, p.y, nz)) {
    // 바닥 아래로 들어갔으면 (지형이 솟은 곳으로 미끄러져 왔다) 바닥 위로 올린다
    const f = blocks.floor?.(p.x, p.y) ?? 0;
    if (p.z - half < f) p.z = f + half;
    land(p, "vz");
  } else p.z = nz;
}

/** 멈춘 조각 바로 아래가 아직 막혀 있는가 (받치던 몸이 떠났으면 다시 떨어진다) */
function resting(p: Piece, half: number, blocks: Blocks) {
  const s = SUPPORT;
  if (p.z === undefined) return blocks.hits(p.x - half, p.y - half + s, p.x + half, p.y + half + s);
  return (blocks.floor?.(p.x, p.y) ?? 0) >= p.z - half - s || blocks.hits(p.x - half, p.y - half, p.x + half, p.y + half, p.z - half - s, p.z + half - s);
}
/** 아래를 살피는 깊이 (px) */
const SUPPORT = 0.5;

/** 위아래로 막혔다: 떨어지던 중이면 바닥에 닿은 것 (느리면 튀지 않는다), 오르던 중이면 천장에서 튕긴다 */
function land(p: Piece, k: "vy" | "vz") {
  const falling = k === "vy" ? p.vy > 0 : p.vz < 0;
  p[k] = -p[k] * p.bounce;
  if (!falling) return;
  p.grounded = true;
  if (Math.abs(p[k]) < SETTLE) p[k] = 0;
}

/** 3D 조각의 자세: 축 (ax, ay, az) 둘레로 angle 도 돌린 쿼터니언 [x, y, z, w] */
export function pieceTurn(p: Piece): [number, number, number, number] {
  const r = ((p.angle % 360) * Math.PI) / 360, s = Math.sin(r);
  return [p.ax * s, p.ay * s, p.az * s, Math.cos(r)];
}
