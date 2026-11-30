// 게임 계약 테스트: 공통 계약 + Sunday Cab 의 규칙 (요청을 고정한 문장마다 테스트 하나).
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities, entitiesWith, entityCount } from "../../engine/sim/ecs.ts";
import { angleOf } from "../../engine/sim/math.ts";
import { tileAt, tileSpawns } from "../../engine/sim/tilemap.ts";
import type { Entity, GameDef, State } from "../../engine/sim/types.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { scenario, type Check, type Scenario } from "../../engine/test/scenario.ts";
import { cabbie, driveTo } from "./bots.ts";
import { C, E, V, vars } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems } = game;
const play: GameDef = { ...def, ...def.scenes!.play } as GameDef;
const cab = (s: State) => entitiesWith(s, C.player)[0];
const speed = (s: State) => Math.abs(Number(cab(s).components.car.speed));
const span = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));
const fares = play.systems.find((u) => u.use === "fares")!.with as Record<string, number>;
const started = () => scenario({ def, systems }).within(120, (s) => s.scene === "play", "start 를 누르면 play 씬으로 간다", "start");
/** 봇(cabbie)이 몰게 하며 check 가 참이 될 때까지 (max 틱 안에). 틱마다 seen 을 부른다 */
const ride = (sc: Scenario, check: Check, max: number, what: string, seen?: (s: State) => void) => {
  for (let i = 0; i < max; i++) {
    if (check(sc.state, sc.events)) return sc;
    sc.hold(cabbie(sc.state, def), 1);
    seen?.(sc.state);
  }
  return assert.fail(`${what}: ${max} 틱 안에 안 됨 (${JSON.stringify(sc.state.vars)})`);
};
const happened = (type: string): Check => (_, evs) => evs.some((e) => e.type === type);
/** 첫 손님을 태운 시나리오와 내려 준 시나리오 (여러 테스트가 갈라 쓴다) */
let pickedUp: Scenario | undefined, paidOff: Scenario | undefined;
const picked = () => (pickedUp ??= ride(started(), happened(E.pickup), 900, "첫 손님을 태운다")).fork();
const paid = () => (paidOff ??= ride(picked(), happened(E.paid), 2400, "첫 손님을 내려 준다")).fork();

gameContract(game, { bot: "cabbie" });

test("도시는 약 1km² 이고, 어디를 달리든 State 의 엔티티 수는 둘레 크기만큼이다", () => {
  const meter = fares.meter;
  assert.ok(def.world.width / meter >= 1000 && def.world.height / meter >= 1000, `한 변 ${def.world.width / meter} m`);
  const all = play.initial.length + tileSpawns(play).length;
  assert.ok(all > 8000, `처음 배치 ${all} 개`);
  const s = started();
  let most = entityCount(s.state);
  const from = cab(s.state).pos;
  ride(s, (st) => span(cab(st).pos, from) > 4000, 2400, "봇이 4000px 넘게 달린다", (st) => (most = Math.max(most, entityCount(st))));
  assert.ok(most < all / 8, `가장 많을 때 ${most} 개 (처음 배치 ${all} 개)`);
});

test("손님 옆에 천천히 서면 탄다", () => {
  assert.equal(entitiesWith(started().wait(5).state, C.customer).length, fares.want, "기다리는 손님이 선다");
  const s = picked();
  assert.equal(vars(s.state)[V.carrying], 1);
  assert.ok(speed(s.state) < fares.slow, `천천히 ${speed(s.state)}`);
  assert.equal(entitiesWith(s.state, C.goal).length, 1, "목적지가 선다");
  assert.ok(vars(s.state)[V.fare] > fares.base, `요금 ${vars(s.state)[V.fare]}`);
  assert.notEqual(vars(s.state)[V.target], fares.hail, "목적지 이름");
  // 태우기 전에 손님의 radius 안을 slow 보다 빠르게 지난 틱이 있고, 그 틱에는 타지 않았다 (ride 는 pickup 이 나면 멈춘다)
  let fast = 0;
  ride(started(), happened(E.pickup), 900, "첫 손님을 태운다", (st) => {
    if (vars(st)[V.carrying] === 0 && speed(st) >= fares.slow && entitiesWith(st, C.customer).some((c) => span(c.pos, cab(st).pos) < fares.radius)) fast++;
  });
  assert.ok(fast > 0, "달리며 손님 곁을 지난 틱이 있다 (그때는 타지 않았다)");
});

