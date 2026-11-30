// 기능 모듈 rigid3d: 3D 강체 물리 세계(Rapier 3D 결정론 빌드)에서 body3d 엔티티가 쌓이고 구르고 넘어지고, car 엔티티는 바퀴 넷으로 달린다.
import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import { core, fieldCol, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { cosSin } from "../../engine/sim/math.ts";
import { emits, num, opt, stageOf, system, tags } from "../../engine/sim/params.ts";
import { resolvePrefab } from "../../engine/sim/prefabs.ts";
import type { ComponentDecl, Ctx, GameDef, SystemRegistry } from "../../engine/sim/types.ts";

// WASM 을 올린다 (한 번, 이 모듈을 켠 게임만). 끝나야 시스템이 돌 수 있어서 모듈을 불러오는 쪽이 여기서 기다린다
await RAPIER.init();

const KINDS = ["dynamic", "fixed", "kinematic"] as const;
type Kind = (typeof KINDS)[number];

const SPACE: ComponentDecl = {
  fields: { gx: 0, gy: 0, gz: -1500, friction: 0.8 },
  doc: "3D 물리 세계: 중력 (gx, gy, gz) px/s² (아래가 -z) 와 땅의 마찰 friction. 씬에 이 컴포넌트를 가진 엔티티를 하나 두면 그 씬의 body3d 엔티티가 이 세계에서 움직인다. 땅은 지형(terrain)이 있으면 그 면, 없으면 z 0 의 평평한 바닥이다 (처음 한 번 만든다)",
};
const BODY: ComponentDecl = {
  fields: { kind: "dynamic", bounce: 0, friction: 0.5, density: 1, turn: true, ball: false },
  doc: "3D 강체 (height 와 함께): collider(바닥 평면의 네모·원)를 height.tall 만큼 세운 상자·원기둥으로 (ball 이면 지름 collider.w 인 공) 물리 세계(space3d)에서 부딪힌다. kind 는 dynamic(힘을 받는다)·fixed(안 움직이는 건물·경사로)·kinematic(다른 시스템이 옮기는 대로 밀고 지나간다: move3d 로 걷는 사람). pos·vel·height.z·vz 와 자세 tilt 는 물리가 매 틱 쓰고 (tilt 가 없으면 붙인다), 게임이 고치면 그 값에서 이어 간다 (tilt 를 고치면 돌던 것은 멈춘다). 처음 자세는 tilt, 없으면 look.angle 만큼 돌린 것. bounce(탄성 0~1)·friction(마찰)·density(밀도)·turn(false 면 돌지 않는다)·kind·collider·tall 은 만들 때 값",
};
const CAR: ComponentDecl = {
  fields: { gas: 0, steer: 0, brake: 0, power: 900, top: 700, stop: 1400, lock: 30, grip: 2, spring: 120, wheel: 9, ride: 8, speed: 0, wheels: 0 },
  doc: "차 (dynamic body3d 와 함께): 몸 네 귀퉁이 아래 바퀴 넷이 땅을 짚고 달린다 (앞이 +x, 바퀴는 반지름 wheel px, 서스펜션 길이 ride px·세기 spring). 게임이 매 틱 gas(-1 후진 ~ 1 전진)·steer(-1 ~ 1, 위에서 보아 시계 방향이 +)·brake(0~1) 를 쓰면 가속 power·제동 stop (px/s²), 최고 속력 top (px/s, 가까워질수록 가속이 준다), 앞바퀴 꺾는 각 lock(도), 미끄러지지 않는 힘 grip 으로 움직인다. speed(앞쪽 속력 px/s, 후진은 −)·wheels(땅에 닿은 바퀴 수)는 물리가 쓴다. 몸 상자는 바퀴 반지름만큼 떠 있고 무게중심이 낮다 (그림의 바퀴는 발 높이에 그린다)",
};
/** 내부 상태: 물리 엔진의 세계 통째 (접촉 기억까지). State 에 들어 있어야 되감기·저장·씬 겹치기 뒤에도 똑같이 이어 간다 */
const SPACE_STATE: ComponentDecl = { fields: { snap: "" }, doc: "rigid3d 내부 상태: 물리 세계 스냅샷 (base64, 자동으로 붙음)" };
const BODY_STATE: ComponentDecl = { fields: { handle: -1 }, doc: "rigid3d 내부 상태: 물리 세계 안의 몸 번호 (자동으로 붙음)" };
const STUCK: ComponentDecl = { fields: { ticks: 0 }, doc: "upright 가 세울 차 (car 와 함께 프리팹에 붙인다): ticks 는 넘어져 있던 틱 수" };

const PX_PER_METER = 100; // 물리 엔진의 길이 단위: 허용 오차·잠들기 기준을 px 크기에 맞춘다
const TILT_SLACK = 1e-5; // fixed·kinematic 몸의 자세를 "안 고쳤다" 고 보는 차이 (f32 반올림보다 크게)
const SLAB = 1e5; // 지형이 없는 씬의 바닥 판: 월드 밖으로 이만큼 더 넓고 이만큼 두껍다
const FIRM = 1e5; // 서스펜션이 낼 수 있는 힘의 한계 (몸무게의 배수): 사실상 한계 없이 차를 받친다
const DAMP_RATIO = 0.7; // 서스펜션 감쇠: 출렁이지 않는 값(√spring)의 몇 배인가
const UPRIGHT = { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 }; // 원기둥(축이 y)을 z 로 세우는 회전

type Quat = { x: number; y: number; z: number; w: number };

/** base64 글자 표 (글자 코드) */
const B64 = Uint8Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/", (ch) => ch.charCodeAt(0));
const PAD = "=".charCodeAt(0);
const ascii = new TextDecoder();
/** 바이트 → base64. 스냅샷(수백 KB)을 매 틱 바꾸므로 글자를 이어 붙이지 않고 글자 코드 배열을 한 번에 글로 만든다 */
const encode = (bytes: Uint8Array): string => {
  const n = bytes.length, out = new Uint8Array(Math.ceil(n / 3) * 4);
  let o = 0;
  for (let i = 0; i < n; i += 3) {
    const a = bytes[i], b = i + 1 < n ? bytes[i + 1] : 0, c = i + 2 < n ? bytes[i + 2] : 0;
    out[o++] = B64[a >> 2];
    out[o++] = B64[((a & 3) << 4) | (b >> 4)];
    out[o++] = i + 1 < n ? B64[((b & 15) << 2) | (c >> 6)] : PAD;
    out[o++] = i + 2 < n ? B64[c & 63] : PAD;
  }
  return ascii.decode(out);
};
const decode = (text: string): Uint8Array => {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

/** 지금 살아 있는 세계 (State 밖의 캐시일 뿐이다: State 의 스냅샷과 다르면 버리고 스냅샷에서 되살린다) */
let live: { world: RAPIER.World; snap: string } | undefined;
const queue = new RAPIER.EventQueue(true);

/** 땅: 지형의 삼각형 면 (칸을 나누는 대각선은 그림·terrainHeight 와 같다, 땅이 없는 칸은 뺀다), 지형이 없으면 윗면이 z 0 인 판 */
function addGround(world: RAPIER.World, def: GameDef, friction: number) {
  const t = def.terrain;
  if (!t) {
    const hx = def.world.width / 2 + SLAB, hy = def.world.height / 2 + SLAB;
    world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, SLAB / 2).setTranslation(def.world.width / 2, def.world.height / 2, -SLAB / 2).setFriction(friction));
    return;
  }
  const rows = t.heights.length, cols = t.heights[0]?.length ?? 0;
  const points = new Float32Array(rows * cols * 3), index: number[] = [];
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) points.set([x * t.cell, y * t.cell, t.heights[y][x] ?? 0], (y * cols + x) * 3);
  for (let y = 0; y + 1 < rows; y++)
    for (let x = 0; x + 1 < cols; x++) {
      const a = y * cols + x, b = a + 1, c = a + cols, d = c + 1;
      if ([t.heights[y][x], t.heights[y][x + 1], t.heights[y + 1][x], t.heights[y + 1][x + 1]].some((h) => typeof h !== "number")) continue;
      index.push(a, b, d, a, d, c);
    }
  if (index.length) world.createCollider(RAPIER.ColliderDesc.trimesh(points, new Uint32Array(index)).setFriction(friction));
}

