// shoot 모듈 테스트: 자동·버튼, 고리·조준·나란히·바라보는 쪽, 단계(states)·사거리(reach)·onlyIf·준비 동작(windupTicks)
import assert from "node:assert/strict";
import { test } from "node:test";
import { has, withSystemComponents } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef, State, SystemRef } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { angleOf } from "../../engine/sim/math.ts";
import { systems as mod } from "./index.ts";

const systems = { ...builtinSystems, ...mod };
const world = (uses: SystemRef[], targetX = 300): GameDef =>
  withSystemComponents(
    {
      id: "g",
      title: "g",
      description: "g",
      tickRate: 60,
      world: { width: 800, height: 400, background: "#000" },
      actions: { fire: { keys: [] }, up: { keys: [] } },
      vars: {},
      components: { gun: {}, hero: {}, bullet: {}, power: { ticks: 0 } },
      prefabs: {
        gun: { components: { gun: {} }, collider: { w: 10, h: 10 }, facing: -1 },
        hero: { components: { hero: {} }, collider: { w: 10, h: 10 } },
        bullet: { components: { bullet: {} }, collider: { w: 2, h: 2 } },
      },
      initial: [
        { prefab: "gun", pos: { x: 100, y: 100 } },
        { prefab: "hero", pos: { x: targetX, y: 100 } },
      ],
      systems: uses,
    },
    systems,
  ).def;
const run = (def: GameDef, inputs: string[][]) => {
  let s: State = createState(def, 1);
  for (const i of inputs) s = step(def, systems, s, i);
  return s;
};
const idle = (n: number): string[][] => Array(n).fill([]);
const bullets = (s: State) => entities(s).filter((e) => has(e, "bullet"));
const base = { tag: "gun", shot: "bullet", speed: 100 };

test("자동 고리: everyTicks 틱마다 count 발, 360 도로 고르게", () => {
  const def = world([{ use: "shoot", with: { ...base, count: 8, everyTicks: 10, spread: 360 } }]);
  assert.deepEqual(validateDef(def, systems), []);
  assert.equal(bullets(run(def, idle(1))).length, 8); // 0 틱에 한 번
  assert.equal(bullets(run(def, idle(11))).length, 16);
  assert.ok(bullets(run(def, idle(1))).every((b) => Math.round(Math.sqrt(b.vel.x * b.vel.x + b.vel.y * b.vel.y)) === 100));
});

test("조준: aimAt 쪽, reach 밖이면 쏘지 않는다", () => {
  const [b] = bullets(run(world([{ use: "shoot", with: { ...base, everyTicks: 10, aimAt: "hero" } }]), idle(1)));
  assert.ok(Math.abs(b.vel.x - 100) < 1e-9 && Math.abs(b.vel.y) < 1e-9, `vel ${b.vel.x},${b.vel.y}`);
  const reach = (x: number) => bullets(run(world([{ use: "shoot", with: { ...base, everyTicks: 10, aimAt: "hero", reach: 150 } }], x), idle(30))).length;
  assert.equal(reach(500), 0);
  assert.equal(reach(200), 3);
});

test("나란히: gap 이면 기준 방향 옆으로 나란히, muzzle 만큼 앞에서", () => {
  const s = run(world([{ use: "shoot", with: { ...base, everyTicks: 10, aim: "up", count: 2, gap: 12, muzzle: 6 } }]), idle(1));
  assert.deepEqual(bullets(s).map((b) => [b.pos.x, b.pos.y, b.vel.x, b.vel.y]), [[94, 94, 0, -100], [106, 94, 0, -100]]);
});

test("버튼: 누르는 동안만, 엔티티마다 everyTicks 틱 간격으로, 바라보는 쪽(upAction 이면 위)", () => {
  const def = world([{ use: "shoot", with: { ...base, everyTicks: 10, action: "fire", aim: "facing", upAction: "up" } }]);
  assert.deepEqual(validateDef(def, systems), []);
  assert.equal(bullets(run(def, idle(30))).length, 0);
  const s = run(def, Array(25).fill(["fire"]));
  assert.equal(bullets(s).length, 3, "0·10·20 틱");
  assert.ok(bullets(s).every((b) => b.vel.x === -100), "facing -1 쪽");
  const [u] = bullets(run(def, [["fire", "up"]]));
  assert.equal(u.vel.y, -100);
});