test("손님을 태우고 목적지에 서면 요금을 받고 시간이 늘어난다", () => {
  const s = picked();
  const fare = vars(s.state)[V.fare];
  let before = 0; // 내리기 바로 전 틱의 남은 시간
  ride(s, happened(E.paid), 2400, "목적지에 선다", (st) => {
    if (vars(st)[V.carrying]) before = vars(st)[V.ticksLeft];
  });
  assert.equal(vars(s.state)[V.money], fare);
  assert.equal(vars(s.state)[V.trips], 1);
  assert.equal(vars(s.state)[V.carrying], 0);
  assert.equal(entitiesWith(s.state, C.goal).length, 0, "목적지 표시가 사라진다");
  assert.equal(vars(s.state)[V.ticksLeft], before + fares.bonus * def.tickRate - 1, "bonus 초가 붙는다");
});

test("손님을 태우면 달릴 거리만큼 시간이 늘어난다", () => {
  const sc = started();
  let before = 0;
  ride(sc, happened(E.pickup), 900, "첫 손님을 태운다", (st) => {
    if (!vars(st)[V.carrying]) before = vars(st)[V.ticksLeft];
  });
  assert.ok(vars(sc.state)[V.ticksLeft] > before + def.tickRate * 3, `${before} → ${vars(sc.state)[V.ticksLeft]}`);
});

test("시간이 다 되면 판이 끝나고 최고 수입이 남는다", () => {
  const s = paid();
  const money = vars(s.state)[V.money];
  s.within(100 * def.tickRate, (st) => st.scene !== "play", "가만히 있으면 시간이 다 된다");
  assert.equal(s.state.scene, money >= vars(s.state)[V.quota] ? "won" : "lost");
  assert.equal(vars(s.state)[V.best], money, "최고 수입");
  assert.ok(s.events.some((e) => e.type === E.lost || e.type === E.won), "끝 소리 이벤트");
  // 다시 시작해도 최고 수입은 남고 수입은 0 부터
  s.within(200, (st) => st.scene === "title", "처음으로", "start").within(200, (st) => st.scene === "play", "다시 시작", "start");
  assert.equal(vars(s.state)[V.best], money);
  assert.equal(vars(s.state)[V.money], 0);
});

test("화살표가 가장 가까운 손님을, 태운 뒤에는 목적지를 가리킨다", () => {
  const points = (s: State, to: Entity) => {
    const arrow = entitiesWith(s, C.arrow)[0], me = cab(s).pos;
    assert.equal(Number(arrow.components.look.angle), angleOf(to.pos.x - me.x, to.pos.y - me.y), "화살표 방향");
    assert.equal(vars(s)[V.meters], Math.round(span(to.pos, me) / fares.meter), "남은 거리");
    assert.ok(span(arrow.pos, me) < 1, "택시 위");
  };
  const free = started().wait(5);
  const me = cab(free.state).pos;
  points(free.state, entitiesWith(free.state, C.customer).reduce((a, b) => (span(b.pos, me) < span(a.pos, me) ? b : a)));
  const s = picked().wait(1);
  points(s.state, entitiesWith(s.state, C.goal)[0]);
});

