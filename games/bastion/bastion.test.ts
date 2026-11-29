// 게임 계약 테스트: 공통 계약 + 바스티온 라인 규칙. 아래 test 이름이 요청을 고정한 규칙 문장 목록이다 (문장마다 test 하나).
import assert from "node:assert/strict";
import { test } from "node:test";
import { has } from "../../engine/sim/components.ts";
import { entities, entitiesWith } from "../../engine/sim/ecs.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { scenario } from "../../engine/test/scenario.ts";
import { C, E, vars } from "./components.gen.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;
const play = def.scenes!.play;
const map = play.tilemap!;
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
const costs = [def.vars.boltCost, def.vars.frostCost, def.vars.mortarCost] as number[];
const KEYS = ["one", "two", "three"];
/** 시작 돈만 바꾼 정의 */
const withMoney = (money: number): GameDef => ({ ...def, scenes: { ...def.scenes, play: { ...play, vars: { ...play.vars, money } } } });
/** 타이틀을 지나 플레이 씬 첫 틱까지 */
const started = (d: GameDef = def) => scenario({ def: d, systems }).wait(25).within(10, (s) => s.scene === "play", "build 로 시작한다", "build").wait(2);
/** 마우스(터치)로 그 자리를 한 번 누른다 */
const click = (s: ReturnType<typeof started>, p: { x: number; y: number }) => s.hold(["tap", `@${p.x},${p.y}`], 1).wait(1);

test("적은 길을 따라 기지 쪽으로 걸어온다 (길 밖을 밟지 않는다)", () => {
  const s = started();
  let seen = 0, far = 0;
  for (let i = 0; i < def.tickRate * 40; i++) {
    s.wait(1);
    for (const e of entitiesWith(s.state, C.enemy)) {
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
  assert.ok(t && has(t, C.bolt), "누른 칸에 처음 고른 타워(볼트)가 없다");
  assert.ok(s.events.some((e) => e.type === E.built));
});

test("길이나 이미 타워가 있는 칸에는 타워를 지을 수 없다", () => {
  const s = click(started(withMoney(999)), road[3]);
  assert.equal(towers(s.state).length, 0, "길 위에 지어졌다");
  click(click(s, grass[0]), grass[0]);
  assert.equal(towers(s.state).length, 1, "같은 칸에 두 번 지어졌다");
  assert.equal(s.events.filter((e) => e.type === E.deny).length, 2);
});

test("타워는 세 종류(볼트·서리·박격)이고 골라서 지을 수 있다", () => {
  const s = started(withMoney(999));
  [C.bolt, C.frost, C.mortar].forEach((kind, i) => {
    click(s.tap(KEYS[i]), grass[i]);
    const t = towerAt(s.state, grass[i]);
    assert.ok(t && has(t, kind), `${KEYS[i]} 로 고른 뒤 지은 타워가 ${kind} 가 아니다`);
  });
  // 화면 아래 카드를 눌러도 고른다 (터치)
  const card = entitiesWith(s.state, C.card).find((e) => e.components.card.index === 1)!;
  click(click(s, card.pos), grass[3]);
  assert.ok(has(towerAt(s.state, grass[3])!, C.frost), "서리 카드를 누른 뒤 지은 타워가 서리가 아니다");
});

test("타워를 지으면 그 값만큼 돈이 줄고, 돈이 모자라면 지을 수 없다", () => {
  const start = costs[0] + costs[2] - 1; // 볼트 하나는 사고, 남은 돈으로 박격은 못 산다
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
  const door = tiles("spawn")[0], range = def.prefabs.bolt_tower.components!.tower.range as number;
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

test("서리 탄에 맞은 적은 잠깐 느려진다", () => {
  const s = click(started().tap(KEYS[1]), roadside[0]);
  s.within(def.tickRate * 40, (_, ev) => ev.some((e) => e.type === E.chill), "서리 타워가 적을 맞힌다").wait(2);
  const slow = entitiesWith(s.state, C.chill).find((e) => (e.components.chill.ticks as number) > 0);
  assert.ok(slow, "느려진 적이 없다");
  const ratio = play.systems!.find((u) => u.use === "march")!.with!.slowRatio as number;
  assert.equal(Math.abs(slow.vel.x) + Math.abs(slow.vel.y), (slow.components.walk.speed as number) * ratio);
  // 느려졌던 바로 그 적이 사거리를 벗어나면 제 속도로 돌아온다
  const chilled = new Set<number>();
  s.within(def.tickRate * 90, (st) => {
    const foes = entitiesWith(st, C.enemy);
    for (const e of foes) if ((e.components.chill.ticks as number) > 0) chilled.add(e.id);
    return foes.some((e) => chilled.has(e.id) && e.components.chill.ticks === 0 && Math.abs(e.vel.x) + Math.abs(e.vel.y) === e.components.walk.speed);
  }, "느려졌던 적이 제 속도로 돌아온다");
});

test("박격 탄은 주변 적도 함께 다친다", () => {
  const s = click(started(withMoney(costs[2])).tap(KEYS[2]), roadside[0]);
  const hurt = (ev: { type: string }[]) => ev.filter((e) => e.type === E.hit || e.type === E.kill).length;
  s.within(def.tickRate * 120, (_, ev) => ev.some((e) => e.type === E.boom) && hurt(ev) >= 2, "박격 한 발에 적 둘 이상이 다친다");
});

test("대상이 먼저 잡힌 탄은 가장 가까운 다른 적을 쫓는다", () => {
  // 볼트 둘과 박격 둘이 같은 선두를 겨눈다: 느린 박격 탄이 날아가는 사이 볼트가 선두를 잡는다
  let s = started(withMoney(costs[0] * 2 + costs[2] * 2));
  s = click(click(s, roadside[0]), roadside[1]);
  s = click(click(s.tap(KEYS[2]), roadside[2]), roadside[3]);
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
