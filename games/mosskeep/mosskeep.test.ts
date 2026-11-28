// Moss Keep 계약 테스트: 걷기·말 걸기·대화의 분기·줍기·클리어.
import assert from "node:assert/strict";
import { test } from "node:test";
import { has } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { scenario } from "../../engine/test/scenario.ts";
import type { State } from "../../engine/sim/types.ts";
import { C, V, vars } from "./components.gen.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;
const CELL = def.tilemap!.tileSize;
const player = (s: State) => entities(s).find((e) => has(e, C.player))!;
const cellOf = (s: State) => [Math.floor(player(s).pos.x / CELL), Math.floor(player(s).pos.y / CELL)];
const talkId = (s: State) => entities(s).find((e) => has(e, C.dialogue))!.components.dialogue.id;
/** 타이틀에서 시작 버튼을 고른 뒤의 방 */
const play = () => scenario(game).tap("act");
/** 시작 칸(10,8)에서 장로(3,2) 아래 칸으로 걸어가 위를 본다: 왼쪽 7칸, 위로 5칸 (한 칸 8틱), 장로에 막혀 위를 보기만 한다 */
const toElder = () => play().hold("left", 56).hold("up", 48);

gameContract(game, { bot: "quester" });

test("걷기: 방향을 누르면 한 칸씩 가고, 벽과 사람은 지나가지 못한다", () => {
  assert.deepEqual(cellOf(play().state), [10, 8]);
  const one = play().tap("right").wait(10).state;
  assert.deepEqual(cellOf(one), [11, 8], "짧게 눌러도 한 칸을 끝까지 간다");
  assert.equal(player(one).pos.x, 11 * CELL + CELL / 2);
  assert.deepEqual(cellOf(play().hold("down", 60).state), [10, 9], "아래 벽 앞에서 멈춘다");
  assert.deepEqual(cellOf(toElder().hold("up", 30).state), [3, 3], "장로 자리로는 못 들어간다");
});

test("말 걸기: 바라보는 옆 칸의 사람에게 act 를 누르면 대화 씬이 올라오고 방은 그대로 멈춘다", () => {
  assert.equal(play().tap("act").state.scene, "play", "앞에 아무도 없으면 아무 일도 없다");
  const r = toElder().tap("act").wait(2).state;
  assert.equal(r.scene, "talk");
  assert.deepEqual(r.below.map((b) => b.scene), ["play"]);
  assert.equal(talkId(r), "elder_ask");
  assert.equal(entities(r).find((e) => has(e, C.dialogue))!.components.label.text, "{@ask1}");
  assert.equal(entities(r).find((e) => has(e, C.speaker))!.components.label.text, "{@elder}");
});

test("대화: 선택지에서 첫 번째를 고르면 부탁을 받고, 두 번째를 고르면 받지 않은 채 방으로 돌아온다", () => {
  const ask = toElder().tap("act").tap("act").wait(2); // 말 걸기 → 첫 줄 넘기기 → 선택지가 뜬다
  assert.deepEqual(entities(ask.state).filter((e) => has(e, C.choice)).map((e) => e.components.label.text), ["{@yes}", "{@no}"]);
  const yes = ask.fork().tap("act").wait(1).tap("act").wait(1).state;
  assert.equal(yes.vars.quest, "accepted");
  assert.equal(yes.scene, "play", "수락 대사를 넘기면 방으로");
  const no = ask.fork().tap("down").tap("act").wait(1);
  assert.equal(no.state.vars.quest, "none");
  assert.equal(talkId(no.state), "elder_decline");
  const back = no.tap("act").wait(1).state;
  assert.equal(back.scene, "play");
  assert.deepEqual(back.below, []);
  const again = ask.fork().tap("act").wait(1).tap("act").wait(1).tap("act").wait(2).state;
  assert.equal(talkId(again), "elder_wait", "부탁을 받은 뒤 다시 말을 걸면 다른 대사");
});