test("행인이 건물과 찻길을 피해 걷고, 택시가 다가오면 멈춘다", () => {
  const ts = play.tilemap && "tileSize" in play.tilemap ? play.tilemap.tileSize : 1;
  const walk = play.systems.find((u) => u.use === "stroll")!.with as Record<string, number>;
  const lanes = new Map(Object.entries(play.prefabs).filter(([, p]) => p.components?.lane).map(([name, p]) => [name, p.collider!]));
  const tiles = new Map(tileSpawns(play).map((t) => [`${Math.floor(t.pos!.x! / ts)},${Math.floor(t.pos!.y! / ts)}`, t]));
  const blocks = tileSpawns(play).filter((t) => play.prefabs[t.prefab].components?.block);
  let walked = 0, yielded = 0;
  const seen = (st: State) => {
    const me = cab(st).pos;
    for (const w of entitiesWith(st, C.walker)) {
      const moving = w.vel.x !== 0 || w.vel.y !== 0;
      if (moving) walked++;
      if (span(w.pos, me) < walk.yield - walk.speed / def.tickRate - 12) {
        assert.ok(!moving, `택시 옆(${Math.round(span(w.pos, me))}px)에서 걷는다`);
        yielded++;
      }
      // 찻길(lane 의 collider) 안에 서지 않는다
      const t = tiles.get(`${Math.floor(w.pos.x / ts)},${Math.floor(w.pos.y / ts)}`), lane = t && lanes.get(t.prefab);
      if (t && lane) assert.ok(Math.abs(w.pos.x - t.pos!.x!) >= lane.w! / 2 || Math.abs(w.pos.y - t.pos!.y!) >= lane.h! / 2, `행인이 찻길 위 (${w.pos.x},${w.pos.y}) ${t.prefab}`);
      // 건물 안에 서지 않는다
      for (const b of blocks) {
        if (Math.abs(b.pos!.x! - w.pos.x) > ts || Math.abs(b.pos!.y! - w.pos.y) > ts) continue;
        const c = play.prefabs[b.prefab].collider!;
        assert.ok(Math.abs(w.pos.x - b.pos!.x!) >= c.w! / 2 || Math.abs(w.pos.y - b.pos!.y!) >= c.h! / 2, `행인이 ${b.prefab} 안 (${w.pos.x},${w.pos.y})`);
      }
    }
  };
  ride(started(), (st) => st.sceneTick > 1500, 1600, "봇이 25초 달린다", seen);
  assert.ok(walked > 500, `걷는 행인을 본 횟수 ${walked}`);
  assert.ok(yielded > 0, `택시 옆에서 멈춘 행인을 본 횟수 ${yielded}`);
  assert.equal(tileAt(play, 0, 0).solid, undefined); // 타일은 프리팹 표시뿐이다 (길 찾기는 block·lane 의 collider 로 막는다)
});

test("멀리 갔다 돌아오면 밀어 놓은 고깔은 제자리에 있다", () => {
  /** 출발점 앞 고깔들: 처음 배치 번호(streamed.entry) → 엔티티 */
  const cones = (st: State) => new Map(entities(st).filter((e) => e.prefab === "cone" && e.components.streamed).map((e) => [Number(e.components.streamed.entry), e]));
  const first = started();
  const from = cab(first.state).pos, home = new Map([...cones(first.state)].filter(([, e]) => span(e.pos, from) < 1000).map(([k, e]) => [k, e.pos]));
  assert.ok(home.size >= 3, `출발점 앞 고깔 ${home.size} 개`);
  const s = first.hold("up", 150);
  const pushed = [...home].filter(([k, at]) => span(cones(s.state).get(k)!.pos, at) > 40).map(([k]) => k);
  assert.ok(pushed.length > 0, "고깔을 밀었다");
  const go = (to: { x: number; y: number }, check: Check, max: number, what: string) => {
    for (let i = 0; i < max; i++) {
      if (check(s.state, s.events)) return;
      assert.equal(s.state.scene, "play", `${what}: 그 전에 시간이 다 됐다 (${i} 틱째)`);
      s.hold(driveTo(s.state, def, to), 1);
    }
    assert.fail(`${what} (택시 ${JSON.stringify(cab(s.state).pos)})`);
  };
  // 세 구역 북쪽으로 간다: 밀어 놓은 고깔이 있던 칸이 내려간다 (택시에 끌려온 고깔은 곁에 남으니 세지 않는다)
  const block = play.stream!.cell;
  let gone: number[] = [];
  go({ x: from.x + block / 2, y: from.y - 3 * block }, (st) => (gone = pushed.filter((k) => !cones(st).has(k))).length > 0 && span(cab(st).pos, from) > 2.5 * block, 1200, "멀어지면 고깔 칸이 내려간다");
  // 구역을 돌아 출발점으로 온다: 다시 올라온 고깔은 처음 자리
  go({ x: from.x - 200, y: from.y }, (st) => gone.every((k) => cones(st).has(k)), 1500, "돌아오면 다시 올라온다");
  for (const k of gone) assert.ok(span(cones(s.state).get(k)!.pos, home.get(k)!) < 3, `고깔 ${k} 제자리 (${JSON.stringify(cones(s.state).get(k)!.pos)})`);
});
