// 게임 계약 + 규칙 테스트: 요청을 "~하면 ~한다" 문장으로 적고 문장마다 하나씩 확인한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { has } from "../../engine/sim/components.ts";
import { core, entities } from "../../engine/sim/ecs.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { scenario } from "../../engine/test/scenario.ts";
import { C } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems } = game;

gameContract(game, { bot: "brawler" });

/** scene 에서 바로 시작하는 정의 (vars 를 덮어써 능력·체력을 정한다) */
const from = (scene: string, v: Record<string, number> = {}): { def: GameDef; systems: typeof systems } => ({
  def: { ...def, startScene: scene, vars: { ...def.vars, ...v } },
  systems,
});
const hero = (s: State) => entities(s).find((e) => has(e, C.hero));
const all = (s: State, c: string) => entities(s).filter((e) => has(e, c));
/** 엔티티를 (x, y) 로 옮기고 멈춘다 (시험할 자리로 바로 가기) */
function place(s: State, id: number, x: number, y: number) {
  for (const t of s.ecs.tables) {
    const r = t.ids.indexOf(id);
    if (r < 0) continue;
    const c = core(t);
    [c.x[r], c.y[r], c.vx[r], c.vy[r]] = [x, y, 0, 0];
  }
}
/** check 가 참이 될 때까지 X 를 한 번씩 눌러 벤다 (휘두르기 쿨다운만큼 쉰다) */
function slashUntil(s: ReturnType<typeof scenario>, times: number, check: (st: State) => boolean, what: string, aim?: () => void) {
  for (let i = 0; i < times && !check(s.state); i++) {
    aim?.();
    s.tap("attack").wait(24);
  }
  assert.ok(check(s.state), what);
}
const TS = 32;
const feet = (row: number) => row * TS - 19.5; // 그 줄 바닥 위에 선 기사의 중심 y (키 38)

test("시작 버튼을 누르면 성문 앞에서 기사로 시작한다", () => {
  const s = scenario(game).wait(25).within(40, (st) => st.scene === "gate", "타이틀에서 시작", "start").wait(2);
  assert.ok(hero(s.state), "기사가 있다");
  assert.equal(s.state.vars.hp, 5);
});

test("→ 를 누르면 기사가 오른쪽으로 달린다", () => {
  const s = scenario(from("gate")).wait(5);
  const x0 = hero(s.state)!.pos.x;
  s.hold("right", 40);
  assert.ok(hero(s.state)!.pos.x > x0 + 60, `x ${x0} → ${hero(s.state)!.pos.x}`);
});

test("X 로 베면 앞의 사냥개가 두 번에 쓰러진다", () => {
  const s = scenario(from("gate")).wait(3);
  const dog = all(s.state, C.hound)[0];
  place(s.state, hero(s.state)!.id, dog.pos.x - 36, feet(8));
  slashUntil(s, 4, (st) => !all(st, C.hound).some((d) => d.id === dog.id), "베면 사냥개가 쓰러진다");
  assert.ok(s.events.filter((e) => e.type === "strike").length >= 2);
  assert.ok(s.events.some((e) => e.type === "kill"));
});

test("적에 닿으면 체력이 1 줄고, 무적 시간 동안은 다시 줄지 않는다", () => {
  const s = scenario(from("gate")).wait(3);
  const dog = all(s.state, C.hound)[0];
  place(s.state, hero(s.state)!.id, dog.pos.x, feet(8));
  s.within(5, (st) => st.vars.hp === 4, "닿으면 체력 -1");
  s.wait(30);
  assert.ok(Number(s.state.vars.hp) >= 3, "무적 동안 연달아 깎이지 않는다");
});

test("체력이 0 이 되면 쓰러졌다가 그 구역에 들어온 문에서 체력을 채우고 다시 시작한다", () => {
  const s = scenario(from("hall", { hp: 1, entry: 1 })).wait(3);
  const start = hero(s.state)!.pos;
  const skull = all(s.state, C.skull)[0];
  place(s.state, hero(s.state)!.id, skull.pos.x, skull.pos.y);
  s.within(10, (st) => !hero(st), "쓰러진다");
  s.within(200, (st) => !!hero(st) && st.vars.hp === 5, "다시 시작");
  assert.equal(s.state.scene, "hall");
  assert.equal(s.state.vars.deaths, 1);
  assert.ok(Math.abs(hero(s.state)!.pos.x - start.x) < 1, "같은 문 앞");
});

test("성문 오른쪽 끝 문으로 들어가면 대회랑 서쪽 문 앞에 서고, 그 문으로 돌아가면 성문 동쪽 문 앞에 선다", () => {
  const s = scenario(from("gate")).wait(3);
  place(s.state, hero(s.state)!.id, 59 * TS - 40, feet(8));
  s.within(60, (st) => st.scene === "hall", "대회랑으로", "right").wait(2);
  assert.ok(hero(s.state)!.pos.x < 4 * TS, `서쪽 문 앞 (x ${hero(s.state)!.pos.x})`);
  s.within(60, (st) => st.scene === "gate", "성문으로 돌아감", "left").wait(2);
  assert.ok(hero(s.state)!.pos.x > 54 * TS, `동쪽 문 앞 (x ${hero(s.state)!.pos.x})`);
});

