// Moss Keep 계약 테스트: 걷기·말 걸기·대화의 분기·줍기·클리어.
import assert from "node:assert/strict";
import { test } from "node:test";
import { has } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import { gameContract } from "../../engine/test/contract.ts";
import type { State } from "../../engine/sim/types.ts";
import { C } from "./components.gen.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;
const CELL = def.tilemap!.tileSize;
const player = (s: State) => entities(s).find((e) => has(e, C.player))!;
const cellOf = (s: State) => [Math.floor(player(s).pos.x / CELL), Math.floor(player(s).pos.y / CELL)];
/** 타이틀에서 시작 버튼을 고른 뒤 inputs 를 이어서 넣는다 */
const play = (inputs: string[][]) => runHeadless(def, systems, { seed: 1, maxTicks: inputs.length + 2, inputs: [["act"], [], ...inputs] });
const hold = (action: string, ticks: number) => Array<string[]>(ticks).fill([action]);
const tap = (action: string) => [[action], []];
/** 시작 칸(10,8)에서 장로(3,2) 아래 칸으로 걸어가 위를 본다: 왼쪽 7칸, 위로 5칸 (한 칸 8틱), 장로에 막혀 위를 보기만 한다 */
const toElder = [...hold("left", 56), ...hold("up", 48)];

gameContract(game, { bot: "quester" });

test("걷기: 방향을 누르면 한 칸씩 가고, 벽과 사람은 지나가지 못한다", () => {
  const start = play([]).final;
  assert.deepEqual(cellOf(start), [10, 8]);
  const one = play([...tap("right"), ...Array<string[]>(10).fill([])]).final;
  assert.deepEqual(cellOf(one), [11, 8], "짧게 눌러도 한 칸을 끝까지 간다");
  assert.equal(player(one).pos.x, 11 * CELL + CELL / 2);
  const wall = play(hold("down", 60)).final;
  assert.deepEqual(cellOf(wall), [10, 9], "아래 벽 앞에서 멈춘다");
  const elder = play([...toElder, ...hold("up", 30)]).final;
  assert.deepEqual(cellOf(elder), [3, 3], "장로 자리로는 못 들어간다");
});

test("말 걸기: 바라보는 옆 칸의 사람에게 act 를 누르면 대화 씬이 올라오고 방은 그대로 멈춘다", () => {
  const far = play(tap("act")).final;
  assert.equal(far.scene, "play", "앞에 아무도 없으면 아무 일도 없다");
  const r = play([...toElder, ...tap("act"), [], []]).final;
  assert.equal(r.scene, "talk");
  assert.deepEqual(r.below.map((b) => b.scene), ["play"]);
  const box = entities(r).find((e) => has(e, C.dialogue))!;
  assert.equal(box.components.dialogue.id, "elder_ask");
  assert.equal(box.components.label.text, "{@ask1}");
  assert.equal(entities(r).find((e) => has(e, C.speaker))!.components.label.text, "{@elder}");
});

test("대화: 선택지에서 첫 번째를 고르면 부탁을 받고, 두 번째를 고르면 받지 않은 채 방으로 돌아온다", () => {
  const ask = [...toElder, ...tap("act"), ...tap("act"), [], []]; // 말 걸기 → 첫 줄 넘기기 → 선택지가 뜬다
  const choosing = play(ask).final;
  assert.deepEqual(entities(choosing).filter((e) => has(e, C.choice)).map((e) => e.components.label.text), ["{@yes}", "{@no}"]);
  const yes = play([...ask, ...tap("act"), [], ...tap("act"), []]).final;
  assert.equal(yes.vars.quest, "accepted");
  assert.equal(yes.scene, "play", "수락 대사를 넘기면 방으로");
  const no = play([...ask, ...tap("down"), ...tap("act"), []]).final;
  assert.equal(no.vars.quest, "none");
  assert.equal(entities(no).find((e) => has(e, C.dialogue))!.components.dialogue.id, "elder_decline");
  const back = play([...ask, ...tap("down"), ...tap("act"), [], ...tap("act"), []]).final;
  assert.equal(back.scene, "play");
  assert.deepEqual(back.below, []);
  const again = play([...ask, ...tap("act"), [], ...tap("act"), [], ...tap("act"), [], []]).final;
  assert.equal(entities(again).find((e) => has(e, C.dialogue))!.components.dialogue.id, "elder_wait", "부탁을 받은 뒤 다시 말을 걸면 다른 대사");
});

test("대화: 버튼을 누른 자리(tap)로도 선택지를 고르고, 화면을 눌러 대사를 넘긴다", () => {
  const r = play([...toElder, ...tap("act"), ["tap", "@480,430"], [], [], [], ["tap", "@790,328"], [], []]).final;
  assert.equal(entities(r).find((e) => has(e, C.dialogue))!.components.dialogue.id, "elder_decline");
});

test("팻말: 선택지 없는 대사는 넘기면 끝나고 방으로 돌아온다", () => {
  // 시작 칸(10,8)에서 팻말(7,6) 오른쪽 칸(8,6)으로: 위로 2칸, 왼쪽 2칸, 팻말에 막혀 왼쪽을 본다
  const toSign = [...hold("up", 16), ...hold("left", 24)];
  const reading = play([...toSign, ...tap("act"), []]).final;
  assert.equal(entities(reading).find((e) => has(e, C.dialogue))!.components.dialogue.id, "sign");
  assert.equal(play([...toSign, ...tap("act"), [], ...tap("act"), []]).final.scene, "play");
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
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 20, inputs: [["down"], [], ["act"], [], ["down"], [], ["act"], [], ["act"], []] });
  assert.equal(r.final.scene, "settings");
  assert.equal(r.vars.volume, 20);
  assert.equal(r.vars.lang, "ko");
  const lang = runHeadless(def, systems, { seed: 1, maxTicks: 20, inputs: [["down"], [], ["act"], [], ["act"], [], ["act"], [], ["act"], []] });
  assert.equal(lang.vars.lang, "en", "세 번 바꾸면 ko → en → ko → en");
  const nested = play([["menu"], [], ["down"], [], ["act"], [], ["menu"], []]).final;
  assert.deepEqual([...nested.below.map((b) => b.scene), nested.scene], ["play", "pause"], "설정에서 menu 를 누르면 설정만 닫힌다");
  const quit = play([["menu"], [], ["down"], [], ["down"], [], ["act"], []]).final;
  assert.equal(quit.scene, "title");
  assert.deepEqual(quit.below, []);
});

test("저장: 언어와 소리는 저장되어 다음 판의 시작값이 된다", () => {
  assert.deepEqual(def.save?.vars, ["lang", "volume"]);
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 4, saved: { lang: "en", volume: 40 }, inputs: [[], []] });
  assert.equal(r.vars.lang, "en");
  assert.equal(r.vars.volume, 40, "타이틀 씬이 덮어쓰지 않는다");
});