test("대화: 버튼을 누른 자리(tap)로도 선택지를 고르고, 화면을 눌러 대사를 넘긴다", () => {
  const r = toElder().tap("act").hold(["tap", "@480,430"], 1).wait(3).hold(["tap", "@790,328"], 1).wait(2).state;
  assert.equal(talkId(r), "elder_decline");
});

test("팻말: 선택지 없는 대사는 넘기면 끝나고 방으로 돌아온다", () => {
  // 시작 칸(10,8)에서 팻말(7,6) 오른쪽 칸(8,6)으로: 위로 2칸, 왼쪽 2칸, 팻말에 막혀 왼쪽을 본다
  const reading = play().hold("up", 16).hold("left", 24).tap("act").wait(1);
  assert.equal(talkId(reading.state), "sign");
  assert.equal(reading.fork().tap("act").wait(1).state.scene, "talk", "두 줄이라 한 번 넘기면 아직 대화");
  assert.equal(reading.tap("act").tap("act").wait(1).state.scene, "play");
});

test("클리어: 퀘스트 봇이 부탁을 받고 등불을 주워 돌려주면 클리어 화면", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 1200, policy: bots.quester });
  assert.equal(r.status, "won", `씬 ${r.final.scene}, ${r.ticks}틱, quest ${r.vars.quest}, lantern ${r.vars.lantern}`);
  assert.equal(r.final.scene, "clear");
  assert.equal(r.vars.quest, "done");
  assert.ok(r.events.some((e) => e.type === "pickup"));
});

test("가만히 있으면 아무 일도 일어나지 않는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 600, policy: bots.idle });
  assert.equal(r.status, "playing");
  assert.equal(r.vars.quest, "none");
});

test("메뉴 흐름: 봇이 타이틀 → 설정(언어·소리 변경) → 게임 → 일시정지 → 계속을 메뉴만으로 지나 끝까지 간다", () => {
  const visited: string[] = [];
  const r = runHeadless(def, systems, {
    seed: 1,
    maxTicks: 2400,
    policy: (s, d) => {
      const at = [...s.below.map((b) => b.scene), s.scene].join(">");
      if (visited.at(-1) !== at) visited.push(at);
      return bots.tourist(s, d);
    },
  });
  const menus = visited.filter((v, i) => v !== "play>talk" && !(v === "play" && visited[i - 1] === "play>talk")); // 대화는 빼고 메뉴만 본다
  assert.deepEqual(menus.slice(0, 6), ["title", "title>settings", "title", "play", "play>pause", "play"], visited.join(" / "));
  assert.equal(r.vars.lang, "en", "언어를 바꿨다");
  assert.equal(r.vars.volume, 0, "소리 100 에서 한 번 더 올리면 0");
  assert.equal(r.status, "won", `씬 ${r.final.scene}`);
});

test("설정: 소리는 volumeStep 씩 오르다 최대를 넘으면 0, 언어는 번갈아 바뀌고, 일시정지에서 연 설정을 닫으면 일시정지로 돌아온다", () => {
  // 타이틀: 아래(설정) → 고르기. 설정: 아래(소리) → 고르기 두 번
  const settings = scenario(game).tap("down").tap("act");
  const r = settings.fork().tap("down").tap("act").tap("act").wait(10).state;
  assert.equal(r.scene, "settings");
  assert.equal(r.vars.volume, 20);
  assert.equal(r.vars.lang, "ko");
  const lang = settings.fork().tap("act").tap("act").tap("act").wait(10).state;
  assert.equal(lang.vars.lang, "en", "세 번 바꾸면 ko → en → ko → en");
  const nested = play().tap("menu").tap("down").tap("act").tap("menu").state;
  assert.deepEqual([...nested.below.map((b) => b.scene), nested.scene], ["play", "pause"], "설정에서 menu 를 누르면 설정만 닫힌다");
  const quit = play().tap("menu").tap("down").tap("down").tap("down").tap("act").state;
  assert.equal(quit.scene, "title");
  assert.deepEqual(quit.below, []);
});