test("거르기: fsm.state 가 states 밖이면(fsm 이 없어도) 안 쏘고, onlyIf 필드가 0 이면 안 쏜다", () => {
  const phased = world([{ use: "shoot", with: { ...base, everyTicks: 10, states: ["angry", "fury"] } }]);
  assert.deepEqual(validateDef(phased, systems), []);
  assert.equal(bullets(run(phased, idle(30))).length, 0);
  const gun = (name: string): GameDef => ({ ...phased, prefabs: { ...phased.prefabs, gun: { ...phased.prefabs.gun, components: { gun: {}, fsm: { state: name } } } } });
  assert.equal(bullets(run(gun("calm"), idle(30))).length, 0);
  assert.equal(bullets(run(gun("fury"), idle(30))).length, 3);
  assert.equal(bullets(run(world([{ use: "shoot", with: { ...base, everyTicks: 10, onlyIf: "power.ticks" } }]), idle(30))).length, 0);
  assert.equal(bullets(run(world([{ use: "shoot", with: { ...base, everyTicks: 10, skipIf: "power.ticks" } }]), idle(30))).length, 3);
});

test("lift: 조준 방향을 왼쪽·오른쪽 어느 쪽이든 위로 들어 올린다", () => {
  const right = bullets(run(world([{ use: "shoot", with: { ...base, everyTicks: 10, aimAt: "hero", lift: 45 } }], 300), idle(1)))[0];
  assert.ok(right.vel.x > 0 && right.vel.y < 0 && Math.abs(right.vel.x + right.vel.y) < 1e-6, `오른쪽 ${right.vel.x},${right.vel.y}`);
  const left = bullets(run(world([{ use: "shoot", with: { ...base, everyTicks: 10, aimAt: "hero", lift: 45 } }], 0), idle(1)))[0];
  assert.ok(left.vel.x < 0 && left.vel.y < 0 && Math.abs(left.vel.x - left.vel.y) < 1e-6, `왼쪽 ${left.vel.x},${left.vel.y}`);
});

test("lob: 중력 lob 으로 대상 거리에 떨어지는 속도로 던진다 (가까우면 느리게, 멀면 빠르게)", () => {
  const vx = (x: number) => bullets(run(world([{ use: "shoot", with: { ...base, speed: 1000, everyTicks: 10, aimAt: "hero", lift: 45, lob: 900 } }], x), idle(1)))[0];
  for (const tx of [160, 300]) {
    const b = vx(tx);
    // 45° 로 던지면 비행 시간 t = 2·vy/g, 수평 거리 = vx·t 가 대상까지 거리와 같다
    const range = (b.vel.x * 2 * -b.vel.y) / 900;
    assert.ok(Math.abs(range - (tx - 100)) < 1e-6, `대상 ${tx - 100}px, 낙하 ${range}`);
  }
  assert.ok(vx(160).vel.x < vx(300).vel.x);
});

test("lineOfSight: aimAt 사이를 solid 타일이 가리면 쏘지 않는다", () => {
  const sight = (wallCol: number) => {
    const def = world([{ use: "shoot", with: { ...base, everyTicks: 10, aimAt: "hero", lineOfSight: true } }]);
    const row = Array.from({ length: 16 }, (_, i) => (i === wallCol ? "#" : ".")).join("");
    def.tilemap = { tileSize: 50, legend: { "#": { solid: true } }, rows: Array(8).fill(row) };
    assert.deepEqual(validateDef(def, systems), []);
    return bullets(run(def, idle(1))).length;
  };
  // 총 x 100, 대상 x 300, 칸 50px
  assert.equal(sight(1), 1, "벽이 총 뒤(x 50~100)면 쏜다");
  assert.equal(sight(3), 0, "사이(x 150~200)에 벽이 있으면 쏘지 않는다");
  assert.equal(sight(4), 0, "사이(x 200~250)에 벽이 있으면 쏘지 않는다");
  assert.equal(sight(10), 1, "벽이 대상 너머면 쏜다");
});

