// 게임 계약 테스트: 공통 계약 + 바스티온 라인 규칙. 아래 test 이름이 요청을 고정한 규칙 문장 목록이다 (문장마다 test 하나).
import assert from "node:assert/strict";
import { test } from "node:test";
import { has } from "../../../engine/sim/components.ts";
import { entities, entitiesWith } from "../../../engine/sim/ecs.ts";
import { runHeadless } from "../../../engine/sim/headless.ts";
import type { GameDef, State } from "../../../engine/sim/types.ts";
import { gameContract } from "../../../engine/test/contract.ts";
import { scenario } from "../../../engine/test/scenario.ts";
import { C, E, vars } from "./components.gen.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;
const play = def.scenes!.play;
const map = def.tilemap!;
const FULL = def.tickRate * 600; // 10분

gameContract(game, { bot: "builder" });

/** 표시(tags)가 tag 인 타일들의 가운데 좌표 (왼쪽 위부터) */
function tiles(tag: string): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  map.rows.forEach((row, ty) => [...row].forEach((ch, tx) => map.legend[ch]?.tags?.includes(tag) && out.push({ x: (tx + 0.5) * map.tileSize, y: (ty + 0.5) * map.tileSize })));
  return out;
}
const tagAt = (x: number, y: number) => map.legend[map.rows[Math.floor(y / map.tileSize)]?.[Math.floor(x / map.tileSize)]]?.tags ?? [];
const grass = tiles("build"), road = tiles("path");
/** 길 바로 옆 풀밭 (타워가 길을 쏠 수 있는 자리) */
const roadside = grass.filter((g) => road.some((r) => Math.abs(r.x - g.x) + Math.abs(r.y - g.y) === map.tileSize));
const dist2 = (a: { x: number; y: number }, b: { x: number; y: number }) => (a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y);
const towers = (s: State) => entitiesWith(s, C.tower);
const towerAt = (s: State, p: { x: number; y: number }) => towers(s).find((t) => t.pos.x === p.x && t.pos.y === p.y);
const costs = [def.vars.gunCost, def.vars.cannonCost, def.vars.missileCost] as number[];
const KEYS = ["one", "two", "three"];
/** 시작 돈만 바꾼 정의 */
const withMoney = (money: number): GameDef => ({ ...def, scenes: { ...def.scenes, play: { ...play, vars: { ...play.vars, money } } } });
/** 첫 웨이브만 바꾼 정의 (비행기 시험) */
const withFirstWave = (wave: object[], money = 999): GameDef => {
  const systemsWith = play.systems!.map((u) => (u.use === "waves" ? { ...u, with: { ...u.with, waves: [wave] } } : u));
  return { ...def, scenes: { ...def.scenes, play: { ...play, systems: systemsWith, vars: { ...play.vars, money } } } };
};
const fighters = (n: number) => [{ prefab: "fighter", count: n, everyTicks: 40, delayTicks: 0 }];
/** 타이틀을 지나 플레이 씬 첫 틱까지 */
const started = (d: GameDef = def) => scenario({ def: d, systems }).wait(25).within(10, (s) => s.scene === "play", "build 로 시작한다", "build").wait(2);
/** 마우스(터치)로 그 자리를 한 번 누른다 */
const click = (s: ReturnType<typeof started>, p: { x: number; y: number }) => s.hold(["tap", `@${p.x},${p.y}`], 1).wait(1);

test("적은 길을 따라 기지 쪽으로 걸어온다 (길 밖을 밟지 않는다)", () => {
  const s = started();
  let seen = 0, far = 0;
  for (let i = 0; i < def.tickRate * 40; i++) {
    s.wait(1);
    for (const e of entitiesWith(s.state, C.ground)) {
      seen++;
      far = Math.max(far, e.pos.x);
      assert.ok(tagAt(e.pos.x, e.pos.y).some((t) => t === "path" || t === "spawn" || t === "base"), `틱 ${s.state.tick}: 적이 길 밖 (${e.pos.x}, ${e.pos.y})`);
    }
  }
  assert.ok(seen > 0, "적이 나오지 않았다");
  assert.ok(far > tiles("spawn")[0].x + map.tileSize * 8, `적이 기지 쪽으로 가지 않았다 (가장 멀리 x=${far})`);
});

