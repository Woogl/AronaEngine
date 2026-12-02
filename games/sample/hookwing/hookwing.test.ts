// 게임 계약 테스트: 공통 계약 + Hookwing 의 규칙 (요청을 고정한 문장마다 테스트 하나).
import assert from "node:assert/strict";
import { test } from "node:test";
import { entitiesWith, entityCount } from "../../../engine/sim/ecs.ts";
import { angleOf, wrapAngle } from "../../../engine/sim/math.ts";
import { tileSpawns } from "../../../engine/sim/tilemap.ts";
import type { Entity, GameDef, State } from "../../../engine/sim/types.ts";
import { gameContract } from "../../../engine/test/contract.ts";
import { scenario, type Check, type Scenario } from "../../../engine/test/scenario.ts";
import { courier, keysToward } from "./bots.ts";
import { C, E, V, vars } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems } = game;
const play: GameDef = { ...def, ...def.scenes!.play } as GameDef;
const withOf = (use: string) => play.systems.find((u) => u.use === use)!.with as Record<string, number>;
const rules = withOf("courier"), jobs = withOf("deliver"), signs = withOf("guide");
const hero = (s: State) => entitiesWith(s, C.player)[0];
const num = (e: Entity, path: string) => Number(e.components[path.split(".")[0]][path.split(".")[1]]);
const flat = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));
const started = (seed = 1) => scenario({ def, systems }, { seed }).within(120, (s) => s.scene === "play", "start 를 누르면 play 씬으로 간다", "start");
/** 봇(courier)이 하게 하며 check 가 참이 될 때까지 (max 틱 안에). 틱마다 seen 을 부른다 */
const fly = (sc: Scenario, check: Check, max: number, what: string, seen?: (s: State) => void) => {
  for (let i = 0; i < max; i++) {
    if (check(sc.state, sc.events)) return sc;
    sc.hold(courier(sc.state, def), 1);
    seen?.(sc.state);
  }
  return assert.fail(`${what}: ${max} 틱 안에 안 됨 (${JSON.stringify(sc.state.vars)})`);
};
const happened = (type: string): Check => (_, evs) => evs.some((e) => e.type === type);
/** 처음 자리(탑 꼭대기)에서 뛰어내려 줄을 건 시나리오 */
const hooked = () => started().hold(["up", "line"], 20).within(60, (s) => num(hero(s), "tether.on") === 1 || hero(s).components.tether.on === true, "줄을 건다", ["up", "line"]);

gameContract(game, { bot: "courier" });

test("도시는 약 1km² 이고, 어디를 날든 State 의 엔티티 수는 둘레 크기만큼이다", () => {
  assert.ok(def.world.width / signs.meter >= 1000 && def.world.height / signs.meter >= 1000, `한 변 ${def.world.width / signs.meter} m`);
  const all = play.initial.length + tileSpawns(play).length;
  assert.ok(all > 8000, `처음 배치 ${all} 개`);
  const s = started();
  let most = entityCount(s.state);
  const from = hero(s.state).pos;
  fly(s, (st) => flat(hero(st).pos, from) > 4000, 4000, "봇이 4000px 넘게 간다", (st) => (most = Math.max(most, entityCount(st))));
  assert.ok(most < all / 8, `가장 많을 때 ${most} 개 (처음 배치 ${all} 개)`);
});

test("공중에서 줄을 누르고 있으면 앞쪽 위 건물에 줄을 걸고, 줄 길이를 넘지 않고 흔들린다", () => {
  const s = hooked();
  const me = hero(s.state), t = me.components.tether;
  const top = num(me, "height.z") + num(me, "height.tall");
  assert.ok(Number(t.z) - top > rules.minRise, `고정점이 위에 있다 (${Number(t.z)} / ${top})`);
  assert.ok(Number(t.length) <= rules.maxLen, `줄 길이 ${Number(t.length)}`);
  // 매달린 동안 몸 위끝은 늘 줄 길이 안
  for (let i = 0; i < 40; i++) {
    s.hold(["up", "line"], 1);
    const h = hero(s.state), tt = h.components.tether;
    if (tt.on !== true) break;
    const dx = h.pos.x - Number(tt.x), dy = h.pos.y - Number(tt.y), dz = num(h, "height.z") + num(h, "height.tall") - Number(tt.z);
    assert.ok(Math.sqrt(dx * dx + dy * dy + dz * dz) <= Number(tt.length) + 1, "줄 길이를 넘지 않는다");
    assert.equal(h.components.courier.pose, "swing");
    assert.ok(entitiesWith(s.state, C.rope).some((r) => Number(r.components.look.alpha) === 1), "줄이 보인다");
  }
});