test("trigger press: 누르고 있어도 한 발, 뗐다 다시 눌러야 또 쏜다", () => {
  const def = world([{ use: "shoot", with: { ...base, everyTicks: 4, action: "fire", aim: "facing", trigger: "press" } }]);
  assert.deepEqual(validateDef(def, systems), []);
  assert.equal(bullets(run(def, Array(30).fill(["fire"]))).length, 1, "꾹 누르면 한 발");
  const taps = Array.from({ length: 30 }, (_, i) => (i % 6 < 3 ? ["fire"] : []));
  assert.equal(bullets(run(def, taps)).length, 5, "6틱마다 다시 누르면 5발");
});

test("diagonalUp: 위와 옆을 함께 누르면 바라보는 쪽 위 45°, 위만 누르면 바로 위", () => {
  const def = world([{ use: "shoot", with: { ...base, everyTicks: 4, action: "fire", aim: "facing", upAction: "up", diagonalUp: true } }]);
  def.actions = { ...def.actions, left: { keys: [] }, right: { keys: [] } };
  assert.deepEqual(validateDef(def, systems), []);
  const [d] = bullets(run(def, [["fire", "up", "left"]]));
  assert.ok(Math.abs(d.vel.x + 100 * Math.SQRT1_2) < 1e-9 && Math.abs(d.vel.y + 100 * Math.SQRT1_2) < 1e-9, `대각선 ${d.vel.x},${d.vel.y}`);
  const [u] = bullets(run(def, [["fire", "up"]]));
  assert.equal(u.vel.x, 0);
  assert.equal(u.vel.y, -100);
});

test("upSkipIf: 그 필드가 0 보다 크면 upAction 을 눌러도 위로 겨누지 않는다", () => {
  const def = world([{ use: "shoot", with: { ...base, everyTicks: 4, action: "fire", aim: "facing", upAction: "up", upSkipIf: "power.ticks" } }]);
  def.prefabs.gun.components = { gun: {}, power: { ticks: 5 } };
  assert.deepEqual(validateDef(def, systems), []);
  const [b] = bullets(run(def, [["fire", "up"]]));
  assert.equal(b.vel.y, 0);
  assert.equal(b.vel.x, -100);
});

test("downAction: 아래만 누르면 바로 아래, diagonalDown 이면 옆과 함께 바라보는 쪽 아래 45°, downSkipIf 필드 > 0 이면 못 겨눔", () => {
  const def = world([{ use: "shoot", with: { ...base, everyTicks: 4, action: "fire", aim: "facing", downAction: "down", diagonalDown: true } }]);
  def.actions = { ...def.actions, down: { keys: [] }, left: { keys: [] }, right: { keys: [] } };
  assert.deepEqual(validateDef(def, systems), []);
  const [d] = bullets(run(def, [["fire", "down"]]));
  assert.equal(d.vel.x, 0);
  assert.equal(d.vel.y, 100);
  const [g] = bullets(run(def, [["fire", "down", "left"]]));
  assert.ok(Math.abs(g.vel.x + 100 * Math.SQRT1_2) < 1e-9 && Math.abs(g.vel.y - 100 * Math.SQRT1_2) < 1e-9, `대각선 ${g.vel.x},${g.vel.y}`);
  const skip = world([{ use: "shoot", with: { ...base, everyTicks: 4, action: "fire", aim: "facing", downAction: "down", downSkipIf: "power.ticks" } }]);
  skip.actions = { ...skip.actions, down: { keys: [] } };
  skip.prefabs.gun.components = { gun: {}, power: { ticks: 5 } };
  const [b] = bullets(run(skip, [["fire", "down"]]));
  assert.equal(b.vel.y, 0);
  assert.equal(b.vel.x, -100);
});