test("마우스(터치)로 빈 풀밭 칸을 누르면 고른 타워가 그 칸에 지어진다", () => {
  const s = click(started(), grass[0]);
  const t = towerAt(s.state, grass[0]);
  assert.ok(t && has(t, C.gun), "누른 칸에 처음 고른 타워(기관총)가 없다");
  assert.ok(s.events.some((e) => e.type === E.built));
});

test("길이나 이미 타워가 있는 칸에는 타워를 지을 수 없다", () => {
  const s = click(started(withMoney(999)), road[3]);
  assert.equal(towers(s.state).length, 0, "길 위에 지어졌다");
  click(click(s, grass[0]), grass[0]);
  assert.equal(towers(s.state).length, 1, "같은 칸에 두 번 지어졌다");
  assert.equal(s.events.filter((e) => e.type === E.deny).length, 2);
});

test("타워는 세 종류(기관총·대포·대공 미사일)이고 골라서 지을 수 있다", () => {
  const s = started(withMoney(999));
  [C.gun, C.cannon, C.missile].forEach((kind, i) => {
    click(s.tap(KEYS[i]), grass[i]);
    const t = towerAt(s.state, grass[i]);
    assert.ok(t && has(t, kind), `${KEYS[i]} 로 고른 뒤 지은 타워가 ${kind} 가 아니다`);
  });
  // 화면 아래 카드를 눌러도 고른다 (터치)
  const card = entitiesWith(s.state, C.card).find((e) => e.components.card.index === 1)!;
  click(click(s, card.pos), grass[3]);
  assert.ok(has(towerAt(s.state, grass[3])!, C.cannon), "대포 카드를 누른 뒤 지은 타워가 대포가 아니다");
});

test("타워를 지으면 그 값만큼 돈이 줄고, 돈이 모자라면 지을 수 없다", () => {
  const start = costs[0] + costs[2] - 1; // 기관총 하나는 사고, 남은 돈으로 미사일은 못 산다
  const s = click(started(withMoney(start)), grass[0]);
  assert.equal(vars(s.state).money, start - costs[0]);
  click(s.tap(KEYS[2]), grass[1]);
  assert.equal(towers(s.state).length, 1, "돈이 모자란데 지어졌다");
  assert.equal(vars(s.state).money, start - costs[0]);
});

test("타워는 사거리 안의 적을 쏴서 잡고, 적을 잡으면 돈이 들어온다", () => {
  const s = click(click(started(), roadside[0]), roadside[1]);
  let before = 0;
  s.within(def.tickRate * 40, (st, ev) => (ev.some((e) => e.type === E.kill) ? true : ((before = vars(st).money), false)), "타워가 적을 잡는다");
  assert.ok(s.events.some((e) => e.type === E.zap), "타워가 쏘지 않았다");
  // 문에서 사거리보다 먼 길가에 지은 타워는 적이 문에 나와도 쏘지 않다가, 쏠 때는 겨눈 적이 사거리 안이다
  const door = tiles("spawn")[0], range = def.prefabs.gun_tower.components!.tower.range as number;
  const far = roadside.find((g) => dist2(g, door) > range * range * 4);
  assert.ok(far, "문에서 먼 길가 풀밭이 없다");
  const s2 = click(started(), far);
  s2.within(def.tickRate * 60, (_, ev) => ev.some((e) => e.type === E.zap), "먼 타워도 적이 다가오면 쏜다");
  const shot = entitiesWith(s2.state, C.shot)[0];
  const aimed = entities(s2.state).find((e) => e.id === shot.components.shot.target);
  assert.ok(aimed && dist2(aimed.pos, far) <= range * range, "사거리 밖의 적을 겨눴다");
  assert.ok(vars(s.state).money > before, `적을 잡았는데 돈이 늘지 않았다 (${before} → ${vars(s.state).money})`);
});

