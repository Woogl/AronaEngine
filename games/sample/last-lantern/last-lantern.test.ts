// Last Lantern 규칙 테스트: 문장 하나에 테스트 하나 (PR 본문의 규칙 목록과 같다).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldOf, has } from "../../../engine/sim/components.ts";
import { entitiesWith } from "../../../engine/sim/ecs.ts";
import { runHeadless } from "../../../engine/sim/headless.ts";
import type { GameDef, State } from "../../../engine/sim/types.ts";
import { gameContract } from "../../../engine/test/contract.ts";
import { scenario, type Scenario } from "../../../engine/test/scenario.ts";
import { C, F, vars } from "./components.gen.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;
const v = (s: State) => vars(s);
const hero = (s: State) => entitiesWith(s, C.hero)[0];
const foes = (s: State) => entitiesWith(s, C.foe);
const ticks = (seconds: number) => seconds * def.tickRate;
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

gameContract(game, { bot: "knight" });

/** 타이틀에서 오른쪽으로 n 칸 옮겨 고르고 판을 시작한다 */
function start(n = 0, g: { def: GameDef; systems: typeof systems } = game): Scenario {
  let s = scenario(g).wait(30);
  for (let i = 0; i < n; i++) s = s.tap("right").wait(2);
  const played = s.tap("confirm").wait(1);
  assert.ok(played.state.scene === "play" && hero(played.state), `판이 시작된다 (${played.state.scene})`);
  return played;
}

/** play 씬 정의 */
function play(d: GameDef) {
  const scene = d.scenes?.play;
  assert.ok(scene);
  return scene;
}

/** 레벨 업 화면이 끼어들지 않게 경험치 문턱을 아주 높인다 */
function noLevelUp(d: GameDef) {
  const scene = play(d);
  if (scene.vars) scene.vars.xpNext = 99999;
}

/** 정의를 고친 사본 (play 씬 director 의 events 등을 시험용으로 바꾼다) */
function tweak(edit: (d: GameDef) => void) {
  const d = structuredClone(def);
  edit(d);
  return { def: d, systems };
}

test("타이틀에서 주인공을 고르면 그 주인공이 자기 첫 무기를 쥐고 판이 시작된다", () => {
  const s = start(2); // 드워프 (도끼)
  assert.equal(v(s.state).hero, "dwarf");
  assert.equal(v(s.state).wAxe, 1);
  assert.equal(v(s.state).wKnife, 0);
  assert.ok(has(hero(s.state), C.player));
});

test("무기는 저절로 나가고, 맞은 적은 깜빡이며 밀려나고, 체력이 다하면 쓰러져 동전을 떨군다", () => {
  const s = start().within(ticks(20), (st, ev) => ev.some((e) => e.type === "die"), "20초 안에 적이 쓰러진다");
  const struck = s.events.filter((e) => e.type === "struck");
  assert.ok(struck.length > 0, "맞은 적이 없다");
  assert.ok(v(s.state).kills >= 1);
  assert.ok(entitiesWith(s.state, C.gem).length > 0, "떨군 동전이 없다");
  // 맞은 틱에 깜빡임(flash)과 밀림 속도가 붙는다
  const hit = start().within(ticks(20), (st, ev) => ev.some((e) => e.type === "struck"), "맞는다");
  const id = hit.events.filter((e) => e.type === "struck").at(-1)?.a;
  const f = foes(hit.state).find((e) => e.id === id);
  if (f) {
    assert.ok(Number(fieldOf(f.components, F.flash.ticks)) > 0, "깜빡이지 않는다");
    assert.ok(Math.abs(f.vel.x) + Math.abs(f.vel.y) > 0, "밀려나지 않는다");
  }
});

test("등불 반경 안의 동전은 끌려오고, 주우면 경험치가 차서 레벨 업 화면에 강화 카드 셋이 뜬다", () => {
  const s = start().within(ticks(60), (st) => st.scene === "levelup", "1분 안에 레벨 업 화면이 뜬다");
  assert.equal(entitiesWith(s.state, C.card).length, 3, "카드 셋");
  assert.ok(s.events.some((e) => e.type === "coin"), "동전을 주웠다");
});

test("강화 카드를 고르면 레벨이 오르고 그 강화가 붙는다", () => {
  const up = start().within(ticks(60), (st) => st.scene === "levelup", "레벨 업");
  const card = v(up.state).card1;
  const after = up.wait(3).tap("confirm").wait(1);
  assert.equal(after.state.scene, "play", "카드를 고르면 게임으로 돌아온다");
  assert.equal(v(after.state).lvl, 2);
  assert.ok(v(after.state).build.length > 0, "강화 목록이 빈다");
  assert.notEqual(card, "", "첫 카드가 비었다");
});