function worldFor(snap: string, def: GameDef, gravity: RAPIER.Vector, friction: number, dt: number): RAPIER.World {
  if (!live || live.snap !== snap) {
    live?.world.free();
    let world: RAPIER.World;
    if (snap === "") {
      world = new RAPIER.World(gravity);
      world.lengthUnit = PX_PER_METER;
      addGround(world, def, friction);
    } else world = RAPIER.World.restoreSnapshot(decode(snap));
    world.lengthUnit = PX_PER_METER;
    live = { world, snap };
  }
  live.world.gravity = gravity;
  live.world.timestep = dt;
  return live.world;
}

/** 엔티티가 적어 둔 자세: tilt, 없으면 look.angle 만큼 z 축 둘레로 */
function tiltOf(t: SystemTable, r: number): Quat {
  const w = numCol(t, "tilt.w");
  if (w) return { x: numCol(t, "tilt.x")?.[r] ?? 0, y: numCol(t, "tilt.y")?.[r] ?? 0, z: numCol(t, "tilt.z")?.[r] ?? 0, w: w[r] };
  const [c, s] = cosSin((numCol(t, "look.angle")?.[r] ?? 0) / 2);
  return { x: 0, y: 0, z: s, w: c };
}
const tall = (t: SystemTable, r: number) => numCol(t, "height.tall")?.[r] ?? 0;
/** 몸 가운데의 높이 (엔티티의 height.z 는 발이다) */
const midZ = (t: SystemTable, r: number) => (numCol(t, "height.z")?.[r] ?? 0) + tall(t, r) / 2;
/** 차의 몸 상자가 땅에서 떠 있는 높이 (차가 아니면 0) */
const clearance = (t: SystemTable, r: number) => Math.min(numCol(t, "car.wheel")?.[r] ?? 0, tall(t, r) / 2);