test("적이 기지에 닿으면 목숨이 하나 줄고, 목숨이 다 떨어지면 진다", () => {
  const lives = play.vars!.lives as number;
  const s = started().within(def.tickRate * 90, (_, ev) => ev.some((e) => e.type === E.leak), "아무것도 안 지으면 적이 기지에 닿는다");
  assert.equal(vars(s.state).lives, lives - 1);
  const r = runHeadless(def, systems, { seed: 1, maxTicks: FULL, policy: bots.idle });
  assert.equal(r.status, "lost");
  assert.equal(r.final.scene, "lost");
  assert.equal(r.events.filter((e) => e.type === E.leak).length, lives);
});

test("비행기는 길을 무시하고 기지로 곧장 날아와, 닿으면 목숨이 하나 준다", () => {
  const base = tiles("base")[0];
  const s = started(withFirstWave(fighters(1), 0));
  let last = Infinity, offRoad = false;
  s.within(def.tickRate * 30, (st, ev) => {
    const f = entitiesWith(st, C.air)[0];
    if (f) {
      const d = dist2(f.pos, base);
      assert.ok(d < last, "비행기가 기지에서 멀어졌다");
      last = d;
      offRoad ||= !tagAt(f.pos.x, f.pos.y).some((t) => t === "path" || t === "spawn" || t === "base");
    }
    return ev.some((e) => e.type === E.leak);
  }, "비행기가 기지에 닿는다");
  assert.ok(offRoad, "비행기가 길 밖을 날지 않았다");
  assert.equal(vars(s.state).lives, (play.vars!.lives as number) - 1);
});

test("대포는 비행기를 쏘지 않고, 대공 미사일은 비행기를 쏴 떨어뜨린다", () => {
  // 비행기 길(문 → 기지 직선) 가까운 풀밭
  const door = tiles("spawn")[0], base = tiles("base")[0];
  const lineDist = (p: { x: number; y: number }) => Math.abs((base.y - door.y) * p.x - (base.x - door.x) * p.y + base.x * door.y - base.y * door.x) / Math.sqrt(dist2(door, base));
  const near = grass.filter((g) => lineDist(g) < map.tileSize).sort((a, b) => dist2(a, door) - dist2(b, door));
  assert.ok(near.length >= 2, "비행기 길 가까운 풀밭이 없다");
  const cannon = click(started(withFirstWave(fighters(3))).tap(KEYS[1]), near[0]);
  cannon.within(def.tickRate * 30, (_, ev) => ev.some((e) => e.type === E.leak), "비행기가 기지에 닿는다");
  assert.ok(!cannon.events.some((e) => e.type === E.thump), "대포가 비행기를 쐈다");
  const missile = click(started(withFirstWave(fighters(1))).tap(KEYS[2]), near[0]);
  missile.within(def.tickRate * 30, (_, ev) => ev.some((e) => e.type === E.kill), "대공 미사일이 비행기를 떨어뜨린다");
  assert.ok(missile.events.some((e) => e.type === E.whoosh), "미사일을 쏘지 않았다");
});

test("대포 탄은 비행기를, 대공 미사일은 땅의 적을 다치게 하지 않는다 (섞여 와도)", () => {
  const mixed = [
    { prefab: "soldier", count: 6, everyTicks: 30, delayTicks: 0 },
    { prefab: "fighter", count: 6, everyTicks: 30, delayTicks: 0 },
  ];
  const door = tiles("spawn")[0];
  const spots = grass.filter((g) => dist2(g, door) < 9 * map.tileSize * map.tileSize);
  // 한 종류 포탑만 문 가까이 지어 두고, 맞은(hit·kill) 적이 땅·하늘 중 어느 쪽인지 센다
  const hurtKinds = (key: string) => {
    let s = started(withFirstWave(mixed)).tap(key);
    for (const p of spots.slice(0, 3)) s = click(s, p);
    const air = new Map<number, boolean>();
    const hurt = { ground: 0, air: 0 };
    let seen = s.events.length;
    for (let i = 0; i < def.tickRate * 30; i++) {
      for (const e of entitiesWith(s.state, C.enemy)) air.set(e.id, has(e, C.air));
      s.wait(1);
      for (const e of s.events.slice(seen)) if (e.type === E.hit || e.type === E.kill) hurt[air.get(e.a) ? "air" : "ground"]++;
      seen = s.events.length;
    }
    return hurt;
  };
  const cannon = hurtKinds(KEYS[1]);
  assert.ok(cannon.ground > 0, "대포가 땅의 적을 다치게 하지 않았다");
  assert.equal(cannon.air, 0, "대포 탄이 비행기를 다치게 했다");
  const missile = hurtKinds(KEYS[2]);
  assert.ok(missile.air > 0, "미사일이 비행기를 다치게 하지 않았다");
  assert.equal(missile.ground, 0, "미사일이 땅의 적을 다치게 했다");
});