test("시간이 갈수록 더 많은 적이 몰려온다", () => {
  const r = runHeadless(def, systems, { seed: 2, maxTicks: ticks(150), policy: bots.knight });
  const spawned = (from: number, to: number) => r.events.filter((e) => e.type === "die" && e.tick >= ticks(from) && e.tick < ticks(to)).length;
  assert.ok(spawned(90, 150) > spawned(0, 60) * 2, `처치 수 0~60초 ${spawned(0, 60)}, 90~150초 ${spawned(90, 150)}`);
});

test("정예를 쓰러뜨리면 상자가 나오고, 열면 강화 카드를 하나 더 고른다", () => {
  const g = tweak((d) => {
    const dir = play(d).systems?.find((x) => x.use === "director");
    if (dir?.with) (dir.with.waves = []), (dir.with.events = [{ at: 1, prefab: "big_zombie", count: 1, ring: false, text: "정예", boss: "" }]);
    noLevelUp(d);
    const z = d.prefabs.big_zombie.components?.foe;
    if (z) z.hp = 1;
  });
  const s = start(0, g).within(ticks(15), (st) => entitiesWith(st, C.chest).length > 0, "정예가 상자를 떨군다", "right");
  const pending = v(s.state).pending;
  const chest = entitiesWith(s.state, C.chest)[0];
  assert.ok(chest);
  let walk = s;
  for (let i = 0; i < ticks(20) && walk.state.scene === "play" && entitiesWith(walk.state, C.chest).length > 0; i++) walk = walk.hold(toward(chest.pos, walk.state), 1);
  assert.ok(walk.events.some((e) => e.type === "open"), "상자에 닿으면 열린다");
  assert.ok(v(walk.state).pending > pending || walk.state.scene === "levelup", "열면 카드가 생긴다");
});

/** 주인공에서 pos 쪽 방향 키 */
function toward(pos: { x: number; y: number }, s: State) {
  const h = hero(s), keys: string[] = [];
  if (pos.x > h.pos.x + 4) keys.push("right");
  if (pos.x < h.pos.x - 4) keys.push("left");
  if (pos.y > h.pos.y + 4) keys.push("down");
  if (pos.y < h.pos.y - 4) keys.push("up");
  return keys;
}

test("상자는 밀면 밀리고, 적은 상자를 넘지 못한다", () => {
  const g = tweak((d) => {
    noLevelUp(d);
    const dir = play(d).systems?.find((x) => x.use === "director");
    if (dir?.with) (dir.with.waves = []), (dir.with.events = []);
  });
  let s = start(0, g);
  const crate0 = entitiesWith(s.state, C.crate).sort((a, b) => dist(a.pos, hero(s.state).pos) - dist(b.pos, hero(s.state).pos))[0];
  for (let i = 0; i < ticks(4); i++) s = s.hold(toward(crate0.pos, s.state), 1);
  const crate1 = entitiesWith(s.state, C.crate).find((e) => e.id === crate0.id);
  assert.ok(crate1 && dist(crate1.pos, crate0.pos) > 4, "상자가 밀리지 않았다");
  const foeStep = play(def).systems?.find((x) => x.use === "moveAndCollide" && x.with?.tag === "foe");
  assert.ok(([] as unknown[]).concat(foeStep?.with?.obstacles).includes(C.crate), "적의 장애물에 상자");
});

test("큰 적(seeker)은 무너진 벽에 막히면 길을 찾아 돌아온다", () => {
  const g = tweak((d) => {
    noLevelUp(d);
    const dir = play(d).systems?.find((x) => x.use === "director");
    if (dir?.with) (dir.with.waves = []), (dir.with.events = [{ at: 1, prefab: "ogre", count: 1, ring: false, text: "", boss: "" }]), (dir.with.spawnDist = 420);
    const o = d.prefabs.ogre.components;
    if (o?.foe) (o.foe.hp = 99999), (o.foe.maxHp = 99999), (o.foe.dmg = 0);
    if (o) delete o.caster;
  });
  const detoured = [1, 2, 3, 4, 5, 6, 7, 8].filter((seed) => {
    let s = scenario(g, { seed }).wait(30).tap("confirm").wait(1);
    let around = false;
    for (let i = 0; i < ticks(25); i++) {
      s = s.wait(1);
      const ogre = entitiesWith(s.state, C.seeker)[0];
      if (ogre && fieldOf(ogre.components, F.seeker.on) === 1) around = true;
      if (around && ogre && dist(ogre.pos, hero(s.state).pos) < 40) return true; // 돌아서 주인공에게 닿았다
    }
    return false;
  });
  assert.ok(detoured.length > 0, "벽을 돌아 주인공에게 닿은 판이 없다");
});

test("적에 닿으면 체력이 줄고, 다 하면 쓰러져 지고 버틴 시간이 최고 기록으로 남는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: ticks(240), policy: bots.idle });
  assert.equal(r.status, "lost");
  assert.equal(r.final.scene, "fallen");
  assert.ok(r.events.some((e) => e.type === "ouch"), "맞은 적이 없다");
  assert.ok(v(r.final).best > 0);
  assert.notEqual(v(r.final).bestText, "--:--");
});