function addBody(world: RAPIER.World, t: SystemTable, r: number, events: boolean): number {
  const c = core(t);
  const kind = String(fieldCol(t, "body3d.kind")?.[r]) as Kind;
  const desc = kind === "fixed" ? RAPIER.RigidBodyDesc.fixed() : kind === "kinematic" ? RAPIER.RigidBodyDesc.kinematicPositionBased() : RAPIER.RigidBodyDesc.dynamic();
  desc.setTranslation(c.x[r], c.y[r], midZ(t, r)).setRotation(tiltOf(t, r));
  if (kind === "dynamic") desc.setLinvel(c.vx[r], c.vy[r], numCol(t, "height.vz")?.[r] ?? 0);
  if (fieldCol(t, "body3d.turn")?.[r] === false) desc.lockRotations();
  const body = world.createRigidBody(desc);
  const h = tall(t, r), up = clearance(t, r), density = numCol(t, "body3d.density")?.[r] ?? 1;
  let shape: RAPIER.ColliderDesc;
  if (c.shape[r] !== "circle") shape = RAPIER.ColliderDesc.cuboid(c.w[r] / 2, c.h[r] / 2, (h - up) / 2).setTranslation(0, 0, up / 2);
  else if (fieldCol(t, "body3d.ball")?.[r] === true) shape = RAPIER.ColliderDesc.ball(c.w[r] / 2);
  else shape = RAPIER.ColliderDesc.cylinder(h / 2, c.w[r] / 2).setRotation(UPRIGHT);
  shape.setRestitution(numCol(t, "body3d.bounce")?.[r] ?? 0).setFriction(numCol(t, "body3d.friction")?.[r] ?? 0);
  if (up > 0) {
    // 차: 무게중심을 몸 상자의 바닥에 둔다 (모퉁이에서 잘 뒤집히지 않게). 무게와 도는 무게는 꽉 찬 상자의 것
    const w = c.w[r], d = c.h[r], mass = density * w * d * h;
    shape.setMassProperties(mass, { x: 0, y: 0, z: up - h / 2 }, { x: (mass * (d * d + h * h)) / 12, y: (mass * (w * w + h * h)) / 12, z: (mass * (w * w + d * d)) / 12 }, { x: 0, y: 0, z: 0, w: 1 });
  } else shape.setDensity(density);
  if (events) shape.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
  world.createCollider(shape, body);
  return body.handle;
}