test("줄을 떼면 풀리며 위로 튀어 오르고, 떨어지기 시작하면 날개를 펴 천천히 내려간다", () => {
  const s = hooked().hold(["up", "line"], 20).hold("up", 1);
  const me = hero(s.state);
  assert.equal(me.components.tether.on, false, "줄이 풀린다");
  assert.ok(num(me, "height.vz") >= rules.fling - 60, `위로 튀어 오른다 (vz ${num(me, "height.vz")})`);
  s.within(120, (st) => hero(st).components.courier.glide === true, "떨어지기 시작하면 날개를 편다", "up");
  s.hold("up", 30);
  const g = hero(s.state);
  assert.equal(g.components.courier.pose, "glide");
  assert.ok(num(g, "height.vz") >= -withOf("glide").sink - 1, `천천히 내려간다 (vz ${num(g, "height.vz")})`);
  assert.equal(entitiesWith(s.state, C.wing)[0].components.look.alpha, 1, "날개가 보인다");
});

test("땅에서 건물 벽을 향해 달리면 기어올라 지붕에 선다", () => {
  // 처음 탑에서 남쪽 길로 내려가 바닥에 선 뒤, 가장 가까운 건물 쪽으로 민다
  const s = started();
  const me0 = hero(s.state);
  s.within(900, (st) => !!hero(st).onGround && num(hero(st), "height.z") === 0, "바닥까지 내려간다", keysToward(s.state, 0, 1));
  const blocks = entitiesWith(s.state, C.building).filter((b) => num(b, "height.tall") > 200);
  const me = hero(s.state).pos;
  const wall = blocks.reduce((a, b) => (flat(b.pos, me) < flat(a.pos, me) ? b : a));
  const roof = num(wall, "height.z") + num(wall, "height.tall");
  let climbed = false;
  for (let i = 0; i < 600 && !(hero(s.state).onGround && num(hero(s.state), "height.z") >= roof - 1); i++) {
    s.hold(keysToward(s.state, wall.pos.x - hero(s.state).pos.x, wall.pos.y - hero(s.state).pos.y), 1);
    if (hero(s.state).components.courier.pose === "climb") climbed = true;
  }
  assert.ok(climbed, "벽을 기어오른다");
  assert.ok(num(hero(s.state), "height.z") >= roof - 1, `지붕에 선다 (${num(hero(s.state), "height.z")} / ${roof}, 처음 ${me0.pos.x},${me0.pos.y})`);
});

test("지붕 위 빛기둥에 닿으면 배달되고 시간이 늘며 다음 배달 곳이 선다", () => {
  const s = started().wait(2);
  const first = entitiesWith(s.state, C.drop)[0];
  assert.ok(first, "배달할 곳이 선다");
  const far = flat(first.pos, hero(s.state).pos);
  assert.ok(far >= jobs.tripMin - 1 && far <= jobs.tripMax + 1, `거리 ${far}`);
  assert.ok(num(first, "height.z") > 250, "지붕 위");
  let before = 0;
  fly(s, happened(E.delivered), 4000, "첫 배달", (st) => {
    if (vars(st)[V.parcels] === 0) before = vars(st)[V.ticksLeft];
  });
  assert.equal(vars(s.state)[V.parcels], 1);
  assert.ok(vars(s.state)[V.ticksLeft] > before + jobs.bonus * def.tickRate, "bonus 초 + 다음 길 시간");
  const next = entitiesWith(s.state, C.drop);
  assert.equal(next.length, 1);
  assert.notEqual(next[0].id, first.id);
});

test("화살표가 배달할 곳을 가리키고, 남은 거리와 높이 차이를 m 로 보여 준다", () => {
  const s = started().wait(2);
  const drop = entitiesWith(s.state, C.drop)[0], me = hero(s.state), arrow = entitiesWith(s.state, C.arrow)[0];
  const want = angleOf(drop.pos.x - me.pos.x, drop.pos.y - me.pos.y);
  const diff = wrapAngle(Number(arrow.components.look.angle) - want);
  assert.ok(Math.abs(diff) < 1, `화살표 ${Number(arrow.components.look.angle)} / 바란 쪽 ${want}`);
  assert.equal(arrow.components.look.alpha, 1);
  assert.equal(vars(s.state)[V.meters], Math.round(flat(drop.pos, me.pos) / signs.meter));
  const up = Math.round((num(drop, "height.z") - num(me, "height.z")) / signs.meter);
  assert.equal(vars(s.state)[V.rise], up >= signs.level ? `위로 ${up} m` : up <= -signs.level ? `아래로 ${-up} m` : "");
});

