// 기능 모듈 rigid: 강체 물리 세계(Rapier 2D 결정론 빌드)에서 body 엔티티가 쌓이고 구르고 튕긴다.
import RAPIER from "@dimforge/rapier2d-deterministic-compat";
import { core, fieldCol, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { cosSin } from "../../engine/sim/math.ts";
import { emits, opt, stageOf, system } from "../../engine/sim/params.ts";
import { resolvePrefab } from "../../engine/sim/prefabs.ts";
import type { ComponentDecl, Ctx, SystemRegistry } from "../../engine/sim/types.ts";

// WASM 을 올린다 (한 번, 이 모듈을 켠 게임만). 끝나야 시스템이 돌 수 있어서 모듈을 불러오는 쪽이 여기서 기다린다
await RAPIER.init();

const KINDS = ["dynamic", "fixed", "kinematic"] as const;
type Kind = (typeof KINDS)[number];

const SPACE: ComponentDecl = { fields: { gx: 0, gy: 900 }, doc: "물리 세계: 중력 (gx, gy) px/s². 씬에 이 컴포넌트를 가진 엔티티를 하나 두면 그 씬의 body 엔티티가 이 세계에서 움직인다 (값을 바꾸면 중력이 바뀐다)" };
const BODY: ComponentDecl = {
  fields: { kind: "dynamic", angle: 0, spin: 0, bounce: 0, friction: 0.5, density: 1, turn: true, drag: 0, solid: true },
  doc: "강체: collider 모양(네모·원)대로 물리 세계(space)에서 부딪힌다. kind 는 dynamic(힘을 받는다)·fixed(안 움직이는 벽·바닥)·kinematic(다른 시스템이 옮기는 대로 밀고 지나간다: 움직이는 발판). angle(도, 시계 방향)·spin(도/초)·pos·vel 은 물리가 매 틱 쓰고, 게임이 고치면 그 값에서 이어 간다. bounce(탄성: 0 이면 안 튀고 1 이면 그대로, 더 크면 더 세게 튄다. 두 몸의 평균)·friction(마찰)·density(밀도)·turn(false 면 돌지 않는다)·drag(공기 저항: 클수록 움직임·회전이 빨리 잦아든다)·solid(false 면 아무것과도 부딪히지 않고 hitEvent 도 없다: 핀으로만 이어진 줄 고리)·kind·collider 는 만들 때 값. look 이 있으면 그림도 angle 만큼 돈다",
};
/** 내부 상태: 물리 엔진의 세계 통째 (접촉 기억까지). State 에 들어 있어야 되감기·저장·씬 겹치기 뒤에도 똑같이 이어 간다 */
const SPACE_STATE: ComponentDecl = { fields: { snap: "" }, doc: "rigid 내부 상태: 물리 세계 스냅샷 (base64, 자동으로 붙음)" };
const PIN: ComponentDecl = {
  fields: {},
  doc: "핀(경첩): 이 엔티티 자리(pos)에 겹쳐 있는 두 body 를 그 점에서 잇는다. 둘은 그 점을 축으로 자유롭게 돌고 서로 부딪히지 않는다 (시소 = 받침(fixed) + 널빤지, 사슬 = 고리끼리, 매달기 = 천장(fixed) + 고리). 핀은 이은 점을 따라다니고, 핀 엔티티를 지우면 이음이 끊기며, 이은 몸이 사라지면 핀도 사라진다. 그 자리에 body 가 둘이 될 때까지 기다리고, 셋 이상이면 ctx.rows 순서로 앞의 둘",
};
const PIN_STATE: ComponentDecl = { fields: { handle: -1 }, doc: "rigid 내부 상태: 물리 세계 안의 이음 번호 (자동으로 붙음)" };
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
  const drag = numCol(t, "body.drag")?.[r] ?? 0;
  desc.setLinearDamping(drag).setAngularDamping(drag);
  const body = world.createRigidBody(desc);
  const shape = c.shape[r] === "circle" ? RAPIER.ColliderDesc.ball(c.w[r] / 2) : RAPIER.ColliderDesc.cuboid(c.w[r] / 2, c.h[r] / 2);
  shape.setRestitution(numCol(t, "body.bounce")?.[r] ?? 0).setFriction(numCol(t, "body.friction")?.[r] ?? 0).setDensity(numCol(t, "body.density")?.[r] ?? 1);
  if (fieldCol(t, "body.solid")?.[r] === false) shape.setCollisionGroups(0);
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

/** 점 (px, py) 를 엔티티 몸의 좌표(가운데가 원점, 돌기 전)로 옮긴다 */
function toLocal(t: SystemTable, r: number, px: number, py: number): { x: number; y: number } {
  const c = core(t), dx = px - c.x[r], dy = py - c.y[r];
  const [cos, sin] = cosSin(numCol(t, "body.angle")?.[r] ?? 0);
  return { x: dx * cos + dy * sin, y: dy * cos - dx * sin };
}

/** 점이 엔티티 몸(돌아간 네모·원) 안인가 */
function holds(t: SystemTable, r: number, px: number, py: number): boolean {
  const c = core(t), at = toLocal(t, r, px, py);
  if (c.shape[r] === "circle") return at.x * at.x + at.y * at.y <= (c.w[r] * c.w[r]) / 4;
  return Math.abs(at.x) <= c.w[r] / 2 && Math.abs(at.y) <= c.h[r] / 2;
}

type Owner = { t: SystemTable; row: number };

/** 핀 엔티티 → 이음: 없는 이음은 그 자리의 두 몸으로 만들고, 핀이 사라진 이음은 지우고, 몸이 사라진 핀은 지운다. 살아 있는 [핀, 이음 번호] 를 돌려준다 */
function syncPins(ctx: Ctx, world: RAPIER.World, owner: Map<number, Owner>, fresh: boolean): [Owner, number][] {
  const pins: [Owner, number][] = [];
  for (const { t, row } of ctx.rows("pin")) {
    if (!ctx.alive(t.ids[row])) continue;
    const handles = numCol(t, "pin_state.handle");
    let handle = !fresh && handles ? handles[row] : -1;
    if (handle >= 0 && world.getImpulseJoint(handle)?.handle !== handle) { // 번호의 세대까지 견준다 (빈 칸을 새 이음이 다시 쓴다)
      ctx.destroy(t.ids[row]); // 이은 몸이 사라져 이음도 없어졌다
      continue;
    }
    if (handle < 0) {
      const c = core(t), px = c.x[row], py = c.y[row];
      const under = [...owner].filter(([, o]) => holds(o.t, o.row, px, py));
      if (under.length < 2) continue;
      const [[h1, o1], [h2, o2]] = under;
      const joint = world.createImpulseJoint(RAPIER.JointData.revolute(toLocal(o1.t, o1.row, px, py), toLocal(o2.t, o2.row, px, py)), world.getRigidBody(h1), world.getRigidBody(h2), true);
      joint.setContactsEnabled(false);
      handle = joint.handle;
      if (handles) handles[row] = handle;
      else ctx.addComponent(t.ids[row], "pin_state", { handle });
    }
    pins.push([{ t, row }, handle]);
  }
  const kept = new Set(pins.map(([, handle]) => handle));
  for (const joint of world.impulseJoints.getAll()) if (!kept.has(joint.handle)) world.removeImpulseJoint(joint, true);
  return pins;
}

/** 핀을 이은 점(첫 몸에 붙은 자리)으로 옮긴다 */
function followPins(world: RAPIER.World, owner: Map<number, Owner>, pins: [Owner, number][]) {
  for (const [{ t, row }, handle] of pins) {
    const joint = world.getImpulseJoint(handle), o = owner.get(joint.body1().handle);
    if (!o) continue;
    const at = joint.anchor1(), c = core(o.t), [cos, sin] = cosSin(numCol(o.t, "body.angle")?.[o.row] ?? 0);
    core(t).x[row] = c.x[o.row] + at.x * cos - at.y * sin;
    core(t).y[row] = c.y[o.row] + at.x * sin + at.y * cos;
  }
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
  const owner = new Map<number, Owner>();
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
  const pins = syncPins(ctx, world, owner, snap === "");

  world.step(queue);

  for (const [handle, { t, row }] of owner) pull(world.getRigidBody(handle), t, row);
  followPins(world, owner, pins);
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
  "강체 물리 한 걸음: space 엔티티(중력)가 있는 씬에서 body 엔티티를 collider 모양대로 물리 세계에 넣고, 쌓이고 구르고 튕긴 결과(pos·vel·body.angle·spin)를 엔티티에 쓴다. pin 엔티티는 그 자리의 두 body 를 경첩으로 잇는다. 두 body 가 닿기 시작하면 hitEvent(a·b = 번호가 작은 쪽·큰 쪽). body 엔티티에는 gravity·move·moveAndCollide 를 쓰지 않는다 (kinematic 은 옮기는 시스템을 이 앞에 둔다). Rapier 2D 결정론 빌드를 쓰므로 리플레이·되감기에서도 같은 결과다",
  (ctx, p) => run(ctx, p.hitEvent),
  {
    components: { space: SPACE, body: BODY, pin: PIN, space_state: SPACE_STATE, body_state: BODY_STATE, pin_state: PIN_STATE },
    stages: () => stageOf("move")({ tag: "body" }),
    check: (_p, def) => {
      for (const name of Object.keys(def.prefabs)) {
        const body = resolvePrefab(def, name)?.components?.body;
        if (body && body.kind !== undefined && !(KINDS as readonly unknown[]).includes(body.kind)) return `prefabs.${name}.components.body.kind: ${KINDS.join("·")} 중 하나 ("${String(body.kind)}")`;
        if (body && [body.density, body.friction, body.bounce, body.drag].some((v) => v !== undefined && (typeof v !== "number" || v < 0))) return `prefabs.${name}.components.body: density·friction·bounce·drag 는 0 이상`;
      }
      return undefined;
    },
  },
);

export const systems: SystemRegistry = { rigid };