test("박쥐 날개를 먹으면 공중에서 한 번 더 뛰고, 먹기 전엔 못 뛴다", () => {
  const peak = (wing: number) => {
    const s = scenario(from("gate", { hasWing: wing })).wait(5);
    let top = hero(s.state)!.pos.y;
    s.hold("jump", 14).wait(1).hold("jump", 30);
    for (let i = 0; i < 40; i++) {
      s.wait(1);
      top = Math.min(top, hero(s.state)!.pos.y);
    }
    return { top, jumps: s.events.filter((e) => e.type === "jump").length };
  };
  assert.equal(peak(0).jumps, 1);
  assert.equal(peak(1).jumps, 2);
  // 날개를 줍는 것: 대회랑 위층의 날개에 닿으면 능력이 생기고 설명 화면이 뜬다
  const s = scenario(from("hall")).wait(3);
  const wing = all(s.state, C.item).find((e) => e.components.item.kind === 2)!;
  place(s.state, hero(s.state)!.id, wing.pos.x - 30, feet(7));
  s.within(40, (st) => st.vars.hasWing === 1, "날개를 줍는다", "right");
  s.wait(1);
  assert.equal(s.state.scene, "relic", "설명 화면이 올라온다");
});

test("그림자 망토 없이는 대시가 안 되고, 얻으면 C 로 내달린다", () => {
  const dashes = (has: number) => scenario(from("gate", { hasDash: has })).wait(5).tap("dash").wait(5).events.filter((e) => e.type === "dash").length;
  assert.equal(dashes(0), 0);
  assert.equal(dashes(1), 1);
});

test("용암 복도는 날개만으로는 못 건너 빠지고(체력 -1, 마지막 땅으로), 대시를 섞으면 건넌다", () => {
  const cross = (dash: number) => {
    const s = scenario(from("hall", { hasWing: 1, hasDash: dash })).wait(3);
    place(s.state, hero(s.state)!.id, 30 * TS + 8, feet(7));
    s.wait(5).hold(["right"], 4).hold(["right", "jump"], 16).hold(["right"], 8).hold(["right", "jump"], 14);
    if (dash) s.hold(["right", "dash"], 2);
    s.hold("right", 40);
    return s.state;
  };
  const no = cross(0);
  assert.equal(no.vars.hp, 4, "용암에 닿아 체력 -1");
  assert.ok(hero(no)!.pos.x < 31 * TS, "용암 앞 땅으로 돌아온다");
  assert.equal(no.vars.banner, def.systems.find((u) => u.use === "rules")?.with?.lavaHint, "대시가 필요하다고 알려 준다");
  const yes = cross(1);
  assert.equal(yes.vars.hp, 5);
  assert.ok(hero(yes)!.pos.x > 37 * TS, `건넜다 (x ${hero(yes)!.pos.x})`);
});

test("용암 복도는 날개만으로는 어떤 타이밍으로도 못 건너고, 점프 한 번 + 대시는 대시를 누르는 시점에 여유가 있다", () => {
  const lavaEnd = 36 * TS;
  const start = (dash: number, x: number) => {
    const s = scenario(from("hall", { hasWing: 1, hasDash: dash })).wait(3);
    place(s.state, hero(s.state)!.id, x, feet(7));
    return s.wait(3);
  };
  const crossed = (s: ReturnType<typeof scenario>) => s.state.vars.hp === 5 && hero(s.state)!.pos.x > lavaEnd;
  // 날개만: 출발 자리·달린 틱·첫 점프 길이·두 번째 점프 시점을 넓게 훑는다
  const found: string[] = [];
  for (const x of [29 * TS, 29.5 * TS, 30 * TS, 30.5 * TS]) {
    const s0 = start(0, x);
    for (let a = 0; a < 40; a += 6) for (const j1 of [8, 16]) for (let b = 0; b < 32; b += 4) {
      const s = s0.fork().hold(["right"], a).hold(["right", "jump"], j1).hold(["right"], b).hold(["right", "jump"], 20).hold("right", 30);
      if (crossed(s)) found.push(`x${x} a${a} j${j1} b${b}`);
    }
  }
  assert.deepEqual(found, [], "대시 없이 건너는 입력이 없어야 한다");
  // 대시: 용암 끝 가까이서 뛰고 공중 어디서든 대시를 누르면 대부분 건넌다
  const s0 = start(1, 30 * TS - 20);
  let ok = 0;
  for (let c = 0; c < 20; c++) if (crossed(s0.fork().hold(["right"], 16).hold(["right", "jump"], Math.min(c, 16)).hold(["right"], Math.max(0, c - 16)).hold(["right", "dash"], 2).hold("right", 50))) ok++;
  assert.ok(ok >= 12, `점프 뒤 대시 시점 20틱 중 ${ok}틱이 건넌다`);
});