test("하늘의 보석에 닿으면 사라지고 보석 수와 시간이 는다", () => {
  // 봇은 보석을 일부러 줍지 않고 지나가다 닿는다 (보석 없이 다 나르는 판도 있다): 닿는 판이 나올 때까지 seed 를 바꿔 본다
  const touched = (seed: number) => {
    const s = started(seed);
    for (let i = 0; i < 9000 && s.state.scene === "play" && !(vars(s.state)[V.gems] > 0); i++) s.hold(courier(s.state, def), 1);
    return s;
  };
  const sc = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => () => touched(seed)).reduce<Scenario | undefined>((got, run) => got ?? ((s) => (vars(s.state)[V.gems] > 0 ? s : undefined))(run()), undefined);
  assert.ok(sc, "봇이 보석 하나를 줍는다 (seed 1~8 가운데)");
  assert.ok(sc.events.some((e) => e.type === E.gem));
  assert.equal(vars(sc.state)[V.gems], 1);
});

test("소포를 다 나르면 이기고 남은 초가 최고 기록이 되며, 시간이 다 되면 진다", () => {
  const s = fly(started(), (st) => st.scene !== "play", 12000, "봇이 끝까지 한다");
  assert.equal(s.state.scene, "won");
  assert.equal(vars(s.state)[V.parcels], vars(s.state)[V.quota]);
  assert.ok(vars(s.state)[V.best] > 0 && vars(s.state)[V.best] === vars(s.state)[V.seconds], `최고 기록 ${vars(s.state)[V.best]}`);
  const best = vars(s.state)[V.best];
  // 다시 시작해서 가만히 있으면 진다. 최고 기록은 남는다
  s.within(200, (st) => st.scene === "title", "처음으로", "start").within(200, (st) => st.scene === "play", "다시 시작", "start");
  assert.equal(vars(s.state)[V.parcels], 0);
  s.within(100 * def.tickRate, (st) => st.scene !== "play", "가만히 있으면 시간이 다 된다");
  assert.equal(s.state.scene, "lost");
  assert.equal(vars(s.state)[V.best], best);
});

/** 날개 시험판: 높이 z 에서 vx 로 가는 배달부 하나 (glide 는 gravity 뒤·move3d 앞, ground 면 move3d 뒤) */
const glider = (on: boolean, vx = 0, z = 3000, ground = false): GameDef => ({
    ...def,
    scenes: undefined,
    startScene: undefined,
    stream: undefined,
    tilemap: undefined,
    camera: { follow: "player", orbit: { distance: 300 } },
    prefabs: { hero: { components: { player: {}, courier: { glide: on }, height: { z, tall: 40 }, look: { angle: 90 } }, collider: { w: 20, h: 20 }, vel: { x: vx, y: 0 } } },
    initial: [{ prefab: "hero", pos: { x: 1000, y: 1000 } }],
    systems: [
      { use: "gravity", with: { tag: "player", g: 1500, axis: "z" } },
      ...(ground ? [{ use: "move3d", with: { tag: "player" } }] : []),
      { use: "glide", with: { tag: "player", sink: 120, brake: 3000, lift: 0.8, cruise: 700, drag: 0.6 } },
      ...(ground ? [] : [{ use: "move3d", with: { tag: "player" } }]),
    ],
  }) as GameDef;

test("날개(glide): 떨어지는 속력을 sink 로 줄이고 줄인 만큼 앞으로 빨라진다, 접으면 빨리 떨어진다", () => {
  const after = (on: boolean) => {
    const sc = scenario({ def: glider(on), systems });
    sc.hold([], 60);
    const e = hero(sc.state);
    return { vz: num(e, "height.vz"), z: num(e, "height.z"), vy: e.vel.y };
  };
  const on = after(true), off = after(false);
  assert.ok(Math.abs(on.vz + 120) < 1e-6, `떨어지는 속력이 sink: ${on.vz}`);
  assert.ok(on.vy > 100, `look.angle 90 쪽(+y)으로 간다 ${on.vy}`);
  assert.ok(off.vz < -1400 && on.z > off.z + 500, `날개를 접으면 빨리 떨어진다 (${on.z} / ${off.z})`);
});

test("날개(glide): 가로 속력이 cruise 보다 빠르면 cruise 쪽으로 줄고, 땅에 서면 아무 일도 안 한다", () => {
  const run = (d: GameDef, ticks: number) => {
    const sc = scenario({ def: d, systems });
    sc.hold([], ticks);
    return hero(sc.state).vel.x;
  };
  const fast = run(glider(true, 2000), 240);
  assert.ok(fast < 900 && fast > 600, `cruise 근처로 준다 ${fast}`);
  assert.equal(run(glider(true, 2000, 0, true), 30), 2000, "땅 위에서는 줄이지 않는다");
});

