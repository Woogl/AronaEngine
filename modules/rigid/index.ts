// 기능 모듈 rigid: 강체 물리 세계(Rapier 2D 결정론 빌드)에서 body 엔티티가 쌓이고 구르고 튕긴다.
import RAPIER from "@dimforge/rapier2d-deterministic-compat";
import { core, fieldCol, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { emits, opt, stageOf, system } from "../../engine/sim/params.ts";
import { resolvePrefab } from "../../engine/sim/prefabs.ts";
import type { ComponentDecl, Ctx, SystemRegistry } from "../../engine/sim/types.ts";

// WASM 을 올린다 (한 번, 이 모듈을 켠 게임만). 끝나야 시스템이 돌 수 있어서 모듈을 불러오는 쪽이 여기서 기다린다
await RAPIER.init();

const KINDS = ["dynamic", "fixed", "kinematic"] as const;
type Kind = (typeof KINDS)[number];

const SPACE: ComponentDecl = { fields: { gx: 0, gy: 900 }, doc: "물리 세계: 중력 (gx, gy) px/s². 씬에 이 컴포넌트를 가진 엔티티를 하나 두면 그 씬의 body 엔티티가 이 세계에서 움직인다 (값을 바꾸면 중력이 바뀐다)" };
const BODY: ComponentDecl = {
  fields: { kind: "dynamic", angle: 0, spin: 0, bounce: 0, friction: 0.5, density: 1, turn: true },
  doc: "강체: collider 모양(네모·원)대로 물리 세계(space)에서 부딪힌다. kind 는 dynamic(힘을 받는다)·fixed(안 움직이는 벽·바닥)·kinematic(다른 시스템이 옮기는 대로 밀고 지나간다: 움직이는 발판). angle(도, 시계 방향)·spin(도/초)·pos·vel 은 물리가 매 틱 쓰고, 게임이 고치면 그 값에서 이어 간다. bounce(탄성 0~1)·friction(마찰)·density(밀도)·turn(false 면 돌지 않는다)·kind·collider 는 만들 때 값. look 이 있으면 그림도 angle 만큼 돈다",
};
/** 내부 상태: 물리 엔진의 세계 통째 (접촉 기억까지). State 에 들어 있어야 되감기·저장·씬 겹치기 뒤에도 똑같이 이어 간다 */
const SPACE_STATE: ComponentDecl = { fields: { snap: "" }, doc: "rigid 내부 상태: 물리 세계 스냅샷 (base64, 자동으로 붙음)" };
const BODY_STATE: ComponentDecl = { fields: { handle: -1 }, doc: "rigid 내부 상태: 물리 세계 안의 몸 번호 (자동으로 붙음)" };

const RAD = Math.PI / 180; // 도 → 라디안
const PX_PER_METER = 100; // 물리 엔진의 길이 단위: 허용 오차·잠들기 기준을 px 크기에 맞춘다
const ANGLE_SLACK = 1e-5; // fixed 몸의 각도를 "안 고쳤다" 고 보는 차이 (라디안, f32 반올림보다 크게)
const CHUNK = 0x8000; // base64 로 바꿀 때 한 번에 글자로 만드는 바이트 수 (인자 개수 한도 아래)

const encode = (bytes: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(s);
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

function worldFor(snap: string, gx: number, gy: number, dt: number): RAPIER.World {
  if (!live || live.snap !== snap) {
    live?.world.free();
    const world = snap === "" ? new RAPIER.World({ x: gx, y: gy }) : RAPIER.World.restoreSnapshot(decode(snap));
    world.lengthUnit = PX_PER_METER;
    live = { world, snap };
  }
  live.world.gravity = { x: gx, y: gy };
  live.world.timestep = dt;
  return live.world;
}

function addBody(world: RAPIER.World, t: SystemTable, r: number, events: boolean): number {
  const c = core(t);
  const kind = String(fieldCol(t, "body.kind")?.[r]) as Kind;
  const desc = kind === "fixed" ? RAPIER.RigidBodyDesc.fixed() : kind === "kinematic" ? RAPIER.RigidBodyDesc.kinematicPositionBased() : RAPIER.RigidBodyDesc.dynamic();
  desc.setTranslation(c.x[r], c.y[r]).setRotation((numCol(t, "body.angle")?.[r] ?? 0) * RAD);
  if (kind === "dynamic") desc.setLinvel(c.vx[r], c.vy[r]).setAngvel((numCol(t, "body.spin")?.[r] ?? 0) * RAD);
  if (fieldCol(t, "body.turn")?.[r] === false) desc.lockRotations();
  const body = world.createRigidBody(desc);
  const shape = c.shape[r] === "circle" ? RAPIER.ColliderDesc.ball(c.w[r] / 2) : RAPIER.ColliderDesc.cuboid(c.w[r] / 2, c.h[r] / 2);
  shape.setRestitution(numCol(t, "body.bounce")?.[r] ?? 0).setFriction(numCol(t, "body.friction")?.[r] ?? 0).setDensity(numCol(t, "body.density")?.[r] ?? 1);
  if (events) shape.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
  world.createCollider(shape, body);
  return body.handle;
}

/** 엔티티 값을 몸에 맞춘다: 게임이 고친 값(순간 이동·밀어 주기)만 물리에 넣는다. kinematic 은 엔티티 자리로 밀며 간다 */
function push(body: RAPIER.RigidBody, t: SystemTable, r: number) {
  const c = core(t);
  const angle = (numCol(t, "body.angle")?.[r] ?? 0) * RAD;
  if (body.isKinematic()) {
    body.setNextKinematicTranslation({ x: c.x[r], y: c.y[r] });
    body.setNextKinematicRotation(angle);
    return;
  }
  // 물리 값은 f32 다: 엔티티 값을 f32 로 줄여 견줘야 안 고친 값을 매 틱 다시 넣지 않는다
  const at = body.translation();
  if (at.x !== Math.fround(c.x[r]) || at.y !== Math.fround(c.y[r])) body.setTranslation({ x: c.x[r], y: c.y[r] }, true);
  if (!body.isDynamic()) {
    // fixed 의 각도는 엔티티가 원본이라 물리 쪽 값(회전으로 바꿨다 되돌린 값)과 끝자리가 다를 수 있다
    if (Math.abs(angle - body.rotation()) > ANGLE_SLACK) body.setRotation(angle, true);
    return;
  }
  if (Math.fround(angle) !== body.rotation()) body.setRotation(angle, true);
  const v = body.linvel();
  if (v.x !== c.vx[r] || v.y !== c.vy[r]) body.setLinvel({ x: c.vx[r], y: c.vy[r] }, true);
  const spin = (numCol(t, "body.spin")?.[r] ?? 0) * RAD;
  if (Math.fround(spin) !== body.angvel()) body.setAngvel(spin, true);
}

/** 한 걸음 뒤의 몸 값을 엔티티에 쓴다 (dynamic 만: 나머지는 엔티티가 원본이고 그림 각도만 맞춘다) */
function pull(body: RAPIER.RigidBody, t: SystemTable, r: number) {
  if (!body.isDynamic()) {
    const angle = numCol(t, "body.angle"), look = numCol(t, "look.angle");
    if (look && angle) look[r] = angle[r];
    return;
  }
  const c = core(t), at = body.translation(), v = body.linvel();
  c.x[r] = at.x;
  c.y[r] = at.y;
  c.vx[r] = v.x;
  c.vy[r] = v.y;
  const angle = numCol(t, "body.angle"), spin = numCol(t, "body.spin"), look = numCol(t, "look.angle");
  // 각도는 도로 적어 두고 다음 틱에 다시 라디안으로 바꿔 견준다: 같은 값이 나오도록 물리 값(f32)을 그대로 나눈다
  if (angle) angle[r] = body.rotation() / RAD;
  if (spin) spin[r] = body.angvel() / RAD;
  if (look && angle) look[r] = angle[r];
}

function run(ctx: Ctx, hitEvent: string | undefined) {
  const spaces = ctx.rows("space");
  if (spaces.length === 0) return;
  const { t: st, row: sr } = spaces[0];
  const snapCol = fieldCol(st, "space_state.snap");
  const snap = snapCol ? String(snapCol[sr]) : "";
  const world = worldFor(snap, numCol(st, "space.gx")?.[sr] ?? 0, numCol(st, "space.gy")?.[sr] ?? 0, ctx.dt);
  live = undefined; // 여기부터 세계를 고친다: 도중에 멈추면 캐시를 버려 스냅샷에서 다시 살린다
  // 엔티티 → 몸: 없는 몸은 만들고 (ctx.rows 순서), 엔티티가 사라진 몸은 지운다
  const owner = new Map<number, { t: SystemTable; row: number }>();
  for (const { t, row } of ctx.rows("body")) {
    if (!ctx.alive(t.ids[row])) continue;
    const handles = numCol(t, "body_state.handle");
    let handle = snap !== "" && handles ? handles[row] : -1; // 새 세계면 옛 번호는 버린다
    let body = handle >= 0 ? world.getRigidBody(handle) : undefined;
    if (!body) {
      handle = addBody(world, t, row, hitEvent !== undefined);
      body = world.getRigidBody(handle);
      if (handles) handles[row] = handle;
      else ctx.addComponent(t.ids[row], "body_state", { handle });
    } else push(body, t, row);
    owner.set(handle, { t, row });
  }
  const gone: RAPIER.RigidBody[] = [];
  world.forEachRigidBody((b) => void (owner.has(b.handle) || gone.push(b)));
  for (const b of gone) world.removeRigidBody(b);

  world.step(queue);

  for (const [handle, { t, row }] of owner) pull(world.getRigidBody(handle), t, row);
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
  else ctx.addComponent(st.ids[sr], "space_state", { snap: next });
}

const rigid = system(
  { hitEvent: opt(emits()) },
  "강체 물리 한 걸음: space 엔티티(중력)가 있는 씬에서 body 엔티티를 collider 모양대로 물리 세계에 넣고, 쌓이고 구르고 튕긴 결과(pos·vel·body.angle·spin)를 엔티티에 쓴다. 두 body 가 닿기 시작하면 hitEvent(a·b = 번호가 작은 쪽·큰 쪽). body 엔티티에는 gravity·move·moveAndCollide 를 쓰지 않는다 (kinematic 은 옮기는 시스템을 이 앞에 둔다). Rapier 2D 결정론 빌드를 쓰므로 리플레이·되감기에서도 같은 결과다",
  (ctx, p) => run(ctx, p.hitEvent),
  {
    components: { space: SPACE, body: BODY, space_state: SPACE_STATE, body_state: BODY_STATE },
    stages: () => stageOf("move")({ tag: "body" }),
    check: (_p, def) => {
      for (const name of Object.keys(def.prefabs)) {
        const body = resolvePrefab(def, name)?.components?.body;
        if (body && body.kind !== undefined && !(KINDS as readonly unknown[]).includes(body.kind)) return `prefabs.${name}.components.body.kind: ${KINDS.join("·")} 중 하나 ("${String(body.kind)}")`;
        if (body && [body.density, body.friction, body.bounce].some((v) => v !== undefined && (typeof v !== "number" || v < 0))) return `prefabs.${name}.components.body: density·friction·bounce 는 0 이상`;
      }
      return undefined;
    },
  },
);

export const systems: SystemRegistry = { rigid };