test("모든 웨이브를 막으면 남은 기지만큼 별(1~3개)을 받는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: FULL, policy: bots.builder });
  const v = vars(r.final);
  const at = play.systems!.find((u) => u.use === "waves")!.with!.stars as number[];
  assert.equal(v.stars, 1 + at.filter((n) => v.lives >= n).length);
  assert.ok(v.stars >= 1 && v.stars <= 3);
});

test("웨이브가 시작되면 가운데에 배너가 뜨고, 적을 잡으면 그 자리에 번 돈(+N)이 뜬다", () => {
  const s = started().within(def.tickRate * 10, (_, ev) => ev.some((e) => e.type === E.wave), "첫 웨이브가 시작된다").wait(1);
  const banner = entities(s.state).find((e) => e.prefab === "banner");
  assert.equal(banner?.components.label.text, "웨이브 1");
  click(s, roadside[0]).within(def.tickRate * 40, (_, ev) => ev.some((e) => e.type === E.kill), "포탑이 적을 잡는다").wait(1);
  const pop = entities(s.state).find((e) => e.prefab === "bounty_pop");
  assert.equal(pop?.components.label.text, `+${def.prefabs.soldier.components!.enemy.bounty}`);
});

test("위쪽 띠에 다음 웨이브의 적 그림과 마릿수가 미리 보인다 (마지막 웨이브 중이면 마지막이라고)", () => {
  const slots = (st: State) => entities(st).filter((e) => e.prefab.startsWith("preview_slot")).sort((a, b) => Number(a.components.slot.index) - Number(b.components.slot.index));
  const s = started().wait(1);
  let v = vars(s.state);
  assert.equal(v.nextTitle, `다음 웨이브 1 · ${Math.ceil(v.rest / def.tickRate)}초`, "쉬는 중에는 남은 초도");
  assert.deepEqual([v.next1, v.next2], ["×10", ""]);
  assert.deepEqual(slots(s.state).map((e) => e.sprite ?? null), [def.prefabs.soldier.sprite, null, null, null]);
  s.within(def.tickRate * 10, (_, ev) => ev.some((e) => e.type === E.wave), "첫 웨이브가 시작된다").wait(1);
  v = vars(s.state);
  assert.equal(v.nextTitle, "다음 웨이브 2");
  assert.deepEqual([v.next1, v.next2, v.next3], ["×14", "×6", ""]);
  assert.deepEqual(slots(s.state).slice(0, 2).map((e) => e.sprite), [def.prefabs.soldier.sprite, def.prefabs.scout.sprite]);
  const r = runHeadless(def, systems, { seed: 1, maxTicks: FULL, policy: bots.builder });
  assert.equal(vars(r.final).nextTitle, "마지막 웨이브");
});