test("하루가 흐른다: 시계가 한낮에서 시작해 돌고, 해가 지면 가로등이 켜진다 (빛과 하늘은 같은 시계로 light.cycle 이 섞는다)", () => {
  assert.equal(play.light?.cycle?.clock, V.clock);
  const s = started(), day = withOf("daytime");
  const clock = () => Number(vars(s.state)[V.clock]);
  const lampAlpha = () => Number(entitiesWith(s.state, C.lamp)[0].components.look.alpha);
  const t0 = clock();
  assert.ok(t0 > 0.4 && t0 < day.dusk, `한낮에 시작한다 (${t0})`);
  assert.equal(lampAlpha(), 0);
  s.hold([], 60);
  assert.ok(Math.abs(clock() - t0 - 60 / day.dayTicks) < 1e-9, "dayTicks 틱에 한 바퀴");
  // 해가 진 뒤로 건너뛴다 (시계는 State 의 변수 하나다)
  vars(s.state)[V.clock] = day.dusk + day.fade;
  s.hold([], 2);
  assert.equal(lampAlpha(), 1);
  const lamps = entitiesWith(s.state, C.lamp);
  assert.ok(lamps.length > 0 && lamps.every((l) => l.components.look.alpha === 1), `둘레에 올라온 가로등 ${lamps.length}개가 모두 켜진다`);
  // 새벽이 지나면 꺼진다
  vars(s.state)[V.clock] = day.dawn + 0.01;
  s.hold([], 2);
  assert.equal(lampAlpha(), 0);
});

test("교통: 차가 도로 칸 위 오른쪽 차로로만 달리고, 교차로에서 방향을 바꾸며, 서로 겹치지 않고, 멀어지면 사라진다", () => {
  const s = started(), rule = play.systems.find((u) => u.use === "traffic")!.with as { count: number; leave: number; speed: number; lane: number; roads: string[] };
  const tm = play.tilemap!, size = tm.tileSize;
  const onRoad = (e: Entity) => rule.roads.includes(tm.legend[tm.rows[Math.floor(e.pos.y / size)]?.[Math.floor(e.pos.x / size)] ?? ""]?.prefab ?? "");
  const dirs = new Map<number, Set<number>>();
  let top = 0, moved = 0, gap = Infinity;
  for (let i = 0; i < 900; i++) {
    s.hold(courier(s.state, def), 1);
    const cars = entitiesWith(s.state, C.driver), me = hero(s.state);
    assert.ok(cars.length <= rule.count);
    for (const c of cars) {
      assert.ok(onRoad(c), `도로 밖 (${c.pos.x},${c.pos.y})`);
      assert.ok(flat(c.pos, me.pos) <= rule.leave + rule.speed, "멀어진 차는 사라진다");
      const d = c.components.driver, seen = dirs.get(c.id) ?? new Set<number>();
      dirs.set(c.id, seen.add(Number(d.dir)));
      top = Math.max(top, Number(d.speed));
      if (Number(d.speed) > 0) moved++;
      // 곧은 길을 달리는 중이면 길 가운데에서 오른쪽으로 lane 만큼 떨어져 있다 (동쪽으로 가면 남쪽 차로)
      const mid = Number(d.dir) % 2 === 0 ? c.pos.y - (Math.floor(c.pos.y / size) + 0.5) * size : (Math.floor(c.pos.x / size) + 0.5) * size - c.pos.x;
      if (Math.abs(c.vel.x) < 1e-9 !== Math.abs(c.vel.y) < 1e-9) assert.ok(Math.abs(mid - (Number(d.dir) < 2 ? rule.lane : -rule.lane)) < 1, `차로 밖 (dir ${d.dir}, 가운데에서 ${mid})`);
      for (const o of cars) if (o.id !== c.id) gap = Math.min(gap, flat(o.pos, c.pos));
    }
  }
  assert.ok(entitiesWith(s.state, C.driver).length >= rule.count / 2, `차 ${entitiesWith(s.state, C.driver).length}대 (날아가는 동안에도 둘레에 절반 넘게 있다)`);
  assert.ok(gap > Number(def.components?.driver.wide), `가장 가까웠던 두 차의 가운데 거리 ${gap} (차 너비보다 멀어야 겹치지 않는다. 마주 지나는 두 차로 사이가 ${rule.lane * 2})`);
  assert.ok(top === rule.speed && moved > 0, `최고 속도 ${top}`);
  assert.ok([...dirs.values()].filter((d) => d.size > 1).length >= 10, "교차로에서 방향을 바꾼 차들이 있다");
});