const apart = (a: Quat, b: Quat) => Math.abs(a.x - b.x) > TILT_SLACK || Math.abs(a.y - b.y) > TILT_SLACK || Math.abs(a.z - b.z) > TILT_SLACK || Math.abs(a.w - b.w) > TILT_SLACK;

/** 엔티티 값을 몸에 맞춘다: 게임이 고친 값(순간 이동·밀어 주기)만 물리에 넣는다. kinematic 은 엔티티 자리로 밀며 간다 */
function push(body: RAPIER.RigidBody, t: SystemTable, r: number) {
  const c = core(t), z = midZ(t, r);
  if (body.isKinematic()) {
    body.setNextKinematicTranslation({ x: c.x[r], y: c.y[r], z });
    body.setNextKinematicRotation(tiltOf(t, r));
    return;
  }
  // 물리 값은 f32 다: 엔티티 값을 f32 로 줄여 견줘야 안 고친 값을 매 틱 다시 넣지 않는다
  const at = body.translation();
  if (at.x !== Math.fround(c.x[r]) || at.y !== Math.fround(c.y[r]) || at.z !== Math.fround(z)) body.setTranslation({ x: c.x[r], y: c.y[r], z }, true);
  const want = tiltOf(t, r), now = body.rotation();
  if (!body.isDynamic()) {
    // fixed 의 자세는 엔티티가 원본이라 (look.angle 에서 만든 값) 물리 쪽 값과 끝자리가 다를 수 있다
    if (apart(want, now)) body.setRotation(want, true);
    return;
  }
  // dynamic 의 tilt 는 물리가 쓴 값 그대로다: 달라졌으면 게임이 고친 것 (tilt 가 아직 안 붙은 첫 틱은 건너뛴다)
  if (numCol(t, "tilt.w") && (want.x !== now.x || want.y !== now.y || want.z !== now.z || want.w !== now.w)) {
    body.setRotation(want, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true); // 자세를 고쳐 놓았으면 돌던 것도 멈춘다 (세워 놓은 차가 다시 구르지 않게)
  }
  const v = body.linvel(), vz = numCol(t, "height.vz")?.[r] ?? v.z;
  if (v.x !== c.vx[r] || v.y !== c.vy[r] || v.z !== vz) body.setLinvel({ x: c.vx[r], y: c.vy[r], z: vz }, true);
}

