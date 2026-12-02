// 게임 계약 + 규칙 테스트: 요청을 "~하면 ~한다" 문장으로 적고 문장마다 하나씩 확인한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { has } from "../../../engine/sim/components.ts";
import { core, entities } from "../../../engine/sim/ecs.ts";
import type { GameDef, State } from "../../../engine/sim/types.ts";
import { gameContract } from "../../../engine/test/contract.ts";
import { scenario } from "../../../engine/test/scenario.ts";
import { C } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems } = game;

gameContract(game, { bot: "brawler" });

/** scene 에서 바로 시작하는 정의 (vars 를 덮어써 능력·체력을 정한다) */
const from = (scene: string, v: Record<string, number | string> = {}): { def: GameDef; systems: typeof systems } => ({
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

test("베인 적은 칼 쪽으로 확 밀려나고, 오우거는 조금만 밀린다", () => {
  const pushed = (scene: string, tag: string, row: number, v: Record<string, number> = {}) => {
    const s = scenario(from(scene, { ...v, hp: 99 })).wait(3);
    for (let i = 0; i < 6; i++) {
      s.wait(16).tap("right");
      place(s.state, hero(s.state)!.id, all(s.state, tag)[0].pos.x - 40, feet(row));
      const n = s.events.length;
      s.hold("attack", 1);
      for (let k = 0; k < 10 && !s.events.slice(n).some((e) => e.type === "strike"); k++) s.wait(1);
      if (!s.events.slice(n).some((e) => e.type === "strike")) continue;
      const x0 = all(s.state, tag)[0].pos.x;
      s.wait(18);
      return all(s.state, tag)[0].pos.x - x0;
    }
    throw new Error("베지 못했다");
  };
  const dog = pushed("gate", C.hound, 8);
  assert.ok(dog > 40, `사냥개가 ${dog}px 밀려났다`);
  const ogre = pushed("crypt", C.ogre, 25);
  assert.ok(ogre < dog / 3, `오우거는 ${ogre}px 만`);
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
  // 날개를 줍는 것: 납골당 오우거가 쓰러진 자리의 날개에 닿으면 능력이 생기고 설명 화면이 뜬다
  const s = scenario(from("crypt", { ogreDown: 1 })).wait(3);
  const wing = all(s.state, C.item).find((e) => e.components.item.kind === 2)!;
  place(s.state, hero(s.state)!.id, wing.pos.x - 30, feet(25));
  s.within(40, (st) => st.vars.hasWing === 1, "날개를 줍는다", "right");
  s.wait(1);
  assert.equal(s.state.scene, "relic", "설명 화면이 올라온다");
});

test("그림자 망토 없이는 대시가 안 되고, 얻으면 C 로 내달린다", () => {
  const dashes = (has: number) => scenario(from("gate", { hasDash: has })).wait(5).tap("dash").wait(5).events.filter((e) => e.type === "dash").length;
  assert.equal(dashes(0), 0);
  assert.equal(dashes(1), 1);
});

test("대회랑 지하 용암 웅덩이에 빠지면 체력 -1 하고 마지막에 선 땅으로 돌아오고, 그냥 뛰면 넘는다", () => {
  const go = (jump: boolean) => {
    const s = scenario(from("hall")).wait(3);
    for (const o of all(s.state, C.foe)) place(s.state, o.id, 70 * TS, 2 * TS);
    place(s.state, hero(s.state)!.id, 31 * TS, feet(43));
    s.wait(3).hold("right", 32);
    if (jump) s.hold(["right", "jump"], 20);
    return s.hold("right", 30).state;
  };
  const fell = go(false);
  assert.equal(fell.vars.hp, 4, "용암에 닿아 체력 -1");
  assert.ok(hero(fell)!.pos.x < 34 * TS, "용암 앞 땅으로 돌아온다");
  const over = go(true);
  assert.equal(over.vars.hp, 5);
  assert.ok(hero(over)!.pos.x > 36 * TS, "한 번 뛰어 넘는다");
});

test("그림자 장막은 대시 없이는 어떻게 뛰어도 못 지나고 무엇이 필요한지 알려 주며, 대시로는 지난다", () => {
  const start = (dash: number, x: number) => {
    const s = scenario(from("hall", { hasWing: 1, hasDash: dash })).wait(3);
    for (const o of all(s.state, C.foe)) place(s.state, o.id, 20 * TS, 2 * TS);
    place(s.state, hero(s.state)!.id, x, feet(20));
    return s.wait(3);
  };
  const veil = all(start(0, 45 * TS).state, C.veil)[0];
  const past = (s: ReturnType<typeof scenario>) => hero(s.state)!.pos.x > veil.pos.x;
  // 장막은 바닥부터 천장까지 막는다: 달린 틱·첫 점프 길이·두 번째 점프 시점을 훑는다
  const s0 = start(0, 45 * TS);
  const found: string[] = [];
  for (let a = 0; a < 30; a += 5) for (let j1 = 1; j1 <= 20; j1 += 3) for (let b = 0; b < 30; b += 5) {
    const s = s0.fork().hold(["right"], a).hold(["right", "jump"], j1).hold(["right"], b).hold(["right", "jump"], 20).hold("right", 30);
    if (past(s)) found.push(`a${a} j${j1} b${b}`);
  }
  assert.deepEqual(found, [], "대시 없이 지나는 입력이 없어야 한다");
  const blocked = s0.fork().hold("right", 80);
  assert.ok(!past(blocked));
  assert.equal(blocked.state.vars.banner, def.systems.find((u) => u.use === "rules")?.with?.veilHint, "대시가 필요하다고 알려 준다");
  // 대시: 장막 앞 여러 거리에서 내달리면 지난다
  let ok = 0;
  for (let d = 10; d <= 60; d += 10) if (past(start(1, veil.pos.x - d).hold(["right", "dash"], 2).hold("right", 20))) ok++;
  assert.equal(ok, 6, `장막 앞 10~60px 에서 대시하면 지난다 (${ok}/6)`);
});

test("대회랑 들머리 층 동쪽 높은 단은 날개 없이는 한 번 뛰어서 닿지 않고, 이단 점프로는 오른다", () => {
  const climb = (wing: number) => {
    const s = scenario(from("hall", { hasWing: wing })).wait(3);
    for (const o of all(s.state, C.foe)) place(s.state, o.id, 20 * TS, 2 * TS);
    place(s.state, hero(s.state)!.id, 49 * TS + 8, feet(29));
    let top = Infinity;
    s.wait(3).hold(["right"], 6).hold(["right", "jump"], 16).hold(["right"], 6).hold(["right", "jump"], 20);
    for (let i = 0; i < 40; i++) {
      s.hold("right", 1);
      top = Math.min(top, hero(s.state)!.pos.y);
    }
    return { top, onLedge: Math.abs(hero(s.state)!.pos.y - feet(25)) < 2 };
  };
  const no = climb(0);
  assert.ok(no.top > feet(25) + 20, `한 번 뛰어서는 단 위(${feet(25)})보다 한참 아래 (가장 높이 ${no.top})`);
  assert.ok(!no.onLedge);
  assert.ok(climb(1).onLedge, "이단 점프로 단에 오른다");
});

test("먹은 유물은 그 구역에 다시 들어와도 다시 나타나지 않는다", () => {
  const before = scenario(from("crypt", { ogreDown: 1 })).wait(2);
  assert.ok(all(before.state, C.item).some((e) => e.components.item.kind === 2));
  const after = scenario(from("crypt", { ogreDown: 1, hasWing: 1 })).wait(2);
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
  const s = scenario(from("crypt")).wait(3);
  const ogre = all(s.state, C.ogre)[0];
  place(s.state, hero(s.state)!.id, ogre.pos.x - 150, feet(25));
  s.within(180, (st, ev) => ev.some((e) => e.type === "smash"), "다가와 내려찍는다");
  // 체력을 1 로 만들고 베면 쓰러진다
  for (const t of s.state.ecs.tables) {
    const r = t.ids.indexOf(ogre.id);
    const hp = r >= 0 ? t.cols["foe.hp"] : undefined;
    if (hp) hp[r] = 1;
  }
  const aim = () => {
    s.wait(16).tap("right"); // 맞아 밀려난 뒤 오른쪽(오우거 쪽)을 본다
    place(s.state, hero(s.state)!.id, all(s.state, C.ogre)[0].pos.x - 40, feet(25));
  };
  slashUntil(s, 3, (st) => st.vars.ogreDown === 1, "쓰러뜨린다", aim);
  for (let i = 0; i < 4 && s.state.scene !== "crypt"; i++) s.wait(25).tap("start").wait(2); // 오우거 영혼 설명 화면을 닫는다
  assert.ok(s.state.vars.hasWing === 1 || all(s.state, C.item).some((e) => e.components.item?.kind === 2), "쓰러진 자리에 박쥐 날개를 남긴다");
  const wing = all(s.state, C.item).find((e) => e.components.item?.kind === 2);
  if (wing) s.within(300, (st) => st.vars.hasWing === 1, "걸어가 박쥐 날개를 줍는다", wing.pos.x > hero(s.state)!.pos.x ? "right" : "left");
  assert.equal(all(scenario(from("crypt", { ogreDown: 1 })).wait(2).state, C.ogre).length, 0);
});

/** 엔티티 체력을 hp 로 (보스를 빨리 쓰러뜨려 보기) */
function setHp(s: State, id: number, hp: number) {
  for (const t of s.ecs.tables) {
    const r = t.ids.indexOf(id);
    const col = r >= 0 ? t.cols["foe.hp"] : undefined;
    if (col) col[r] = hp;
  }
}
/** 보스 방 하나: 들어서면 보스·돌기둥·체력 막대, 기둥은 못 지나가고, 쓰러뜨리면 기둥이 걷히고 유물(kind)이 떨어지며 다시 와도 보스는 없다 */
function bossRoom(o: { scene: string; v: Record<string, number>; tag: string; name: string; seals: number; at: [number, number]; sealCol: number; kind: number; down: string; dir: "left" | "right" }) {
  const s = scenario(from(o.scene, { hp: 99, ...o.v })).wait(3);
  assert.equal(all(s.state, o.tag).length, 0, `${o.name}: 들어서기 전엔 없다`);
  assert.ok(!all(s.state, C.item).some((e) => e.components.item?.kind === o.kind), `${o.name}: 쓰러뜨리기 전엔 유물이 없다`);
  for (const f of all(s.state, C.foe)) place(s.state, f.id, 30 * TS, 40 * TS);
  place(s.state, hero(s.state)!.id, o.at[0] * TS, feet(o.at[1]));
  s.within(10, (st) => all(st, o.tag).length === 1, `${o.name}: 들어서면 나타난다`);
  assert.equal(all(s.state, C.seal).length, o.seals, `${o.name}: 돌기둥이 방을 닫는다`);
  assert.equal(s.state.vars.bossName, o.name);
  s.wait(60);
  assert.ok(Number(s.state.vars.bossHp) > 0 && s.state.vars.bossHp === s.state.vars.bossMax, `${o.name}: 체력 막대가 찬다`);
  // 돌기둥 쪽으로 달려도 못 지나간다
  for (const f of all(s.state, o.tag)) place(s.state, f.id, o.at[0] * TS, 40 * TS);
  place(s.state, hero(s.state)!.id, (o.sealCol + (o.dir === "left" ? 2 : -1)) * TS, feet(o.at[1]));
  s.hold(o.dir, 40);
  const x = hero(s.state)!.pos.x;
  assert.ok(o.dir === "left" ? x > (o.sealCol + 1) * TS : x < o.sealCol * TS, `${o.name}: 돌기둥에 막힌다 (x ${x})`);
  // 체력을 1 로 만들고 베면 쓰러진다
  const lord = all(s.state, o.tag)[0];
  setHp(s.state, lord.id, 1);
  const aim = () => {
    const l = all(s.state, o.tag)[0];
    if (!l) return;
    // 방 가운데 바닥에 보스를 세우고 그 왼쪽에서 오른쪽을 보고 벤다
    place(s.state, l.id, o.at[0] * TS, o.at[1] * TS - l.collider.h / 2 - 0.5);
    place(s.state, hero(s.state)!.id, o.at[0] * TS - 40, feet(o.at[1]));
    s.wait(1).tap("right");
  };
  slashUntil(s, 4, (st) => st.vars[o.down] === 1, `${o.name}: 쓰러뜨린다`, aim);
  s.wait(2);
  assert.equal(all(s.state, C.seal).length, 0, `${o.name}: 돌기둥이 걷힌다`);
  assert.equal(s.state.vars.bossName, "", `${o.name}: 막대가 사라진다`);
  assert.ok(all(s.state, C.item).some((e) => e.components.item?.kind === o.kind), `${o.name}: 유물을 남긴다`);
  const again = scenario(from(o.scene, { hp: 99, ...o.v, [o.down]: 1 })).wait(3);
  place(again.state, hero(again.state)!.id, o.at[0] * TS, feet(o.at[1]));
  again.wait(10);
  assert.equal(all(again.state, o.tag).length + all(again.state, C.seal).length, 0, `${o.name}: 다시 와도 보스·돌기둥이 없다`);
  assert.ok(all(again.state, C.item).some((e) => e.components.item?.kind === o.kind), `${o.name}: 줍기 전이면 유물은 그대로`);
}

test("숲 서쪽 끝 보스 방: 들어서면 피의 늑대 우두머리가 뛰어들고 돌기둥이 닫히며, 쓰러뜨리면 그림자 망토를 남긴다", () => {
  bossRoom({ scene: "forest", v: { hasWing: 1 }, tag: C.alpha, name: "피의 늑대 우두머리", seals: 3, at: [12, 8], sealCol: 14, kind: 3, down: "wolfDown", dir: "right" });
});

test("납골당 위층 보스 방: 낮은 틈을 지나면 등불 사신이 솟고 돌기둥이 틈을 막으며, 쓰러뜨리면 갈고리 장갑을 남긴다", () => {
  bossRoom({ scene: "crypt", v: { hasWing: 1, hasDash: 1 }, tag: C.lamp, name: "등불 사신", seals: 1, at: [40, 8], sealCol: 33, kind: 10, down: "lampDown", dir: "left" });
});

test("늑대 우두머리는 체력이 절반 아래면 내려앉을 때마다 울부짖어 늑대를 부른다 (둘까지)", () => {
  const s = scenario(from("forest", { hp: 99, hasWing: 1 })).wait(3);
  for (const f of all(s.state, C.foe)) place(s.state, f.id, 30 * TS, 40 * TS);
  place(s.state, hero(s.state)!.id, 12 * TS, feet(8));
  s.within(10, (st) => all(st, C.alpha).length === 1, "나타난다");
  s.wait(30);
  setHp(s.state, all(s.state, C.alpha)[0].id, 5);
  s.within(400, (st, ev) => ev.some((e) => e.type === "howl"), "울부짖는다");
  s.wait(600);
  const wolves = all(s.state, C.pup).length;
  assert.ok(wolves >= 1 && wolves <= 2, `늑대 ${wolves}`);
});

test("등불 사신은 솟아오른 뒤 혼불 부채꼴을 쏘고, 땅속으로 꺼졌다가 주인공 곁에서 다시 솟는다", () => {
  const s = scenario(from("crypt", { hp: 99, hasWing: 1, hasDash: 1 })).wait(3);
  for (const f of all(s.state, C.foe)) place(s.state, f.id, 30 * TS, 40 * TS);
  place(s.state, hero(s.state)!.id, 40 * TS, feet(8));
  s.within(10, (st) => all(st, C.lamp).length === 1, "솟는다");
  assert.equal(all(s.state, C.lamp)[0].components.fsm?.state, "rise");
  s.within(300, (st, ev) => ev.some((e) => e.type === "lampcast"), "혼불을 쏜다");
  assert.ok(all(s.state, C.shot).length >= 3, "부채꼴로 여러 발");
  s.within(900, (st, ev) => ev.some((e) => e.type === "lampsink"), "꺼졌다 다시 솟는다");
  const l = all(s.state, C.lamp)[0], h = hero(s.state)!;
  assert.ok(Math.abs(l.pos.x - h.pos.x) < 160, `주인공 곁 (${l.pos.x} vs ${h.pos.x})`);
});

test("지도에는 본 칸의 아직 못 쓰러뜨린 보스 자리가 보이고, 쓰러뜨리면 사라진다", () => {
  const bosses = (v: Record<string, number | string>) => {
    const s = scenario(from("gate", { mapSeen: "|forest:0,0|crypt:3,0|crypt:2,2|caverns:3,2|", ...v })).wait(3).tap("map").wait(2);
    return entities(s.state).filter((e) => e.prefab === "map_boss").length;
  };
  assert.equal(bosses({}), 4, "숲·납골당 둘·동굴");
  assert.equal(bosses({ wolfDown: 1, lampDown: 1, ogreDown: 1, dragonDown: 1 }), 0);
});

test("드래곤 굴은 돌기둥 없이, 들어서면 체력 막대가 뜨고 나가면 거둔다 (보스가 없으면 막대는 숨는다)", () => {
  const s = scenario(from("caverns", { hp: 99 })).wait(3);
  assert.equal(s.state.vars.bossMax, 0, "처음엔 막대가 숨어 있다");
  place(s.state, hero(s.state)!.id, 50 * TS, feet(13));
  s.wait(3);
  assert.equal(s.state.vars.bossName, "동굴 드래곤");
  assert.ok(Number(s.state.vars.bossMax) > 0);
  assert.equal(all(s.state, C.seal).length, 0);
  place(s.state, hero(s.state)!.id, 30 * TS, feet(13));
  s.wait(3);
  assert.equal(s.state.vars.bossName, "");
  assert.equal(s.state.vars.bossMax, 0);
});

test("오우거의 방에 들어서면 돌기둥이 뒤를 닫고 체력 막대가 뜬다", () => {
  const s = scenario(from("crypt", { hp: 99 })).wait(3);
  place(s.state, hero(s.state)!.id, 20 * TS, feet(25));
  s.wait(3);
  assert.equal(all(s.state, C.seal).length, 2);
  assert.equal(s.state.vars.bossName, "납골당 오우거");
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

/** 성문 바닥(8줄) 위 col~col+3 칸에 top 줄부터 바닥까지 벽을 세우고 적을 뺀 정의 (턱 오르기 시험용) */
function gateWall(col: number, top: number) {
  const gate = def.scenes!.gate;
  const rows = gate.tilemap!.rows.map((row, y) => {
    const r = row.replace(/[hc]/g, ".");
    return y >= top && y <= 7 ? r.slice(0, col) + "GGGG" + r.slice(col + 4) : r;
  });
  return { def: { ...def, startScene: "gate", scenes: { ...def.scenes, gate: { ...gate, tilemap: { ...gate.tilemap!, rows } } } }, systems };
}

test("↓ 를 누르고 있으면 기사가 숙여 몸이 낮아지고 멈춰 서며, 떼면 다시 선다", () => {
  const s = scenario(from("gate")).wait(5);
  const y0 = hero(s.state)!.pos.y + hero(s.state)!.collider.h / 2;
  s.hold(["down", "right"], 20);
  const h = hero(s.state)!;
  assert.ok(h.collider.h < 30, `키 ${h.collider.h}`);
  assert.ok(Math.abs(h.pos.y + h.collider.h / 2 - y0) < 1, "발은 그대로");
  assert.equal(h.components.hero?.pose, "crouch");
  s.wait(3);
  assert.equal(hero(s.state)!.collider.h, 38, "떼면 선다");
});

test("↑ 를 누르고 베면 칼날이 머리 위에, 숙여 베면 낮게, 땅에서 두 번 누르면 두 번째 타로 멀리 찌른다", () => {
  const blade = (keys: string[], second = false) => {
    const s = scenario(from("gate")).wait(5);
    const h0 = hero(s.state)!;
    s.hold([...keys, "attack"], 1).hold(keys, 6);
    if (second) {
      s.hold([...keys, "attack"], 1);
      for (let i = 0; i < 30 && !(hero(s.state)!.components.hero?.combo && all(s.state, C.slash).length); i++) s.hold(keys, 1);
    }
    const b = all(s.state, C.slash)[0];
    assert.ok(b, `${keys} 칼날`);
    return { dx: b.pos.x - h0.pos.x, dy: b.pos.y - hero(s.state)!.pos.y, pose: hero(s.state)!.components.hero?.pose };
  };
  const side = blade([]), up = blade(["up"]), low = blade(["down"]), thrust = blade([], true);
  assert.ok(up.dy < side.dy - 20, `위 ${up.dy} < 앞 ${side.dy}`);
  assert.equal(up.pose, "upslash");
  assert.ok(low.dy > side.dy, `낮게 ${low.dy} > 앞 ${side.dy}`);
  assert.equal(low.pose, "crouchslash");
  assert.ok(thrust.dx > side.dx + 8, `찌르기 ${thrust.dx} > ${side.dx}`);
  assert.equal(thrust.pose, "thrust");
});

test("공중에서 ↓ 를 누르고 베면 아래로 찍어 내려가고, 적을 맞히면 튀어 오른다", () => {
  const s = scenario(from("gate", { hp: 99 })).wait(3);
  const dog = all(s.state, C.hound)[0];
  place(s.state, hero(s.state)!.id, dog.pos.x, dog.pos.y - 110);
  s.wait(1).hold(["down", "attack"], 1).hold("down", 2);
  assert.equal(hero(s.state)!.components.hero?.pose, "plunge");
  const n = s.events.length;
  s.within(40, (st) => (hero(st)?.vel.y ?? 0) < -100, "맞히고 튀어 오른다", "down");
  s.wait(12);
  assert.equal(s.events.slice(n).filter((e) => e.type === "strike").length, 1, "한 번 찍으면 한 번만 벤다 (남은 칼날이 더 베지 않는다)");
});

test("공중에서 벽 쪽을 누르면 한 번 뛰어 닿지 않는 3칸 턱을 잡고 오르지만, 4칸 벽(날개 관문)은 못 오른다", () => {
  const climb = (top: number) => {
    const s = scenario(gateWall(18, top)).wait(5);
    place(s.state, hero(s.state)!.id, 18 * TS - 30, feet(8));
    s.wait(2);
    for (let i = 0; i < 60; i++) {
      s.hold(i < 20 ? ["jump", "right"] : ["right"], 1);
    }
    return { y: hero(s.state)!.pos.y, climbed: s.events.some((e) => e.type === "climb") };
  };
  const three = climb(5);
  assert.ok(three.climbed && three.y < feet(5) + 1, `3칸 턱 위 ${three.y}`);
  const four = climb(4);
  assert.ok(!four.climbed && four.y > feet(8) - 1, `4칸 벽 아래 ${four.y}`);
});

test("M 을 누르면 지도가 떠서 지나온 칸·지금 칸·남은 유물을 보여 주고, 다시 누르면 하던 자리로 돌아간다", () => {
  const s = scenario(from("gate", { hp: 99 })).wait(3);
  place(s.state, hero(s.state)!.id, 36 * TS, feet(8));
  s.wait(3);
  const x0 = hero(s.state)!.pos.x;
  assert.match(String(s.state.vars.mapSeen), /\|gate:0,0\|.*gate:2,0\|/, "지나온 칸을 적는다");
  s.tap("map").wait(2);
  assert.equal(s.state.scene, "map");
  const on = (prefab: string) => entities(s.state).filter((e) => e.prefab === prefab);
  const seen = String(s.state.vars.mapSeen).split("|").filter(Boolean).length;
  assert.equal(on("map_room").length, seen, "지나온 칸마다 방");
  assert.equal(on("map_here").length, 1, "지금 칸");
  assert.ok(on("map_item").length >= 1 && on("map_door").length === 1, "본 칸의 조각과 서쪽 문은 보이고, 아직 안 본 동쪽 문은 안 보인다");
  s.tap("map").wait(2);
  assert.equal(s.state.scene, "gate");
  assert.ok(Math.abs(hero(s.state)!.pos.x - x0) < 4, "하던 자리에서 이어 간다");
});

test("문에 들어가는 틱에 지도 버튼을 눌러도 구역은 바뀐다 (지도가 문을 막지 않는다)", () => {
  const s = scenario(from("gate")).wait(3);
  place(s.state, hero(s.state)!.id, 59 * TS - 40, feet(8));
  const probe = s.fork();
  let n = 0;
  for (; probe.state.scene === "gate" && n < 120; n++) probe.hold("right", 1);
  assert.equal(probe.state.scene, "hall", "지도 없이 문에 들어간다");
  s.hold("right", n - 1).hold(["right", "map"], 1);
  assert.equal(s.state.scene, "hall", "같은 틱에 지도를 눌러도 대회랑으로 간다");
});

test("성문 서쪽 문으로 나가면 유령 숲 동쪽 문 앞에 서고, 그 문으로 돌아가면 성문 서쪽 문 앞에 선다", () => {
  const s = scenario(from("gate")).wait(3);
  place(s.state, hero(s.state)!.id, 2 * TS, feet(8));
  s.within(60, (st) => st.scene === "forest", "유령 숲으로", "left").wait(3);
  assert.ok(hero(s.state)!.pos.x > 55 * TS, `동쪽 문 앞 ${hero(s.state)!.pos.x}`);
  s.within(60, (st) => st.scene === "gate", "성문으로", "right").wait(3);
  assert.ok(hero(s.state)!.pos.x < 4 * TS, `서쪽 문 앞 ${hero(s.state)!.pos.x}`);
});

test("해골 더미는 그냥 베면 안 부서지고 방법을 알려 주며, 공중에서 아래 찍기로 부수면 그 아래 굴로 떨어진다", () => {
  const s = scenario(from("forest", { hp: 99 })).wait(3);
  const pile = all(s.state, C.bones)[0];
  place(s.state, hero(s.state)!.id, pile.pos.x - 46, feet(8));
  s.wait(2).hold(["right"], 1).hold(["down", "attack"], 1).hold("down", 12);
  assert.ok(all(s.state, C.bones).length === 1, "그냥 베면 그대로");
  assert.match(String(s.state.vars.banner), /찍어 부순다/, "찍어 부수라고 알려 준다");
  assert.ok(s.events.some((e) => e.type === "crack"), "베기가 해골 더미에 닿았다");
  s.wait(20);
  place(s.state, hero(s.state)!.id, pile.pos.x, feet(8) - 100);
  s.wait(1).hold(["down", "attack"], 1);
  s.within(30, (st) => all(st, C.bones).length === 0, "찍으면 부서진다", "down");
  s.within(90, (st) => !!hero(st)?.onGround && hero(st)!.pos.y > 16 * TS, "굴 바닥에 내려선다");
});

test("굴 안 3칸 턱은 매달려 오르고, 통나무 발판을 밟고 숲 위로 돌아 나온다", () => {
  const s = scenario(from("forest", { hp: 99 })).wait(3);
  for (const w of all(s.state, C.werewolf)) place(s.state, w.id, 30 * TS, 16 * TS);
  place(s.state, hero(s.state)!.id, 49 * TS, feet(17));
  s.wait(3).hold(["jump", "right"], 20).hold("right", 20);
  assert.ok(hero(s.state)!.pos.y < feet(14) + 1, `턱 위 ${hero(s.state)!.pos.y}`);
  s.hold(["jump", "right"], 14).hold("right", 6).wait(20);
  assert.ok(hero(s.state)!.pos.y < feet(12) + 1, `아래 통나무 ${hero(s.state)!.pos.y}`);
  s.hold("jump", 20).wait(20).hold("jump", 20).hold("left", 20);
  assert.ok(hero(s.state)!.pos.y < feet(8) + 1, `숲 위 ${hero(s.state)!.pos.y}`);
});

test("숲의 적: 늑대인간은 다가오면 덮치고, 악몽마는 발을 구른 뒤 돌진하고, 흰 새는 아래로 내리꽂는다", () => {
  const s = scenario(from("forest", { hp: 99 })).wait(3);
  const wolf = all(s.state, C.werewolf).find((w) => w.pos.y < 9 * TS)!;
  place(s.state, hero(s.state)!.id, wolf.pos.x - 150, feet(8));
  s.within(90, (st) => all(st, C.werewolf).some((w) => w.components.fsm?.state === "jump"), "늑대인간이 덮친다");
  const s2 = scenario(from("forest", { hp: 99 })).wait(3);
  const horse = all(s2.state, C.nightmare)[0];
  place(s2.state, hero(s2.state)!.id, horse.pos.x - 200, feet(8));
  s2.within(20, (st) => all(st, C.nightmare)[0].components.fsm?.state === "windup", "발을 구른다");
  s2.within(60, (st) => all(st, C.nightmare)[0].components.fsm?.state === "run" && all(st, C.nightmare)[0].vel.x < -200, "돌진한다");
  const s3 = scenario(from("forest", { hp: 99 })).wait(3);
  const bird = all(s3.state, C.bird)[0];
  place(s3.state, hero(s3.state)!.id, bird.pos.x + 60, feet(8));
  s3.within(20, (st) => all(st, C.bird).some((b) => b.components.fsm?.state === "dive" && b.vel.y > 50), "내리꽂는다");
});

test("까마귀는 주인공을 알아채면 날아와 덤비고, 베면 쓰러진다", () => {
  const s = scenario(from("gate", { hp: 99 })).wait(3);
  const crow = all(s.state, C.crow)[0];
  place(s.state, hero(s.state)!.id, crow.pos.x - 100, feet(8));
  s.wait(10);
  const c1 = all(s.state, C.crow).find((c) => c.id === crow.id)!;
  assert.ok(c1.components.crow?.awake === 1 && c1.vel.x < 0, "알아채고 주인공 쪽으로 난다");
  s.within(60, (st) => Math.abs(all(st, C.crow).find((c) => c.id === crow.id)!.pos.x - hero(st)!.pos.x) < 40, "다가온다");
  slashUntil(s, 4, (st) => !all(st, C.crow).some((c) => c.id === crow.id), "베면 쓰러진다", () => {
    const c = all(s.state, C.crow).find((e) => e.id === crow.id);
    if (c) s.tap(c.pos.x > hero(s.state)!.pos.x ? "right" : "left");
  });
});

test("숲 굴 동쪽 문으로 들어가면 지하 동굴 서쪽 문 앞에 서고, 그 문으로 돌아가면 숲 굴 문 앞에 선다", () => {
  const s = scenario(from("forest", { hp: 99 })).wait(3);
  for (const w of all(s.state, C.werewolf)) place(s.state, w.id, 30 * TS, 16 * TS);
  place(s.state, hero(s.state)!.id, 55 * TS, feet(17));
  s.within(60, (st) => st.scene === "caverns", "지하 동굴로", "right").wait(3);
  assert.ok(hero(s.state)!.pos.x < 4 * TS && hero(s.state)!.pos.y < 6 * TS, `서쪽 문 앞 ${hero(s.state)!.pos.x},${hero(s.state)!.pos.y}`);
  assert.equal(s.state.vars.areaName, "지하 동굴");
  s.within(60, (st) => st.scene === "forest", "숲으로", "left").wait(3);
  assert.ok(hero(s.state)!.pos.x > 55 * TS && hero(s.state)!.pos.y > 15 * TS, `굴 문 앞 ${hero(s.state)!.pos.x},${hero(s.state)!.pos.y}`);
});

test("동굴의 적: 두꺼비는 뛰어 다가와 혀를 뻗고, 인어 괴물은 물에서 뛰어오르고, 혼령은 혼불을 쏜다", () => {
  const s = scenario(from("caverns", { hp: 99 })).wait(3);
  const toad = all(s.state, C.toad).find((t) => t.pos.y < 6 * TS && t.pos.x > 30 * TS)!;
  place(s.state, hero(s.state)!.id, toad.pos.x - 150, feet(6));
  s.within(80, (st) => all(st, C.toad).some((t) => t.components.fsm?.state === "jump"), "두꺼비가 뛴다");
  s.within(120, (st) => all(st, C.toad).some((t) => t.components.fsm?.state === "attack"), "가까우면 혀를 뻗는다");
  const s2 = scenario(from("caverns", { hp: 99 })).wait(3);
  place(s2.state, hero(s2.state)!.id, 38 * TS, feet(14));
  s2.within(120, (st) => all(st, C.meerman).some((m) => m.components.fsm?.state === "leap" && m.vel.y < 0), "인어 괴물이 뛰어오른다");
  s2.within(120, (st) => all(st, C.meerman).every((m) => m.components.fsm?.state === "lurk"), "물로 돌아간다");
  const s3 = scenario(from("caverns", { hp: 99 })).wait(3);
  const spirit = all(s3.state, C.spirit).find((p) => p.pos.y > 9 * TS)!;
  place(s3.state, hero(s3.state)!.id, spirit.pos.x + 60, feet(14));
  s3.within(160, (st) => entities(st).some((e) => e.sprite === "wisp_fly"), "혼불을 쏜다");
});

test("드래곤은 앞의 주인공에게 불을 뿜고, 등 뒤로 가면 꼬리를 휘두르며 돌아서고, 쓰러뜨리면 던지는 단검을 남긴다", () => {
  const s = scenario(from("caverns", { hp: 99 })).wait(3);
  const dragon = all(s.state, C.dragon)[0];
  place(s.state, hero(s.state)!.id, dragon.pos.x - 160, feet(21));
  s.within(120, (st) => all(st, C.dragon)[0].components.fsm?.state === "breath", "불을 뿜는다");
  s.within(40, (st) => entities(st).some((e) => e.sprite === "fireball_fly" && e.vel.x < 0), "불덩이가 주인공 쪽으로 간다");
  s.wait(30);
  place(s.state, hero(s.state)!.id, dragon.pos.x + 90, feet(21));
  s.within(60, (st) => all(st, C.dragon)[0].components.fsm?.state === "tail", "등 뒤면 꼬리를 휘두른다");
  s.within(60, (st) => all(st, C.dragon)[0].components.fsm?.state === "idle", "돌아선다");
  assert.equal(all(s.state, C.dragon)[0].facing, 1, "주인공 쪽을 본다");
  // 위에서 찍어 쓰러뜨린다
  for (let i = 0; i < 30 && all(s.state, C.dragon).length; i++) {
    const d = all(s.state, C.dragon)[0];
    place(s.state, hero(s.state)!.id, d.pos.x, d.pos.y - 70);
    s.wait(1).hold(["down", "attack"], 1).hold("down", 10).wait(12);
  }
  assert.equal(all(s.state, C.dragon).length, 0, "쓰러진다");
  assert.equal(s.state.vars.dragonDown, 1);
  const relic = entities(s.state).find((e) => e.components.item?.kind === 7);
  assert.ok(relic, "단검이 남는다");
  place(s.state, hero(s.state)!.id, relic.pos.x, relic.pos.y);
  s.within(5, (st) => st.vars.hasDagger === 1, "단검을 줍는다");
  const dagger = (st: State) => entities(st).filter((e) => e.components.item?.kind === 7).length;
  assert.equal(dagger(scenario(from("caverns")).wait(2).state), 0, "드래곤을 쓰러뜨리기 전엔 단검이 없다");
  assert.equal(dagger(scenario(from("caverns", { dragonDown: 1 })).wait(2).state), 1, "줍기 전에 나갔다 오면 단검이 그대로 있다");
  assert.equal(dagger(scenario(from("caverns", { dragonDown: 1, hasDagger: 1 })).wait(2).state), 0, "주운 뒤엔 없다");
});

test("단검 없이는 V 가 아무것도 안 하고, 얻으면 V 로 던져 두꺼비를 쓰러뜨리고, ↑+V 는 위로 던지며, 벽에 닿으면 사라진다", () => {
  const s = scenario(from("caverns", { hp: 99 })).wait(3);
  s.tap("throw").wait(2);
  assert.equal(all(s.state, C.blade).length, 0, "단검 없이는 못 던진다");
  const s2 = scenario(from("caverns", { hp: 99, hasDagger: 1 })).wait(3);
  const toad = all(s2.state, C.toad).find((t) => t.pos.y < 6 * TS && t.pos.x > 30 * TS)!;
  place(s2.state, hero(s2.state)!.id, toad.pos.x - 200, feet(6));
  s2.tap("right").tap("throw").wait(1);
  assert.equal(all(s2.state, C.blade).length, 1, "던진다");
  assert.ok(all(s2.state, C.blade)[0].vel.x > 300, "앞으로 난다");
  for (let i = 0; i < 6 && all(s2.state, C.toad).some((t) => t.id === toad.id); i++) s2.tap("throw").wait(30);
  assert.ok(!all(s2.state, C.toad).some((t) => t.id === toad.id), "던져서 쓰러뜨린다");
  s2.wait(40).hold(["up", "throw"], 1).wait(1);
  const up = all(s2.state, C.blade).find((b) => b.vel.y < -300 && Math.abs(b.vel.x) < 1);
  assert.ok(up, "위로 던진다");
  s2.within(30, (st) => !all(st, C.blade).some((b) => b.id === up.id), "천장에 닿으면 사라진다");
});

test("살점 막은 칼로 베면 안 열리고 방법을 알려 주며, 던진 단검으로 꿰뚫으면 터져 다시 나타나지 않는다", () => {
  const s = scenario(from("caverns", { hp: 99, hasDagger: 1 })).wait(3);
  for (const p of all(s.state, C.spirit)) place(s.state, p.id, 5 * TS, 3 * TS);
  const wall = all(s.state, C.membrane)[0];
  place(s.state, hero(s.state)!.id, wall.pos.x - 52, feet(6));
  s.wait(2).hold("right", 1).tap("attack").wait(12);
  assert.equal(all(s.state, C.membrane).length, 1, "베어도 그대로");
  assert.match(String(s.state.vars.banner), /던져/, "던지라고 알려 준다");
  s.hold("right", 1).tap("throw").wait(10);
  assert.equal(all(s.state, C.membrane).length, 0, "단검이 꿰뚫는다");
  assert.equal(s.state.vars.membraneOpen, 1);
  s.within(80, (st) => hero(st)!.pos.x > wall.pos.x + 40, "지나간다", "right");
  const again = scenario(from("caverns", { hp: 99, membraneOpen: 1 })).wait(2);
  assert.equal(all(again.state, C.membrane).length, 0, "다시 들어와도 열려 있다");
});

/** 적이 떨어뜨린 영혼 구슬 (구역에 놓인 구슬 말고) */
const drops = (s: State) => all(s, C.soul_orb).filter((e) => Number(e.components.soul_orb?.free));
/** 영혼 구슬이 꼭 떨어지는 정의 (rules 의 soulChance 1) */
const sure = (scene: string, v: Record<string, number | string> = {}) => {
  const f = from(scene, v);
  return { ...f, def: { ...f.def, systems: f.def.systems.map((u) => (u.use === "rules" ? { ...u, with: { ...u.with, soulChance: 1 } } : u)) } };
};

test("영혼이 있는 적을 쓰러뜨리면 그 모습의 영혼 구슬을 남기고, 먹으면 흡수해 비어 있는 칸에 바로 끼며 설명이 뜬다", () => {
  const s = scenario(sure("gate", { hp: 99 })).wait(3);
  const dog = all(s.state, C.hound)[0];
  place(s.state, hero(s.state)!.id, dog.pos.x - 36, feet(8));
  for (let i = 0; i < 4 * 24 && !drops(s.state).length; i++) s.hold(i % 24 === 0 ? "attack" : [], 1);
  const orb = drops(s.state)[0];
  assert.ok(orb, "쓰러뜨리면 영혼 구슬을 남긴다");
  assert.equal(orb.components.soul_orb?.soul, "soul_hound");
  assert.match(String(orb.sprite), /^hound/, "사냥개 모습");
  assert.equal(s.state.vars.souls, "", "아직 흡수 전");
  place(s.state, hero(s.state)!.id, orb.pos.x, orb.pos.y);
  s.within(5, (st) => st.scene === "relic", "닿으면 흡수하고 설명 화면");
  assert.equal(s.state.vars.souls, "|soul_hound|");
  assert.equal(s.state.vars.soulPassive, "|soul_hound|", "늘 켜짐 칸에 바로 낀다");
  assert.match(String(s.state.vars.relicName), /사냥개의 코/);
  const again = scenario(sure("gate", { hp: 99, souls: "|soul_hound|" })).wait(3);
  const dog2 = all(again.state, C.hound)[0];
  place(again.state, hero(again.state)!.id, dog2.pos.x - 36, feet(8));
  slashUntil(again, 4, (st) => !all(st, C.hound).some((d) => d.id === dog2.id), "쓰러뜨린다");
  assert.equal(drops(again.state).length, 0, "이미 가진 영혼은 다시 떨어지지 않는다");
});

test("영혼은 저장되고, 늘 켜짐 영혼은 체력·칼 피해·뛰는 힘·지도·물을 바꾼다", () => {
  assert.deepEqual(def.save?.vars?.filter((n) => n.startsWith("soul")), ["souls", "soulActive", "soulPassive"]);
  const heart = scenario(from("gate", { souls: "|soul_ogre|", soulPassive: "|soul_ogre|" })).wait(3);
  assert.equal(heart.state.vars.maxHp, 7, "오우거의 심장: 최대 체력 +2");
  const over = scenario(from("gate", { souls: "|soul_ogre|soul_skull|soul_toad|", soulPassive: "|soul_ogre|soul_skull|soul_toad|" })).wait(3);
  assert.equal(over.state.vars.soulPassive, "|soul_skull|soul_toad|", "칸(soulSlots)보다 많이 낀 영혼은 뒤쪽만 남는다 (가게 영혼 그릇이 저장 전에 되돌아간 경우)");
  const edge = scenario(from("gate", { hp: 99, souls: "|soul_skull|", soulPassive: "|soul_skull|" })).wait(3);
  const dog = all(edge.state, C.hound)[0];
  place(edge.state, hero(edge.state)!.id, dog.pos.x - 36, feet(8));
  edge.tap("attack").wait(24);
  assert.ok(!all(edge.state, C.hound).some((d) => d.id === dog.id), "해골의 분노: 사냥개가 한 번에 쓰러진다");
  const peak = (v: Record<string, string>) => {
    const s = scenario(from("gate", { hp: 99, ...v })).wait(10);
    const y0 = hero(s.state)!.pos.y;
    let top = y0;
    s.hold("jump", 1);
    for (let i = 0; i < 40; i++) top = Math.min(top, hero(s.hold("jump", 1).state)!.pos.y);
    return y0 - top;
  };
  const plain = peak({}), toad = peak({ souls: "|soul_toad|", soulPassive: "|soul_toad|" });
  assert.ok(toad > plain + 15, `두꺼비 다리: 더 높이 뛴다 (${plain} → ${toad})`);
  const map = (v: Record<string, string>) => {
    const s = scenario(from("gate", v)).wait(3).tap("map").wait(2);
    return entities(s.state).filter((e) => e.prefab === "map_item").length;
  };
  assert.ok(map({ souls: "|soul_hound|", soulPassive: "|soul_hound|" }) > map({}), "사냥개의 코: 못 간 곳의 유물도 지도에");
  const swim = (v: Record<string, string>) => {
    const s = scenario(from("caverns", { hp: 5, ...v })).wait(3);
    const pool = all(s.state, C.meerman)[0];
    for (const m of all(s.state, C.meerman)) place(s.state, m.id, 2 * TS, 3 * TS);
    place(s.state, hero(s.state)!.id, pool.pos.x, 16 * TS);
    s.wait(40);
    return 5 - Number(s.state.vars.hp);
  };
  assert.ok(swim({}) > 0, `비늘이 없으면 물에 데인다`);
  assert.equal(swim({ souls: "|soul_meerman|", soulPassive: "|soul_meerman|" }), 0, "인어 괴물의 비늘: 물에 데지 않는다");
});

test("낀 기술 영혼은 F 로 쓰고 쿨다운이 있으며, 혼불·까마귀는 적을 쫓고, 혼령 방패는 둘레를 돈다", () => {
  const cast = (soul: string) => scenario(from("gate", { hp: 99, souls: `|${soul}|`, soulActive: soul })).wait(3);
  const none = scenario(from("gate", { hp: 99 })).wait(3).tap("skill").wait(1);
  assert.equal(all(none.state, C.blade).length, 0, "영혼이 없으면 아무것도 안 나간다");
  const fire = cast("soul_beast").tap("skill").wait(1);
  assert.equal(all(fire.state, C.blade).length, 1, "지옥불 하나");
  assert.ok(fire.events.some((e) => e.type === "cast"));
  fire.wait(5).tap("skill").wait(1);
  assert.equal(fire.events.filter((e) => e.type === "cast").length, 1, "쿨다운 동안은 다시 못 쓴다");
  assert.match(String(fire.state.vars.soulLine), /지옥불/);
  const ghost = cast("soul_ghost");
  const dog = all(ghost.state, C.hound)[0];
  place(ghost.state, hero(ghost.state)!.id, dog.pos.x - 120, dog.pos.y - 60);
  ghost.tap("skill").wait(1);
  assert.equal(all(ghost.state, C.blade).length, 3, "혼불 셋");
  const ys0 = all(ghost.state, C.blade).map((b) => b.vel.y);
  ghost.wait(12);
  assert.ok(all(ghost.state, C.blade).every((b, i) => b.vel.y > ys0[i] - 1), "혼불이 아래의 사냥개 쪽으로 꺾는다");
  const crows = cast("soul_crow").tap("skill").wait(1);
  assert.equal(all(crows.state, C.blade).length, 5, "까마귀 다섯");
  const ward = cast("soul_spirit").tap("skill").wait(2);
  const h = hero(ward.state)!;
  const wards = all(ward.state, C.orbit);
  assert.equal(wards.length, 2, "혼령 둘");
  for (const w of wards) assert.ok(Math.abs(Math.sqrt((w.pos.x - h.pos.x) * (w.pos.x - h.pos.x) + (w.pos.y - h.pos.y) * (w.pos.y - h.pos.y)) - 36) < 2, "주인공 둘레 36px");
  const a0 = wards.map((w) => w.pos.x);
  ward.wait(10);
  assert.ok(all(ward.state, C.orbit).some((w, i) => Math.abs(w.pos.x - a0[i]) > 5), "돈다");
  const dragon = cast("soul_dragon").tap("skill").wait(1);
  assert.equal(all(dragon.state, C.blade)[0].components.blade?.pierce, 1, "용의 불길은 꿰뚫는다");
});

test("Q 로 영혼 화면을 열어 방향으로 고르고 공격으로 끼거나 빼며, 늘 켜짐은 두 개까지다", () => {
  const owned = "|soul_beast|soul_ghost|soul_ogre|soul_eye|soul_skull|";
  const s = scenario(from("gate", { hp: 99, souls: owned, soulActive: "soul_beast", soulPassive: "|soul_ogre|soul_eye|" })).wait(3);
  s.tap("souls").wait(2);
  assert.equal(s.state.scene, "souls");
  assert.equal(all(s.state, C.soul_card).length, 11, "기술 5 + 늘 켜짐 6 카드");
  assert.equal(all(s.state, C.soul_mark).length, 3, "낀 영혼 셋에 표시");
  assert.equal(s.state.vars.soulName, "지옥불");
  s.tap("right").wait(1).tap("attack").wait(1);
  assert.equal(s.state.vars.soulActive, "soul_ghost", "기술은 하나: 혼불로 바꿔 낀다");
  s.tap("right").wait(1);
  assert.equal(s.state.vars.soulName, "아직 흡수하지 못한 영혼");
  s.tap("attack").wait(1);
  assert.equal(s.state.vars.soulActive, "soul_ghost", "없는 영혼은 못 낀다");
  s.tap("down").wait(1).tap("attack").wait(1);
  assert.equal(s.state.vars.soulPassive, "|soul_eye|soul_skull|", "세 번째를 끼면 가장 먼저 낀 것이 빠진다");
  s.tap("attack").wait(1);
  assert.equal(s.state.vars.soulPassive, "|soul_eye|", "다시 누르면 뺀다");
  s.tap("souls").wait(2);
  assert.equal(s.state.scene, "gate", "Q 로 닫는다");
  assert.equal(s.state.vars.maxHp, 5, "오우거의 심장을 빼면 최대 체력이 돌아온다");
});

test("영혼 기술은 살점 막을 열지 못하고, 꿰뚫는 기술은 한 적을 rehit 틱에 한 번만 베며, 영혼 구슬은 주인공에게 끌려온다", () => {
  const s = scenario(from("caverns", { hp: 99, souls: "|soul_beast|", soulActive: "soul_beast" })).wait(3);
  for (const p of all(s.state, C.spirit)) place(s.state, p.id, 5 * TS, 3 * TS);
  const wall = all(s.state, C.membrane)[0];
  place(s.state, hero(s.state)!.id, wall.pos.x - 80, feet(6));
  s.wait(2).hold("right", 1).tap("skill").wait(40);
  assert.equal(all(s.state, C.membrane).length, 1, "지옥불로는 안 열린다");
  assert.equal(s.state.vars.membraneOpen, 0);
  const w = scenario(from("lair", { hp: 99, souls: "|soul_spirit|", soulActive: "soul_spirit" })).wait(3);
  const demon = all(w.state, C.demon)[0];
  const hp0 = Number(demon.components.foe?.hp);
  w.tap("skill").wait(1);
  for (let i = 0; i < 40; i++) {
    const h = hero(w.state)!;
    place(w.state, demon.id, h.pos.x + 36, h.pos.y);
    w.wait(1);
  }
  const lost = hp0 - Number(all(w.state, C.demon)[0].components.foe?.hp);
  assert.ok(lost >= 1 && lost <= 6, `40틱에 혼령 둘이 rehit 20 마다: ${lost}`);
  const o = scenario(sure("gate", { hp: 99 })).wait(3);
  const dog = all(o.state, C.hound)[0];
  place(o.state, hero(o.state)!.id, dog.pos.x - 36, feet(8));
  for (let i = 0; i < 4 * 24 && !drops(o.state).length; i++) o.hold(i % 24 === 0 ? "attack" : [], 1);
  place(o.state, hero(o.state)!.id, drops(o.state)[0].pos.x + 150, feet(8));
  o.within(120, (st) => st.vars.souls === "|soul_hound|", "구슬이 날아와 흡수된다");
});

test("숙인 채 대시하면 미끄러져 낮은 틈을 지나고, 틈 안에서 돌아서 다시 미끄러져 나온다 (숲 굴의 영혼 구슬)", () => {
  const s = scenario(from("forest", { hp: 99 })).wait(3);
  for (const f of all(s.state, C.werewolf)) place(s.state, f.id, 50 * TS, 15 * TS);
  place(s.state, hero(s.state)!.id, 30 * TS, feet(17));
  s.wait(5).hold("left", 60);
  assert.ok(hero(s.state)!.pos.x > 27 * TS, "선 채로는 낮은 틈에 못 들어간다");
  for (let i = 0; i < 12 && s.state.vars.souls === ""; i++) s.hold(["down", "dash"], 1).hold("down", 44); // ↓ 와 대시를 같이 눌러도 미끄러진다
  assert.equal(s.state.vars.souls, "|soul_eye|", "미끄러져 들어가 구슬을 흡수한다");
  assert.ok(s.events.some((e) => e.type === "slide"));
  s.tap("start").wait(2);
  for (let i = 0; i < 12 && hero(s.state)!.pos.x < 28.5 * TS; i++) s.hold(["down", "right"], 2).hold(["down", "dash"], 1).hold("down", 44);
  s.wait(20);
  assert.ok(hero(s.state)!.pos.x > 28 * TS, "돌아서 미끄러져 나온다");
  assert.equal(hero(s.state)!.collider.h, 38, "나오면 일어선다");
  const again = scenario(from("forest", { souls: "|soul_eye|" })).wait(2);
  assert.ok(!all(again.state, C.soul_orb).some((o) => o.components.soul_orb?.soul === "soul_eye"), "가진 영혼의 구슬은 다시 놓이지 않는다");
  assert.ok(all(scenario(from("hall")).wait(2).state, C.soul_orb).some((o) => o.components.soul_orb?.soul === "soul_skull"), "대회랑에도 낮은 틈 안에 구슬이 있다");
});

test("위 베기·위로 던지기·숙여 던지기는 각자 그림을 쓴다", () => {
  const s = scenario(from("gate", { hp: 99, hasDagger: 1 })).wait(5);
  s.hold(["up", "attack"], 1).wait(3);
  assert.equal(hero(s.state)!.components.hero?.pose, "upslash");
  s.wait(40).hold(["up", "throw"], 1).wait(2);
  assert.equal(hero(s.state)!.components.hero?.pose, "throwup");
  s.wait(40).hold("down", 3).hold(["down", "throw"], 1).hold("down", 2);
  assert.equal(hero(s.state)!.components.hero?.pose, "crouchthrow");
});

/** 좁은 굴(벽 사이 2칸)을 벽 차기로 오른다: 벽을 번갈아 차며 위로. 닿은 가장 높은 y */
function wallClimb(s: ReturnType<typeof scenario>, first: "left" | "right", kicks: number) {
  let top = hero(s.state)!.pos.y;
  let d: "left" | "right" = first;
  s.hold(["jump", d], 12);
  for (let k = 0; k < kicks && hero(s.state); k++) {
    // 벽에 붙을 때까지 그쪽을 누르고 있다가 (사람처럼) 반대쪽으로 찬다
    for (let i = 0; i < 20 && hero(s.state) && !Number(hero(s.state)!.components.hero?.clingT); i++) s.hold(d, 1);
    d = d === "left" ? "right" : "left";
    s.hold(["jump", d], 1).hold(d, 4);
    top = Math.min(top, hero(s.state)?.pos.y ?? top);
  }
  return top;
}

test("갈고리 장갑: 납골당 위층 낮은 틈 너머에 있고, 벽에 붙으면 천천히 미끄러지며, 대회랑 좁은 굴은 벽을 번갈아 차고 올라 꼭대기 회랑에 닿는다 (장갑 없이는 날개·두꺼비 다리로도 못 닿는다)", () => {
  const s = scenario(from("crypt", { hp: 99, lampDown: 1 })).wait(3);
  const claw = all(s.state, C.item).find((e) => e.components.item?.kind === 10)!;
  assert.ok(claw && claw.pos.y < 8 * TS && claw.pos.x > 33 * TS, "장갑은 위층 낮은 틈 너머에 있다");
  place(s.state, hero(s.state)!.id, claw.pos.x - 30, feet(8));
  s.within(40, (st) => st.vars.hasClaw === 1, "장갑을 줍는다", "right");
  assert.equal(s.state.vars.relicName, "갈고리 장갑");
  const shaft = (v: Record<string, number>) => {
    const c = scenario(from("hall", { hp: 99, ...v })).wait(3);
    for (const o of all(c.state, C.foe)) place(c.state, o.id, 30 * TS, 40 * TS);
    place(c.state, hero(c.state)!.id, 11 * TS, feet(20));
    c.wait(5);
    return { top: wallClimb(c, "left", 30), c };
  };
  const up = shaft({ hasWing: 1, hasClaw: 1 });
  assert.ok(up.top < 8 * TS, `장갑으로 굴 위 꼭대기 회랑까지 오른다 (가장 높이 y ${up.top})`);
  assert.ok(up.c.events.some((e) => e.type === "kick"));
  const { best } = bestJump("hall", 11, 20);
  assert.ok(best > 9 * TS, `장갑 없이는 굴 위로 못 오른다 (가장 높이 y ${best})`);
  // 벽에 붙으면 느리게 떨어진다
  const slow = scenario(from("hall", { hp: 99, hasClaw: 1 })).wait(3);
  place(slow.state, hero(slow.state)!.id, 11 * TS, 13 * TS);
  slow.hold("left", 20);
  assert.ok(hero(slow.state)!.vel.y < 120, `벽에 붙어 천천히 미끄러진다 (vy ${hero(slow.state)!.vel.y})`);
  assert.equal(hero(slow.state)!.components.hero?.pose, "wallslide");
});

/** 장갑 없이 날개(두 번 뛰기)·두꺼비 다리(높이 뜀)로 좁은 굴 밑에서 닿는 가장 높은 y: 두 번째 점프 때를 바꿔 가며 */
function bestJump(scene: string, col: number, row: number) {
  let best = Infinity, souls = "";
  for (let gap = 0; gap <= 30; gap += 2) {
    const s = scenario(from(scene, { hp: 99, hasWing: 1, hasDash: 1, souls: "|soul_toad|", soulPassive: "|soul_toad|" })).wait(3);
    for (const o of all(s.state, C.foe)) place(s.state, o.id, 3 * TS, 2 * TS);
    place(s.state, hero(s.state)!.id, col * TS, feet(row));
    s.wait(5).hold("jump", 24 + gap).hold([], 1).hold("jump", 30);
    for (let i = 0; i < 40 && hero(s.state); i++) best = Math.min(best, hero(s.hold("jump", 1).state)?.pos.y ?? best);
    souls += String(s.state.vars.souls);
  }
  return { best, souls };
}


test("휴대폰에서 타이틀·엔딩 메뉴 버튼을 손가락으로 누르면 넘어간다 (버튼 밖은 아무 일 없음)", () => {
  const title = scenario(game);
  title.wait(25).hold(["tap", "@20,20"], 1).wait(5);
  assert.equal(title.state.scene, "title");
  title.hold(["tap", "@240,172"], 1).wait(5);
  assert.equal(title.state.scene, "gate");
  const ending = scenario(from("ending"));
  ending.wait(5).hold(["tap", "@240,168"], 1).wait(5);
  assert.equal(ending.state.scene, "title");
});

test("제단에 들어서면 체력이 차고 저장되며, 쓰러지면 그 제단의 판으로 돌아간다", () => {
  const s = scenario(from("gate", { hp: 2 })).wait(3);
  assert.equal(s.state.saves[0], null, "아직 저장이 없다");
  const shrine = all(s.state, C.shrine)[0];
  place(s.state, hero(s.state)!.id, shrine.pos.x, feet(8));
  s.wait(3);
  assert.equal(s.state.vars.hp, s.state.vars.maxHp, "체력이 가득 찬다");
  assert.ok(s.state.saves[0], "슬롯에 저장됐다");
  // 제단을 떠나 조각을 얻은 것처럼 하고 쓰러진다: 저장한 판으로 돌아가 조각은 없고 쓰러진 횟수는 남는다
  place(s.state, hero(s.state)!.id, shrine.pos.x + 200, feet(8));
  s.state.vars.shardGate = 1;
  s.state.vars.hp = 1;
  const dog = all(s.state, C.hound)[0];
  s.within(600, (st) => {
    const h = hero(st);
    if (h && st.vars.shardGate === 1) place(st, dog.id, h.pos.x, h.pos.y);
    return st.vars.shardGate === 0 && !!hero(st);
  }, "쓰러진 뒤 제단의 판으로");
  assert.equal(s.state.vars.deaths, 1);
  assert.equal(s.state.vars.hp, s.state.vars.maxHp);
  assert.ok(Math.abs(hero(s.state)!.pos.x - shrine.pos.x) < 24, "제단 곁에서 깨어난다");
});

test("끝난 뒤 타이틀에서 새로 시작하면 앞 판의 유물이 남지 않는다 (저장이 없으면 이어하기 버튼도 없다)", () => {
  const s = scenario(from("ending")).wait(2);
  [s.state.vars.hasWing, s.state.vars.maxHp] = [1, 7];
  s.wait(25).within(40, (st) => st.scene === "title", "엔딩에서 타이틀로", "start").wait(25);
  assert.ok(!all(s.state, C.button).some((b) => b.components.button?.emit === "resume"), "이어하기 버튼이 없다");
  s.within(40, (st) => st.scene === "gate", "새로 시작", "start").wait(3);
  assert.equal(s.state.vars.hasWing, 0);
  assert.equal(s.state.vars.maxHp, 5);
});

test("제단에 들어선 틱에 쓰러지면 저장하지 않는다", () => {
  const s = scenario(from("gate", { hp: 1 })).wait(3);
  const shrine = all(s.state, C.shrine)[0];
  place(s.state, all(s.state, C.hound)[0].id, shrine.pos.x, feet(8));
  place(s.state, hero(s.state)!.id, shrine.pos.x, feet(8));
  s.wait(4);
  assert.ok(!hero(s.state), "기사가 쓰러졌다");
  assert.equal(s.state.saves[0], null, "쓰러진 판은 저장되지 않는다");
  s.within(300, (st) => !!hero(st), "구역 입구에서 다시 일어난다");
});

test("이어하기는 저장한 판을 잇고, 새로 시작한 판은 앞 판의 저장으로 돌아가지 않는다", () => {
  // 앞 판: 날개를 얻고 제단에서 쉰 뒤 쓰러진다 → 저장한 판을 불러온다 (쓰러진 횟수는 남는다)
  const s = scenario(from("gate")).wait(3);
  const shrineX = all(s.state, C.shrine)[0].pos.x;
  const die = (what: string, done: (st: State, ev: { type: string }[]) => boolean) => {
    s.state.vars.hp = 1;
    place(s.state, hero(s.state)!.id, shrineX + 200, feet(8));
    s.within(600, (st, ev) => {
      const h = hero(st), dog = all(st, C.hound)[0];
      if (h && dog && st.vars.hp === 1) place(st, dog.id, h.pos.x, h.pos.y);
      return done(st, ev);
    }, what);
  };
  s.state.vars.hasWing = 1;
  place(s.state, hero(s.state)!.id, shrineX, feet(8));
  s.wait(3);
  die("쓰러지면 저장한 판을 불러온다", (_, ev) => ev.some((e) => e.type === "loaded"));
  assert.equal(s.state.vars.banner, "제단의 불 곁에서 깨어났다");
  assert.equal(s.state.vars.deaths, 1, "쓰러진 횟수는 불러와도 남는다");
  // 악마를 쓰러뜨린 것처럼 엔딩 → 타이틀: 저장이 있으니 이어하기가 포커스를 받고 구역 이름을 보인다
  s.state.events.push({ tick: s.state.tick, type: "bossdown", a: 0, b: 0 });
  s.within(5, (st) => st.scene === "ending", "엔딩으로").wait(25).within(40, (st) => st.scene === "title", "타이틀로", "start").wait(25);
  const cont = all(s.state, C.button).find((b) => b.components.button?.emit === "resume");
  assert.ok(cont?.components.button?.focused, "이어하기 버튼이 포커스를 받는다");
  assert.equal(s.state.vars.saveInfo, "성문 앞 · 잿빛 마을");
  const title = s.fork();
  s.within(40, (st) => st.scene === "gate", "이어하기", "start").wait(2);
  assert.equal(s.state.vars.hasWing, 1, "저장한 판의 날개가 있다");
  // 새로 시작: 날개와 쓰러진 횟수가 지워지고, 제단에 닿기 전에 쓰러지면 앞 판의 저장이 아니라 구역 입구에서 다시
  title.tap("up").wait(2).within(40, (st) => st.scene === "gate", "새로 시작", "start").wait(3);
  assert.deepEqual([title.state.vars.hasWing, title.state.vars.deaths], [0, 0]);
});

test("성의 길: 날개 없이는 성문 서쪽 기둥과 납골당 아래층 턱을 못 오르고, 대회랑 해골 더미를 찍어 부수면 지하로 떨어진다", () => {
  // 한 번 뛰기 + 턱 잡기로 오를 수 있는 가장 높은 곳 (달린 틱·점프 길이를 훑는다)
  const highest = (scene: string, x: number, row: number, dir: "left" | "right", wing: number) => {
    let top = Infinity;
    for (const run of [0, 8, 16]) for (const j of [6, 12, 20]) {
      const s = scenario(from(scene, { hp: 99, hasWing: wing })).wait(3);
      for (const o of all(s.state, C.foe)) place(s.state, o.id, 3 * TS, 2 * TS);
      place(s.state, hero(s.state)!.id, x, feet(row));
      s.wait(3).hold(dir, run).hold([dir, "jump"], j).hold([dir], 8).hold([dir, "jump"], 20).hold(dir, 40);
      top = Math.min(top, hero(s.state)!.pos.y);
    }
    return top;
  };
  assert.ok(highest("gate", 12 * TS, 8, "left", 0) > feet(8) - 4 * TS + 8, "성문 서쪽 기둥은 날개 없이 못 오른다");
  assert.ok(highest("gate", 12 * TS, 8, "left", 1) < feet(4) + 2, "날개로는 오른다");
  assert.ok(highest("crypt", 53 * TS, 25, "right", 0) > feet(21) + 8, "납골당 아래층 동쪽 턱은 날개 없이 못 오른다");
  // 오우거가 쓰러지기 전엔 날개가 없다
  assert.ok(!all(scenario(from("crypt")).wait(2).state, C.item).some((e) => e.components.item?.kind === 2));
  // 대회랑 들머리 층의 해골 더미: 찍어 부수면 지하로
  const s = scenario(from("hall", { hp: 99 })).wait(3);
  for (const o of all(s.state, C.foe)) place(s.state, o.id, 70 * TS, 2 * TS);
  const pile = all(s.state, C.bones)[0];
  place(s.state, hero(s.state)!.id, pile.pos.x, feet(29) - 100);
  s.wait(1).hold(["down", "attack"], 1);
  s.within(30, (st) => all(st, C.bones).length === 0, "찍으면 부서진다", "down");
  s.within(120, (st) => !!hero(st)?.onGround && hero(st)!.pos.y > 37 * TS, "지하 바닥에 내려선다");
});

test("납골당 위층 낮은 틈은 선 채로 못 지나고 미끄러져야 지난다", () => {
  const s = scenario(from("crypt", { hp: 99, hasDash: 1 })).wait(3);
  for (const o of all(s.state, C.foe)) place(s.state, o.id, 3 * TS, 24 * TS);
  place(s.state, hero(s.state)!.id, 27 * TS, feet(8));
  s.wait(3).hold("right", 60);
  assert.ok(hero(s.state)!.pos.x < 30 * TS, "선 채로는 틈 앞에 막힌다");
  for (let i = 0; i < 6 && hero(s.state)!.pos.x < 33.5 * TS; i++) s.hold(["down", "right"], 2).hold(["down", "dash"], 1).hold("down", 30);
  s.hold("right", 20);
  assert.ok(hero(s.state)!.pos.x > 33 * TS, `미끄러져 지난다 (x ${hero(s.state)!.pos.x})`);
});

test("금 간 벽은 베면 무너져 숨은 방이 열리고(다시 들어와도 열림), 숨은 칼날은 칼 피해를 1 늘린다", () => {
  for (const [scene, row, dir] of [["forest", 17, "left"], ["hall", 29, "right"], ["caverns", 12, "left"]] as const) {
    const s = scenario(from(scene, { hp: 99 })).wait(3);
    for (const o of all(s.state, C.foe)) place(s.state, o.id, 30 * TS, 2 * TS);
    const wall = all(s.state, C.crumble)[0];
    assert.ok(wall, `${scene}: 금 간 벽이 있다`);
    const side = dir === "left" ? 1 : -1;
    place(s.state, hero(s.state)!.id, wall.pos.x + side * 34, feet(row));
    s.wait(3).hold(dir, 8);
    assert.ok(Math.abs(hero(s.state)!.pos.x - wall.pos.x) > 20, `${scene}: 벽이 막는다`);
    assert.equal(all(s.state, C.cover).length, 1, `${scene}: 숨은 방은 벽 그림으로 덮여 있다`);
    slashUntil(s, 4, (st) => all(st, C.crumble).length === 0, `${scene}: 베면 무너진다`, () => s.tap(dir));
    s.wait(1);
    assert.equal(all(s.state, C.cover).length, 0, `${scene}: 무너지면 숨은 방이 드러난다`);
    assert.match(String(s.state.vars.broken), new RegExp(`\\|${scene}:`));
    const n = s.state.vars.maxHp;
    s.within(200, (st) => st.scene === "relic", `${scene}: 숨은 방의 보물에 닿는다`, dir);
    if (scene === "caverns") assert.equal(s.state.vars.maxHp, Number(n) + 1, "동굴 숨은 방: 생명의 조각");
    else assert.equal(s.state.vars.relicName, "잊힌 칼날");
    const again = scenario(from(scene, { broken: String(s.state.vars.broken) })).wait(2);
    assert.equal(all(again.state, C.crumble).length + all(again.state, C.cover).length, 0, `${scene}: 다시 들어와도 열려 있다`);
  }
  const edge = (v: Record<string, number>) => {
    const s = scenario(from("gate", v)).wait(3);
    return Number(hero(s.state)!.components.hero?.edge ?? 0);
  };
  assert.equal(edge({}), 0);
  assert.equal(edge({ edgeForest: 1, edgeHall: 1 }), 2, "숨은 칼날 둘이면 칼 피해 +2");
});

/** 성문 앞 마을 사람(who)에게 다가가 ↑ 로 말을 건다 */
function talkTo(v: Record<string, number | string>, who: string) {
  const s = scenario(from("gate", { hp: 99, ...v })).wait(3);
  for (const f of all(s.state, C.foe)) place(s.state, f.id, 50 * TS, 2 * TS);
  const npc = all(s.state, C.npc).find((e) => e.components.npc?.who === who)!;
  place(s.state, hero(s.state)!.id, npc.pos.x, feet(8));
  s.wait(3).tap("up").wait(2);
  assert.equal(s.state.scene, "talk", `${who}: 말을 건다`);
  return s;
}
const saying = (s: ReturnType<typeof scenario>) => String(all(s.state, C.dialogue)[0]?.components.dialogue?.id);

test("다리지기 리아에게 ↑ 로 말을 걸면 지금 찾아야 할 곳을 알려 주고, 대화가 끝나면 성문으로 돌아온다", () => {
  const s = talkTo({}, "heroine");
  assert.equal(saying(s), "hint_wing");
  for (let i = 0; i < 6 && s.state.scene === "talk"; i++) s.tap("attack").wait(2);
  assert.equal(s.state.scene, "gate", "대사를 넘기면 돌아온다");
  assert.equal(saying(talkTo({ hasWing: 1 }, "heroine")), "hint_dash");
  assert.equal(saying(talkTo({ hasWing: 1, hasDash: 1 }, "heroine")), "hint_claw");
  assert.equal(saying(talkTo({ hasWing: 1, hasDash: 1, hasClaw: 1, hasDagger: 1 }, "heroine")), "hint_lair");
});

test("보석 상인 세라: 푸른 보석으로 생명의 조각·칼 숫돌·영혼 그릇을 하나씩 산다 (모자라면 못 사고, 산 것은 다시 못 산다)", () => {
  const buy = (s: ReturnType<typeof scenario>, i: number) => {
    s.wait(3);
    for (let k = 0; k < i; k++) s.tap("down").wait(1);
    s.tap("attack").wait(3);
    return saying(s);
  };
  assert.equal(buy(talkTo({ jades: 5 }, "dancer"), 0), "shop_poor", "보석이 모자라면 못 산다");
  const s = talkTo({ jades: 100 }, "dancer");
  assert.equal(saying(s), "shop");
  assert.equal(buy(s, 0), "shop_thanks");
  assert.equal(s.state.vars.maxHp, 6);
  assert.equal(s.state.vars.hp, 6, "체력도 가득");
  assert.equal(s.state.vars.jades, 70);
  const again = talkTo({ jades: 100, shopShard: 1 }, "dancer");
  assert.equal(buy(again, 0), "shop_sold", "산 것은 다시 못 산다");
  const edge = talkTo({ jades: 100 }, "dancer");
  buy(edge, 1);
  assert.equal(edge.state.vars.edgeShop, 1);
  for (let i = 0; i < 6 && edge.state.scene === "talk"; i++) edge.tap("attack").wait(2);
  edge.wait(3);
  assert.equal(Number(hero(edge.state)!.components.hero?.edge), 1, "숫돌: 칼 피해 +1");
  const vessel = talkTo({ jades: 100 }, "dancer");
  buy(vessel, 2);
  assert.equal(vessel.state.vars.soulSlots, 3, "영혼 그릇: 늘 켜짐 칸 +1");
});

test("적을 쓰러뜨리면 가끔 푸른 보석이 떨어지고, 닿으면 줍는다. 보스는 여러 개를 남긴다", () => {
  let dropped = 0;
  for (let seed = 1; seed <= 12 && !dropped; seed++) {
    const s = scenario(from("gate", { hp: 99 }), { seed }).wait(3);
    const dog = all(s.state, C.hound)[0];
    place(s.state, hero(s.state)!.id, dog.pos.x - 36, feet(8));
    slashUntil(s, 4, (st) => !all(st, C.hound).some((d) => d.id === dog.id), "사냥개를 쓰러뜨린다");
    const jade = all(s.state, C.item).find((e) => e.components.item?.kind === 15);
    if (!jade && !s.state.vars.jades) continue;
    dropped += 1;
    if (jade) place(s.state, hero(s.state)!.id, jade.pos.x, jade.pos.y);
    s.wait(3);
    assert.equal(s.state.vars.jades, 1, "보석을 줍는다");
  }
  assert.ok(dropped, "열두 판 중에 한 번은 떨어진다");
  const s = scenario(from("crypt", { hp: 99 })).wait(3);
  place(s.state, hero(s.state)!.id, 20 * TS, feet(25));
  s.wait(3);
  const ogre = all(s.state, C.ogre)[0];
  setHp(s.state, ogre.id, 1);
  slashUntil(s, 4, (st) => st.vars.ogreDown === 1, "오우거를 쓰러뜨린다", () => {
    const o = all(s.state, C.ogre)[0];
    if (o) place(s.state, hero(s.state)!.id, o.pos.x - 40, feet(25)), s.wait(1).tap("right");
  });
  for (let i = 0; i < 4 && s.state.scene !== "crypt"; i++) s.wait(25).tap("start").wait(2); // 오우거 영혼 설명 화면을 닫는다
  const n = all(s.state, C.item).filter((e) => e.components.item?.kind === 15).length + Number(s.state.vars.jades);
  assert.ok(n >= 8, `보스는 보석 여덟 개 (${n}, 씬 ${s.state.scene})`);
});

const scale = { souls: "|soul_meerman|", soulPassive: "|soul_meerman|" };

test("헤엄: 인어 비늘을 끼면 물속에서 천천히 가라앉고 점프로 물을 차오른다. 잠긴 구역에서 비늘이 없으면 숨이 막힌다", () => {
  const s = scenario(from("wreck", { hp: 99, ...scale })).wait(3);
  for (const f of all(s.state, C.foe)) place(s.state, f.id, 2 * TS, 25 * TS);
  place(s.state, hero(s.state)!.id, 12 * TS, 5 * TS);
  s.wait(30);
  assert.ok(hero(s.state)!.vel.y <= 70 && hero(s.state)!.vel.y > 0, `천천히 가라앉는다 (${hero(s.state)!.vel.y})`);
  const y0 = hero(s.state)!.pos.y;
  for (let i = 0; i < 6; i++) s.tap("jump").wait(6);
  assert.ok(hero(s.state)!.pos.y < y0 - 2 * TS, `물을 차고 오른다 (${y0} → ${hero(s.state)!.pos.y})`);
  const dry = scenario(from("wreck", { hp: 5 })).wait(3);
  for (const f of all(dry.state, C.foe)) place(dry.state, f.id, 2 * TS, 25 * TS);
  dry.wait(200);
  assert.ok(Number(dry.state.vars.hp) < 5, "비늘 없이 잠긴 구역에 있으면 숨이 막혀 다친다");
  assert.ok(!dry.events.some((e) => e.type === "travel"), "숨이 막혀도 밀려나지 않는다 (입구 문으로 되밀려 동굴과 오가지 않는다)");
  assert.equal(Number(dry.state.vars.hp), 5 - Math.floor(200 / 90), "숨은 breathTicks 마다 한 번 막힌다");
});

test("가라앉은 배 무덤: 동굴 웅덩이 밑 물길로 들어가 끝의 보물 동굴에서 보석 더미를 얻고, 다시 오면 없다", () => {
  const s = scenario(from("caverns", { hp: 99, ...scale })).wait(3);
  for (const f of all(s.state, C.foe)) place(s.state, f.id, 2 * TS, 3 * TS);
  place(s.state, hero(s.state)!.id, 42 * TS, 20 * TS);
  s.within(200, (st) => hero(st)!.pos.y > 24 * TS, "웅덩이 바닥 구멍으로 가라앉는다");
  s.within(600, (st) => st.scene === "wreck", "웅덩이 밑 물길을 헤엄쳐 배 무덤으로", "right").wait(3);
  assert.equal(s.state.vars.areaName, "가라앉은 배 무덤");
  assert.ok(hero(s.state)!.pos.x < 3 * TS, "물길 문 옆에 선다");
  const back = scenario(from("wreck", { hp: 5, ...scale })).wait(3);
  for (const f of all(back.state, C.foe)) place(back.state, f.id, 2 * TS, 25 * TS);
  back.within(120, (st) => st.scene === "caverns", "물길로 돌아간다", "left").wait(20);
  assert.equal(Number(back.state.vars.hp), 5, "비늘이 있으면 물길에 돌아와도 데지 않는다");
  for (const f of all(back.state, C.foe)) place(back.state, f.id, 2 * TS, 3 * TS);
  back.hold("left", 260);
  for (let i = 0; i < 12 && hero(back.state)!.pos.y > 15 * TS; i++) back.hold(["left", "jump"], 14).hold("left", 2);
  assert.ok(hero(back.state)!.pos.y < 15 * TS, `물길을 거슬러 헤엄쳐 웅덩이 밖으로 뛰어오른다 (${hero(back.state)!.pos.x},${hero(back.state)!.pos.y})`);
  const h = scenario(from("wreck", { hp: 99, jades: 3, ...scale })).wait(3);
  for (const f of all(h.state, C.foe)) place(h.state, f.id, 2 * TS, 25 * TS);
  place(h.state, hero(h.state)!.id, 57 * TS, 21 * TS);
  h.within(120, (st) => st.scene === "hoard", "보물 동굴로", "right").wait(3);
  const pile = entities(h.state).find((e) => e.prefab === "hoard")!;
  place(h.state, hero(h.state)!.id, pile.pos.x, feet(7));
  h.wait(3);
  assert.deepEqual([h.state.vars.jades, h.state.vars.hoardTaken], [28, 1], "보석 더미: 푸른 보석 25개");
  h.tap("start").wait(5).within(400, (st) => st.scene === "wreck", "배 무덤으로 돌아간다", "left");
  h.wait(5).hold("right", 1);
  place(h.state, hero(h.state)!.id, 57 * TS, 21 * TS);
  h.within(120, (st) => st.scene === "hoard", "다시 보물 동굴로", "right").wait(3);
  assert.ok(!entities(h.state).some((e) => e.prefab === "hoard"), "먹은 보물 더미는 다시 없다");
});

test("잠수 인어는 주인공을 보면 헤엄쳐 다가오고 가끔 달려든다", () => {
  const s = scenario(from("wreck", { hp: 99, ...scale })).wait(3);
  const d = all(s.state, C.diver)[0];
  place(s.state, hero(s.state)!.id, d.pos.x + 120, d.pos.y);
  s.within(30, (st) => all(st, C.diver).some((x) => x.components.fsm?.state === "chase"), "다가온다");
  s.within(120, (st) => all(st, C.diver).some((x) => x.components.fsm?.state === "lunge"), "달려든다");
});

test("탐사율: 유물·조각·보스·영혼을 모은 비율이 지도에 나오고, 엔딩 글과 마을 사람은 탐사율에 따라 달라진다", () => {
  const counts = (def.systems.find((x) => x.use === "progress")?.with?.counts ?? []) as string[];
  const souls = Object.keys(def.prefabs ?? {}).filter((n) => def.prefabs?.[n]?.components?.soul);
  const total = counts.length + souls.length;
  assert.ok(counts.length >= 20 && souls.length >= 10, `셀 것: 변수 ${counts.length}개, 영혼 ${souls.length}종`);
  const at = (v: Record<string, number | string>) => scenario(from("gate", v)).wait(2).state.vars.done;
  assert.equal(at({}), 0);
  assert.equal(at({ hasWing: 1, shardGate: 1, runSouls: `|${souls[0]}|` }), Math.floor((100 * 3) / total));
  assert.equal(at({ souls: `|${souls.join("|")}|` }), 0, "앞 판에 모은 영혼(souls 는 판을 넘어 남는다)은 이번 판 탐사율에 들지 않는다");
  const arenaDowns = ((def.systems.find((x) => x.use === "arenas")?.with?.rooms ?? []) as { down: string }[]).map((r) => r.down);
  const items = Object.keys(def.vars).filter((n) => /^(has|shard|edge|shop)[A-Z]/.test(n) && n !== "edgeShop");
  for (const n of [...arenaDowns, ...items, "hoardTaken"]) assert.ok(counts.includes(n), `탐사율이 ${n} 을 센다`);
  const all100 = { ...Object.fromEntries(counts.map((n) => [n, 1])), runSouls: `|${souls.join("|")}|` };
  assert.equal(at(all100), 100);
  const end = (v: Record<string, number | string>) => {
    const s = scenario(from("gate", { hp: 99, ...v })).wait(3);
    s.state.events.push({ tick: s.state.tick, type: "bossdown", a: 0, b: 0 });
    s.within(5, (st) => st.scene === "ending", "엔딩으로").wait(3);
    return { title: s.state.vars.endTitle, cast: entities(s.state).map((e) => e.prefab).filter((n) => n === "heroine" || n === "dancer") };
  };
  assert.deepEqual(end({}), { title: "첨탑에 새벽이 온다", cast: [] });
  const most = { ...Object.fromEntries(counts.slice(0, 20).map((n) => [n, 1])) };
  assert.deepEqual(end(most), { title: "잿빛 마을에 종이 울린다", cast: ["heroine"] });
  assert.deepEqual(end(all100), { title: "모든 영혼이 잠들다", cast: ["heroine", "dancer"] });
});

test("쓰러뜨린 보스의 영혼을 거두기 전에 나갔으면, 다시 들어올 때 그 자리에 영혼 구슬이 놓여 있다", () => {
  const orbs = (v: Record<string, number | string>) => all(scenario(from("crypt", v)).wait(2).state, C.soul_orb).map((o) => String(o.components.soul_orb?.soul));
  assert.ok(orbs({ ogreDown: 1 }).includes("soul_ogre"), "오우거 영혼 구슬");
  assert.ok(!orbs({ ogreDown: 1, souls: "|soul_ogre|" }).includes("soul_ogre"), "거둔 뒤에는 없다");
  assert.ok(!orbs({}).includes("soul_ogre"), "쓰러뜨리기 전에는 없다");
});