test("쉬는 중에 바로 시작 버튼(또는 skip 키)을 누르면 남은 초만큼 돈을 받고 다음 웨이브가 곧바로 시작된다", () => {
  const per = (play.systems!.find((u) => u.use === "skip")!.with as { goldPerSecond: number }).goldPerSecond;
  const button = (st: State) => entities(st).find((e) => e.prefab === "skip_button")!;
  const s = started();
  let v = vars(s.state);
  const money = v.money, gold = Math.ceil(v.rest / def.tickRate) * per;
  assert.ok(gold > 0 && v.skipGold === gold);
  assert.equal(button(s.state).components.look.alpha, 1, "쉬는 중에는 보인다");
  const b = button(s.state).pos;
  s.hold(["tap", `@${b.x},${b.y}`], 1);
  assert.ok(s.events.some((e) => e.type === E.wave), "누른 틱에 웨이브가 시작된다");
  s.wait(1);
  v = vars(s.state);
  assert.equal(v.wave, 1);
  assert.equal(v.money, money + gold);
  assert.equal(button(s.state).components.look.alpha, 0, "웨이브 중에는 안 보인다");
  const before = v.money;
  s.hold(["tap", `@${b.x},${b.y}`], 1).hold(["skip"], 1).wait(1);
  assert.equal(vars(s.state).money, before, "웨이브 중에는 눌리지 않는다");
  assert.equal(vars(s.state).wave, 1);
});

test("대포 탄은 주변 적도 함께 다친다", () => {
  const s = click(started(withMoney(costs[1])).tap(KEYS[1]), roadside[0]);
  const hurt = (ev: { type: string }[]) => ev.filter((e) => e.type === E.hit || e.type === E.kill).length;
  s.within(def.tickRate * 120, (_, ev) => ev.some((e) => e.type === E.boom) && hurt(ev) >= 2, "대포 한 발에 적 둘 이상이 다친다");
});

test("대상이 먼저 잡힌 탄은 가장 가까운 다른 적을 쫓는다", () => {
  // 기관총 둘과 대포 둘이 같은 선두를 겨눈다: 느린 대포 탄이 날아가는 사이 기관총이 선두를 잡는다
  let s = started(withMoney(costs[0] * 2 + costs[1] * 2));
  s = click(click(s, roadside[0]), roadside[1]);
  s = click(click(s.tap(KEYS[1]), roadside[2]), roadside[3]);
  const targets: Record<number, number> = {};
  s.within(def.tickRate * 120, (st) => {
    let moved = false;
    for (const shot of entitiesWith(st, C.shot)) {
      const to = shot.components.shot.target as number;
      if (targets[shot.id] !== undefined && targets[shot.id] !== to) {
        assert.ok(!entities(st).some((e) => e.id === targets[shot.id]), "살아 있는 대상을 버렸다");
        assert.ok(entities(st).some((e) => e.id === to && has(e, C.enemy)), "바꾼 대상이 살아 있는 적이 아니다");
        moved = true;
      }
      targets[shot.id] = to;
    }
    return moved;
  }, "날아가던 탄이 대상을 바꾼다");
});

{
  const seed = 1; // 난수를 쓰지 않는 게임이라 시드 하나면 된다
  test("웨이브를 모두 막으면 이긴다 (숙련 봇)", () => {
    const r = runHeadless(def, systems, { seed, maxTicks: FULL, policy: bots.builder });
    assert.equal(r.status, "won");
    assert.equal(r.final.scene, "won");
    assert.equal(vars(r.final).wave, vars(r.final).waves);
    assert.ok(vars(r.final).lives > 0);
    assert.equal(entities(r.final).filter((e) => has(e, C.enemy)).length, 0);
  });
}

test("방향키로 커서를 옮기고 짓기 키(build)로도 타워를 짓는다 (키보드·게임패드)", () => {
  const s = started();
  const at = () => entitiesWith(s.state, C.player)[0].pos;
  const from = { ...at() };
  s.tap("right").tap("up");
  assert.deepEqual(at(), { x: from.x + map.tileSize, y: from.y - map.tileSize });
  // 풀밭이 나올 때까지 위로 가서 짓는다
  for (let i = 0; i < map.rows.length && !tagAt(at().x, at().y).includes("build"); i++) s.tap("up");
  s.tap("build");
  assert.ok(towerAt(s.state, at()), "커서 칸에 타워가 없다");
});