/** 한 걸음 뒤의 몸 값을 엔티티에 쓴다 (dynamic 만: 나머지는 엔티티가 원본이다) */
function pull(ctx: Ctx, body: RAPIER.RigidBody, t: SystemTable, r: number) {
  if (!body.isDynamic()) return;
  const c = core(t), at = body.translation(), v = body.linvel(), q = body.rotation();
  c.x[r] = at.x;
  c.y[r] = at.y;
  c.vx[r] = v.x;
  c.vy[r] = v.y;
  const z = numCol(t, "height.z"), vz = numCol(t, "height.vz");
  if (z) z[r] = at.z - tall(t, r) / 2;
  if (vz) vz[r] = v.z;
  const tw = numCol(t, "tilt.w"), tx = numCol(t, "tilt.x"), ty = numCol(t, "tilt.y"), tz = numCol(t, "tilt.z");
  if (tw && tx && ty && tz) (tx[r] = q.x), (ty[r] = q.y), (tz[r] = q.z), (tw[r] = q.w);
  else ctx.addComponent(t.ids[r], "tilt", { x: q.x, y: q.y, z: q.z, w: q.w });
}

/** 차 하나를 이번 걸음만큼 몬다: 바퀴 넷을 달고 (조종 값은 엔티티에 있어 매 틱 새로 달아도 같은 결과다) 땅을 짚은 힘을 몸에 준다. 앞쪽 속력과 닿은 바퀴 수를 엔티티에 쓴다 */
function drive(world: RAPIER.World, body: RAPIER.RigidBody, t: SystemTable, r: number, dt: number) {
  const c = core(t), n = (name: string) => numCol(t, `car.${name}`)?.[r] ?? 0;
  const radius = n("wheel"), rest = n("ride"), spring = n("spring");
  const mass = (numCol(t, "body3d.density")?.[r] ?? 1) * c.w[r] * c.h[r] * tall(t, r); // addBody 가 준 무게와 같다
  const car = world.createVehicleController(body);
  car.indexUpAxis = 2;
  car.setIndexForwardAxis = 0;
  const x = Math.max(0, c.w[r] / 2 - radius), y = Math.max(0, c.h[r] / 2 - radius / 2), z = radius + rest - tall(t, r) / 2;
  const clamp = (v: number, lo: number) => Math.min(1, Math.max(lo, v));
  const steer = (n("lock") * clamp(n("steer"), -1) * Math.PI) / 180;
  // 가는 쪽 속력이 top 에 가까울수록 힘이 빠진다 (top 에서 0: 최고 속력)
  const gas = clamp(n("gas"), -1), fwd = body.linvel(), q = body.rotation();
  const along = fwd.x * (1 - 2 * (q.y * q.y + q.z * q.z)) + fwd.y * 2 * (q.x * q.y + q.w * q.z) + fwd.z * 2 * (q.x * q.z - q.w * q.y); // 몸의 앞(+x) 쪽 속력
  const fade = n("top") > 0 ? Math.max(0, 1 - Math.max(0, along * Math.sign(gas)) / n("top")) : 1;
  const force = (n("power") * gas * fade * mass) / 4, brake = (n("stop") * clamp(n("brake"), 0) * mass * dt) / 4;
  [[x, y], [x, -y], [-x, y], [-x, -y]].forEach(([wx, wy], i) => {
    car.addWheel({ x: wx, y: wy, z }, { x: 0, y: 0, z: -1 }, { x: 0, y: -1, z: 0 }, rest, radius);
    car.setWheelSuspensionStiffness(i, spring);
    car.setWheelSuspensionCompression(i, DAMP_RATIO * Math.sqrt(spring));
    car.setWheelSuspensionRelaxation(i, DAMP_RATIO * Math.sqrt(spring));
    car.setWheelMaxSuspensionTravel(i, rest);
    car.setWheelMaxSuspensionForce(i, mass * FIRM);
    car.setWheelFrictionSlip(i, n("grip"));
    car.setWheelEngineForce(i, force);
    car.setWheelBrake(i, brake);
    if (wx > 0) car.setWheelSteering(i, steer);
  });
  car.updateVehicle(dt);
  let touching = 0;
  for (let i = 0; i < 4; i++) if (car.wheelIsInContact(i)) touching++;
  const speed = numCol(t, "car.speed"), wheels = numCol(t, "car.wheels");
  if (speed) speed[r] = car.currentVehicleSpeed();
  if (wheels) wheels[r] = touching;
  world.removeVehicleController(car);
}