test("대회랑 동쪽 기둥은 날개 없이는 한 번 뛰어서 닿지 않을 만큼 높고, 이단 점프로는 오른다", () => {
  const climb = (wing: number) => {
    const s = scenario(from("hall", { hasWing: wing })).wait(3);
    place(s.state, hero(s.state)!.id, 53 * TS + 8, feet(16));
    let top = Infinity;
    s.wait(3).hold(["right"], 6).hold(["right", "jump"], 16).hold(["right"], 6).hold(["right", "jump"], 20);
    for (let i = 0; i < 40; i++) {
      s.hold("right", 1);
      top = Math.min(top, hero(s.state)!.pos.y);
    }
    return { top, onPillar: Math.abs(hero(s.state)!.pos.y - feet(12)) < 2 || hero(s.state)!.pos.x > 59 * TS };
  };
  const no = climb(0);
  assert.ok(no.top > feet(12) + 20, `한 번 뛰어서는 기둥 위(${feet(12)})보다 한참 아래 (가장 높이 ${no.top})`);
  assert.ok(!no.onPillar);
  assert.ok(climb(1).onPillar, "이단 점프로 기둥에 오른다");
});

test("먹은 유물은 그 구역에 다시 들어와도 다시 나타나지 않는다", () => {
  const before = scenario(from("hall")).wait(2);
  assert.ok(all(before.state, C.item).some((e) => e.components.item.kind === 2));
  const after = scenario(from("hall", { hasWing: 1 })).wait(2);
  assert.ok(!all(after.state, C.item).some((e) => e.components.item.kind === 2));
});

test("생명의 조각을 먹으면 최대 체력이 1 늘고 가득 찬다", () => {
  const s = scenario(from("gate", { hp: 2 })).wait(3);
  const shard = all(s.state, C.item).find((e) => e.components.item.kind === 4)!;
  place(s.state, hero(s.state)!.id, shard.pos.x, shard.pos.y);
  s.within(5, (st) => st.vars.maxHp === 6, "조각을 먹는다");
  assert.equal(s.state.vars.hp, 6);
});

test("오우거는 다가와 곤봉으로 내려찍고, 쓰러뜨리면 다시 나타나지 않는다", () => {
  const s = scenario(from("crypt", { hasWing: 1 })).wait(3);
  const ogre = all(s.state, C.ogre)[0];
  place(s.state, hero(s.state)!.id, ogre.pos.x - 150, feet(18));
  s.within(180, (st, ev) => ev.some((e) => e.type === "smash"), "다가와 내려찍는다");
  // 체력을 1 로 만들고 베면 쓰러진다
  for (const t of s.state.ecs.tables) {
    const r = t.ids.indexOf(ogre.id);
    const hp = r >= 0 ? t.cols["foe.hp"] : undefined;
    if (hp) hp[r] = 1;
  }
  const aim = () => {
    s.wait(16).tap("right"); // 맞아 밀려난 뒤 오른쪽(오우거 쪽)을 본다
    place(s.state, hero(s.state)!.id, all(s.state, C.ogre)[0].pos.x - 40, feet(18));
  };
  slashUntil(s, 3, (st) => st.vars.ogreDown === 1, "쓰러뜨린다", aim);
  assert.equal(all(scenario(from("crypt", { ogreDown: 1 })).wait(2).state, C.ogre).length, 0);
});

test("악마를 쓰러뜨리면 무너진 뒤 엔딩(승리) 화면으로 가고 최고 기록이 남는다", () => {
  const s = scenario(from("lair", { hasWing: 1, hasDash: 1, time: 3600 })).wait(3);
  const demon = all(s.state, C.demon)[0];
  for (const t of s.state.ecs.tables) {
    const r = t.ids.indexOf(demon.id);
    const hp = r >= 0 ? t.cols["foe.hp"] : undefined;
    if (hp) hp[r] = 1;
  }
  const aim = () => {
    const d = all(s.state, C.demon)[0];
    s.wait(16).tap("right");
    if (d) place(s.state, hero(s.state)!.id, d.pos.x - 50, d.pos.y);
  };
  slashUntil(s, 3, (st) => all(st, C.demon).some((e) => e.components.fsm?.state === "dying"), "악마를 베어 무너뜨린다", aim);
  s.within(260, (st) => st.scene === "ending", "엔딩으로");
  assert.ok(s.events.some((e) => e.type === "bossdown"));
  assert.ok(Number(s.state.vars.best) > 0);
  assert.notEqual(s.state.vars.bestText, "-");
});