test("구르는 동안에는 적에 닿아도 다치지 않는다", () => {
  const g = tweak((d) => {
    const dir = play(d).systems?.find((x) => x.use === "director");
    if (dir?.with) (dir.with.waves = []), (dir.with.events = [{ at: 1, prefab: "big_zombie", count: 1, ring: true, text: "", boss: "" }]);
  });
  const s = start(0, g);
  const near = s.within(ticks(10), (st) => foes(st).some((f) => Math.abs(f.pos.x - hero(st).pos.x) + Math.abs(f.pos.y - hero(st).pos.y) < 40), "적이 다가온다");
  const rolled = near.hold(["dash", "right"], 1).hold("right", 10);
  assert.ok(rolled.events.some((e) => e.type === "roll"));
  assert.equal(v(rolled.state).hp, v(near.state).hp, "구르는 동안 다쳤다");
});

test("7분이 되면 보스가 나오고 카메라가 둘 다 담으며, 보스를 쓰러뜨리면 새벽이 와서 이긴다", () => {
  const g = tweak((d) => {
    const dir = play(d).systems?.find((x) => x.use === "director");
    if (dir?.with) (dir.with.waves = []), (dir.with.events = [{ at: 1, prefab: "big_demon", count: 1, ring: false, text: "대악마", boss: "대악마" }]);
    const b = d.prefabs.big_demon.components?.foe;
    if (b) (b.hp = 30), (b.maxHp = 30), (b.dmg = 0);
    delete d.prefabs.big_demon.components?.caster; // 시험용 보스는 쏘지 않는다
    noLevelUp(d);
  });
  const boss = start(0, g).within(ticks(3), (st) => entitiesWith(st, C.boss).length > 0, "보스가 나온다");
  assert.ok(has(entitiesWith(boss.state, C.boss)[0], C.cam), "보스에 카메라가 붙는다");
  assert.equal(v(boss.state).bossName, "대악마");
  const won = boss.within(ticks(60), (st) => st.scene === "dawn", "보스를 쓰러뜨리면 새벽 화면");
  assert.equal(def.scenes?.dawn?.result, "won");
  assert.equal(v(won.state).wins, 1);
  // 실제 시간표의 보스는 7:00 (420초)
  const real = play(def).systems?.find((x) => x.use === "director")?.with?.events as { at: number; boss: string }[];
  assert.ok(real.some((e) => e.boss !== "" && e.at === 420));
});

test("멈춤에서 저장하고 나가면 타이틀에 이어 하기가 생기고, 고르면 저장한 그 판으로 돌아간다", () => {
  const played = start().wait(ticks(8));
  const before = { time: v(played.state).time, kills: v(played.state).kills, x: hero(played.state).pos.x };
  const paused = played.tap("menu").wait(1);
  assert.equal(paused.state.scene, "pause");
  const title = paused.tap("down").wait(2).tap("confirm").wait(2);
  assert.equal(title.state.scene, "title", "저장하고 타이틀로");
  assert.equal(v(title.state).suspended, 1);
  const resumeButton = (st: State) => entitiesWith(st, C.button).find((e) => fieldOf(e.components, F.button.emit) === "resume");
  const shown = title.wait(3);
  assert.ok(resumeButton(shown.state), "이어 하기 버튼");
  assert.match(String(v(shown.state).suspendInfo), /Lv 1/);
  assert.equal(fieldOf(resumeButton(shown.state)?.components ?? {}, F.button.focused), true, "이어 하기에 먼저 포커스");
  const back = shown.tap("confirm").wait(1);
  assert.equal(back.state.scene, "play", "이어 하기로 판에 돌아간다");
  const after = back.wait(3);
  assert.equal(after.state.scene, "play", "불러온 판이 다시 타이틀로 나가지 않는다");
  assert.equal(v(after.state).time, before.time);
  assert.ok(v(after.state).kills >= before.kills);
  assert.equal(v(after.state).suspended, 0, "한 번 이어 하면 저장은 쓰였다");
  assert.ok(Math.abs(hero(after.state).pos.x - before.x) < 20);
  // 저장한 판이 없으면 버튼이 없다
  assert.equal(resumeButton(scenario(game).wait(3).state), undefined);
});

for (const bot of ["knight", "elf", "dwarf", "wizard", "lizard"] as const) {
  test(`봇(${bot})이 고른 주인공으로 2분을 버틴다 (사람도 버틸 수 있는 하한)`, () => {
    const r = runHeadless(def, systems, { seed: 3, maxTicks: ticks(125), policy: bots[bot] });
    assert.equal(v(r.final).hero, bot);
    assert.notEqual(r.final.status, "lost", `${v(r.final).clock} 에 쓰러졌다`);
  });
}