function run(ctx: Ctx, hitEvent: string | undefined) {
  const spaces = ctx.rows("space3d");
  if (spaces.length === 0) return;
  const { t: st, row: sr } = spaces[0];
  const snapCol = fieldCol(st, "space3d_state.snap");
  const snap = snapCol ? String(snapCol[sr]) : "";
  const g = (k: string) => numCol(st, `space3d.${k}`)?.[sr] ?? 0;
  const world = worldFor(snap, ctx.def, { x: g("gx"), y: g("gy"), z: g("gz") }, g("friction"), ctx.dt);
  live = undefined; // 여기부터 세계를 고친다: 도중에 멈추면 캐시를 버려 스냅샷에서 다시 살린다
  // 엔티티 → 몸: 없는 몸은 만들고 (ctx.rows 순서), 엔티티가 사라진 몸은 지운다
  const owner = new Map<number, { t: SystemTable; row: number }>();
  for (const { t, row } of ctx.rows("body3d")) {
    if (!ctx.alive(t.ids[row])) continue;
    const handles = numCol(t, "body3d_state.handle");
    let handle = snap !== "" && handles ? handles[row] : -1; // 새 세계면 옛 번호는 버린다
    let body = handle >= 0 ? world.getRigidBody(handle) : undefined;
    if (!body) {
      handle = addBody(world, t, row, hitEvent !== undefined);
      body = world.getRigidBody(handle);
      if (handles) handles[row] = handle;
      else ctx.addComponent(t.ids[row], "body3d_state", { handle });
    } else push(body, t, row);
    owner.set(handle, { t, row });
  }
  const gone: RAPIER.RigidBody[] = [];
  world.forEachRigidBody((b) => void (owner.has(b.handle) || gone.push(b)));
  for (const b of gone) world.removeRigidBody(b);
  for (const [handle, { t, row }] of owner) {
    const body = world.getRigidBody(handle);
    const gas = numCol(t, "car.gas"), speed = numCol(t, "car.speed");
    if (!gas || !body.isDynamic()) continue;
    // 가만히 선 차는 잠든다 (물리가 건너뛴다). 밟으면 깨우고, 잠든 동안은 바퀴 힘을 주지 않는다 (받아도 움직이지 않고 속도 값만 남는다)
    if (gas[row] !== 0) body.wakeUp();
    if (!body.isSleeping()) drive(world, body, t, row, ctx.dt);
    else if (speed) speed[row] = 0;
  }

  world.step(queue);

  for (const [handle, { t, row }] of owner) pull(ctx, world.getRigidBody(handle), t, row);
  const hits: [number, number][] = [];
  queue.drainCollisionEvents((h1, h2, started) => {
    const a = world.getCollider(h1)?.parent(), b = world.getCollider(h2)?.parent();
    const ea = a && owner.get(a.handle), eb = b && owner.get(b.handle);
    if (started && ea && eb) hits.push([ea.t.ids[ea.row], eb.t.ids[eb.row]].sort((x, y) => x - y) as [number, number]);
  });
  if (hitEvent !== undefined) for (const [a, b] of hits.sort((p, q) => p[0] - q[0] || p[1] - q[1])) ctx.emit(hitEvent, a, b);

  const next = encode(world.takeSnapshot());
  live = { world, snap: next };
  if (snapCol) snapCol[sr] = next;
  else ctx.addComponent(st.ids[sr], "space3d_state", { snap: next });
}