test("총 자리: pivot 만큼 옮긴 자리(x 는 바라보는 쪽으로 뒤집힘)에서 muzzle 만큼 앞", () => {
  const at = (aim: string) =>
    bullets(run(world([{ use: "shoot", with: { ...base, everyTicks: 10, aim, muzzle: 6, pivot: [4, -10] } }]), idle(1))).map((b) => [b.pos.x, b.pos.y]);
  assert.deepEqual(at("facing"), [[90, 90]], "왼쪽을 보는 총: x 100 - 4 - 6, y 100 - 10");
  assert.deepEqual(at("up"), [[96, 84]]);
});

test("pawn: 버튼 사격은 그 플레이어가 누를 때만 쏜다", () => {
  const def = world([{ use: "shoot", with: { ...base, everyTicks: 10, action: "fire", aim: "facing", upAction: "up" } }]);
  def.players = { count: 2 };
  def.prefabs.gun.components = { gun: {}, pawn: { player: 2 } };
  assert.deepEqual(validateDef(def, systems), []);
  assert.equal(bullets(run(def, [["fire"]])).length, 0, "1번이 눌러도 쏘지 않는다");
  const [b] = bullets(run(def, [["2:fire", "up"]]));
  assert.equal(b.vel.y, 0, "위 겨누기도 그 플레이어의 입력만: 1번의 up 은 듣지 않는다");
  assert.equal(bullets(run(def, [["2:fire", "2:up"]]))[0].vel.y, -100);
});

test("everyBeats: 배경음악 박자마다 한 번 (bpm 120·60틱 = 30틱에 한 박), 곡이 없으면 쏘지 않는다", () => {
  const def: GameDef = { ...world([{ use: "shoot", with: { ...base, everyBeats: 1 } }]), music: { m: { file: "m", bpm: 120 } }, bgm: "m" };
  assert.deepEqual(validateDef(def, systems), []);
  // 0·30·60·90 틱에 박자 (첫 틱이 첫 박)
  assert.equal(bullets(run(def, idle(91))).length, 4);
  assert.equal(bullets(run(def, idle(90))).length, 3);
  const half: GameDef = { ...def, systems: [{ use: "shoot", with: { ...base, everyBeats: 0.5 } }] };
  assert.equal(bullets(run(half, idle(91))).length, 7);
  const silent: GameDef = { ...def, bgm: undefined };
  assert.equal(bullets(run(silent, idle(91))).length, 0);
});

test("everyTicks·everyBeats 는 하나만, 버튼 사격은 everyTicks", () => {
  const errs = (w: Record<string, unknown>) => validateDef(world([{ use: "shoot", with: { ...base, ...w } }]), systems).join("\n");
  assert.match(errs({}), /everyTicks 와 everyBeats 중 하나만/);
  assert.match(errs({ everyTicks: 10, everyBeats: 1 }), /everyTicks 와 everyBeats 중 하나만/);
  assert.match(errs({ action: "fire", everyTicks: 5, everyBeats: 1 }), /action\(버튼 사격\)에는 everyTicks 만/);
  assert.match(errs({ everyBeats: 1 }), /bpm 이 있는 곡/);
  const def: GameDef = { ...world([{ use: "shoot", with: { ...base, everyBeats: 0 } }]), music: { m: { file: "m", bpm: 120 } } };
  assert.match(validateDef(def, systems).join("\n"), /everyBeats 는 양수/);
});