test("저장: 언어와 소리는 저장되어 다음 판의 시작값이 된다", () => {
  assert.deepEqual(def.save?.vars, ["lang", "volume"]);
  const r = scenario(game, { saved: { lang: "en", volume: 40 } }).wait(4).state;
  assert.equal(r.vars.lang, "en");
  assert.equal(r.vars.volume, 40, "타이틀 씬이 덮어쓰지 않는다");
});

const crates = (s: State) => entities(s).filter((e) => has(e, C.crate)).map((e) => [Math.floor(e.pos.x / CELL), Math.floor(e.pos.y / CELL)]);

test("상자: 걸어 들어가면 한 칸 밀리고, 너머에 상자·벽이 있으면 밀리지 않는다", () => {
  assert.deepEqual(crates(play().state), [[5, 2], [7, 2]]);
  // 시작 칸(10,8)에서 왼쪽 6칸(4,8), 위로 6칸(4,2), 오른쪽으로 민다
  const one = play().hold("left", 48).hold("up", 48).tap("right").wait(10);
  assert.deepEqual(crates(one.state), [[6, 2], [7, 2]]);
  assert.deepEqual(cellOf(one.state), [5, 2], "민 자리로 들어간다");
  const stuck = one.hold("right", 30).state;
  assert.deepEqual(crates(stuck), [[6, 2], [7, 2]], "상자는 상자를 밀지 못한다");
  assert.deepEqual(cellOf(stuck), [5, 2]);
});

test("열쇠 문: 열쇠 없이는 막히고, 퀘스트 봇은 상자를 밀어 열쇠를 줍고 문을 연다", () => {
  // 시작 칸(10,8)에서 위로 3칸(10,5), 오른쪽 4칸(14,5), 위로 부딪힌다
  const shut = play().hold("up", 24).hold("right", 32).hold("up", 20).state;
  assert.deepEqual(cellOf(shut), [14, 5]);
  assert.ok(entities(shut).some((e) => has(e, C.gate)), "문은 그대로");
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 1500, policy: bots.quester });
  const types = r.events.map((e) => e.type);
  assert.ok(types.includes("push") && types.includes("unlock"), types.join(","));
  assert.equal(r.vars.key, 0, "열쇠는 문을 열며 쓴다");
});

test("가방: 가진 물건만 버튼으로 놓고, 고른 물건의 설명을 보여 준다", () => {
  const empty = play().tap("bag").wait(1).state;
  assert.equal(empty.scene, "bag");
  assert.equal(entities(empty).find((e) => has(e, C.bag_text))!.components.label.text, "{@bagEmpty}");
  // 상자를 밀고 열쇠를 줍는다: 왼쪽 4칸(6,8), 위로 6칸(6,2), 오른쪽(상자를 밀며 7,2), 위로 열쇠(7,1)
  const got = play().hold("left", 32).hold("up", 48).hold("right", 8).hold("up", 10).wait(4);
  assert.equal(vars(got.state)[V.key], 1);
  const s = got.fork().tap("bag").wait(2).state;
  assert.equal(s.scene, "bag");
  assert.deepEqual(entities(s).filter((e) => has(e, C.button) && e.components.button.emit).map((e) => e.components.label.text), ["{@keyName} ×{key}"]);
  assert.equal(entities(s).find((e) => has(e, C.bag_text))!.components.label.text, "{@keyDesc}");
  assert.equal(got.fork().tap("bag").wait(2).tap("bag").wait(1).state.scene, "play", "가방 키로 닫는다");
  // 일시정지 → 방 처음으로: 열쇠·상자가 처음 자리로 돌아오고 가진 열쇠도 0 (다시 주워도 하나)
  const reset = got.tap("menu").wait(2).tap("down").tap("down").tap("act").wait(2).state;
  assert.equal(reset.scene, "play");
  assert.equal(vars(reset)[V.key], 0);
  assert.deepEqual(crates(reset), [[5, 2], [7, 2]]);
});