const rigid3d = system(
  { hitEvent: opt(emits()) },
  "3D 강체 물리 한 걸음: space3d 엔티티(중력)가 있는 씬에서 body3d 엔티티를 물리 세계에 넣고, 쌓이고 구르고 넘어진 결과(pos·vel·height·tilt)를 엔티티에 쓴다. car 를 가진 몸은 바퀴로 달린다. 두 body3d 가 닿기 시작하면 hitEvent(a·b = 번호가 작은 쪽·큰 쪽). dynamic body3d 엔티티에는 gravity·move·move3d 를 쓰지 않는다 (kinematic 은 옮기는 시스템을 이 앞에 둔다). Rapier 3D 결정론 빌드를 쓰므로 리플레이·되감기에서도 같은 결과다",
  (ctx, p) => run(ctx, p.hitEvent),
  {
    components: { space3d: SPACE, body3d: BODY, car: CAR, space3d_state: SPACE_STATE, body3d_state: BODY_STATE },
    topic: "3d",
    stages: () => stageOf("move")({ tag: "body3d" }),
    check: (_p, def) => {
      for (const name of Object.keys(def.prefabs)) {
        const pf = resolvePrefab(def, name), body = pf?.components?.body3d, car = pf?.components?.car;
        if (body && body.kind !== undefined && !(KINDS as readonly unknown[]).includes(body.kind)) return `prefabs.${name}.components.body3d.kind: ${KINDS.join("·")} 중 하나 ("${String(body.kind)}")`;
        if (body && [body.density, body.friction, body.bounce].some((v) => v !== undefined && (typeof v !== "number" || v < 0))) return `prefabs.${name}.components.body3d: density·friction·bounce 는 0 이상`;
        if (body && !pf?.components?.height) return `prefabs.${name}.components: body3d 는 height 와 함께 쓴다 (tall 이 몸 높이)`;
        if (car && (!body || (body.kind ?? "dynamic") !== "dynamic")) return `prefabs.${name}.components.car: dynamic body3d 와 함께 쓴다`;
        if (car && (pf?.collider?.shape ?? "rect") !== "rect") return `prefabs.${name}.collider: car 의 몸은 네모(rect)다`;
        if (car && [car.wheel, car.ride, car.spring].some((v) => v !== undefined && (typeof v !== "number" || v <= 0))) return `prefabs.${name}.components.car: wheel·ride·spring 은 0 보다 크다`;
      }
      return undefined;
    },
  },
);

const upright = system(
  { tag: tags(), ticks: num(), lift: num(), event: emits() },
  "tag 차(car·stuck)가 ticks 틱 내내 넘어져 있으면 (바퀴가 하나도 땅에 안 닿거나 옆으로 누웠다) 보던 쪽 그대로 lift 만큼 들어 바로 세우고 event(a=차)",
  (ctx, p) => {
    for (const t of ctx.tables(p.tag)) {
      const c = core(t), stuck = numCol(t, "stuck.ticks"), wheels = numCol(t, "car.wheels"), hz = numCol(t, "height.z"), vz = numCol(t, "height.vz");
      const x = numCol(t, "tilt.x"), y = numCol(t, "tilt.y"), z = numCol(t, "tilt.z"), w = numCol(t, "tilt.w");
      if (!stuck || !wheels || !hz || !vz || !x || !y || !z || !w) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const up = 1 - 2 * (x[r] * x[r] + y[r] * y[r]); // 몸의 위(+z)가 하늘을 보는 정도
        stuck[r] = wheels[r] === 0 || up < 0.5 ? stuck[r] + 1 : 0;
        if (stuck[r] < p.ticks) continue;
        const len = Math.sqrt(z[r] * z[r] + w[r] * w[r]);
        [x[r], y[r], z[r], w[r]] = len > 0 ? [0, 0, z[r] / len, w[r] / len] : [0, 0, 0, 1];
        [c.vx[r], c.vy[r], vz[r], stuck[r]] = [0, 0, 0, 0];
        hz[r] += p.lift;
        ctx.emit(p.event, t.ids[r]);
      }
    }
  },
  { components: { stuck: STUCK }, topic: "3d", stages: stageOf("place") },
);

export const systems: SystemRegistry = { rigid3d, upright };