test("준비 동작: windupTicks 면 쏠 차례에 windupEvent 를 내고 그만큼 뒤에 쏜다, 그 사이 조건이 사라지면 안 쏜다", () => {
  const w = { ...base, everyTicks: 20, windupTicks: 6, windupEvent: "aim", onlyIf: "power.ticks" };
  const def = world([{ use: "shoot", with: w }]);
  def.prefabs.gun.components = { gun: {}, power: { ticks: 1 } };
  assert.deepEqual(validateDef(def, systems), []);
  let s: State = createState(def, 1);
  const warned: number[] = [], fired: number[] = [];
  for (let i = 0; i < 50; i++) {
    const before = bullets(s).length;
    s = step(def, systems, s, []);
    if (s.events.some((e) => e.type === "aim")) warned.push(i);
    if (bullets(s).length > before) fired.push(i);
  }
  assert.deepEqual(warned, [0, 20, 40]);
  assert.deepEqual(fired, [6, 26, 46], "예고 windupTicks 틱 뒤에 쏜다");
  // 예고 뒤 조건(onlyIf)이 사라지면 쏘지 않는다: power 가 3 틱 만에 0 이 된다
  const fading = world([{ use: "shoot", with: w }, { use: "countdown", with: { field: "power.ticks" } }]);
  fading.prefabs.gun.components = { gun: {}, power: { ticks: 3 } };
  const t = run(fading, idle(12));
  assert.equal(bullets(t).length, 0);
  assert.ok(validateDef(world([{ use: "shoot", with: { ...base, everyTicks: 5, windupTicks: 5 } }]), systems).length > 0, "windupTicks 는 everyTicks 보다 작게");
});

test("쓸어 쏘기: sweep 이면 누르고 있는 동안 조준이 바뀌어도 한 발마다 sweep 도씩만 돌고, 끊었다 쏘면 바로 그 방향", () => {
  const def = world([{ use: "shoot", with: { ...base, everyTicks: 2, action: "fire", aim: "facing", upAction: "up", sweep: 30 } }]);
  assert.deepEqual(validateDef(def, systems), []);
  // 왼쪽(facing -1)을 보고 쏘다가 위를 누른다: -180 → -90 을 30 도씩
  const s = run(def, [...Array(4).fill(["fire"]), ...Array(8).fill(["fire", "up"])]);
  const dirs = bullets(s).map((b) => angleOf(b.vel.x, b.vel.y));
  assert.deepEqual(dirs, [180, 180, -150, -120, -90, -90]);
  const snap = run(def, [["fire"], [], [], [], [], [], ["fire", "up"]]);
  assert.deepEqual(bullets(snap).map((b) => Math.round(b.vel.y)), [0, -100], "쉬었다 쏘면 바로 위로");
  assert.ok(validateDef(world([{ use: "shoot", with: { ...base, everyTicks: 5, sweep: 10 } }]), systems).length > 0, "sweep 은 버튼 사격에만");
});

test("쓸어 쏘기: -180/180 을 넘어 돌아도 가까운 쪽으로 돌고 저장 방향은 -180 초과 180 이하", () => {
  const def = world([{ use: "shoot", with: { ...base, everyTicks: 2, action: "fire", aim: "facing", upAction: "up", sweep: 30 } }]);
  def.prefabs.gun.components = { gun: {}, shooter: { last: 0, angle: 150 } };
  const s = run(def, Array(9).fill(["fire", "up"]));
  assert.deepEqual(bullets(s).map((b) => angleOf(b.vel.x, b.vel.y)), [180, -150, -120, -90]);
  const gun = entities(s).find((e) => has(e, "gun"));
  assert.equal(gun?.components.shooter?.angle, -90);
});

test("쓸어 쏘기: 같은 tag 의 다른 버튼 사격 줄로 쏜 방향에서 이어 돈다", () => {
  const def = world([
    { use: "shoot", with: { ...base, everyTicks: 2, action: "alt", trigger: "press", aim: "facing", upAction: "up" } },
    { use: "shoot", with: { ...base, everyTicks: 2, action: "fire", aim: "facing", upAction: "up", sweep: 30 } },
  ]);
  def.actions.alt = { keys: [] };
  // 다른 줄로 위를 쏘고 곧바로 위로 sweep 줄을 쏘면 처음부터 위 (0 도에서 쓸어 오지 않는다)
  const s = run(def, [["alt", "up"], [], ["fire", "up"]]);
  assert.deepEqual(bullets(s).map((b) => angleOf(b.vel.x, b.vel.y)), [-90, -90]);
});
