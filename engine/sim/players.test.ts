// 여러 플레이어: 플레이어별 입력 토큰("2:jump"), ctx.player·합친 입력, 플레이어별 값(players.vars)과 HUD {p1.score}·{보는 플레이어의 값}, 플레이어마다 카메라, 검증. (pawn 으로 고르는 조종 대상은 engine/modules/ 의 조작 모듈 테스트)
import assert from "node:assert/strict";
import { test } from "node:test";
import { orbitView, seenBy } from "./camera.ts";
import { buildFrame } from "./draw.ts";
import { readSave, saveData } from "./save.ts";
import { system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import type { GameDef } from "./types.ts";
import { validateDef } from "./validate.ts";
import { asPlayer, createState, hashState, parseInput, step } from "./world.ts";

const systems = {
  ...builtinSystems,
  // 테스트 전용: 플레이어마다 fire 를 새로 누른 틱에 그 플레이어의 score+1, 누구든 fire 를 새로 누른 틱에 anyone+1
  tally: system({}, "테스트: 플레이어별·합친 입력 세기", (ctx) => {
    ctx.game.players.forEach((p, i) => {
      if (ctx.player(i + 1).pressed.has("fire")) p.vars.score = Number(p.vars.score) + 1;
    });
    if (ctx.pressed.has("fire")) ctx.game.vars.anyone = Number(ctx.game.vars.anyone) + 1;
    if (ctx.released.has("fire")) ctx.game.vars.up = Number(ctx.game.vars.up) + 1;
  }),
};

const base = (): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 200, height: 100, background: "#000" },
  actions: { left: { keys: ["ArrowLeft"] }, right: { keys: ["ArrowRight"] }, up: { keys: ["ArrowUp"] }, down: { keys: ["ArrowDown"] }, fire: { keys: [" "] } },
  vars: { anyone: 0, up: 0 },
  players: { count: 2, vars: { score: 0, lives: 3 }, keys: [{ left: ["a"], right: ["d"], fire: ["f"] }] },
  components: { hero: {} },
  prefabs: {
    one: { components: { hero: {}, pawn: { player: 1 } } },
    two: { components: { hero: {}, pawn: { player: 2 } } },
    shared: { components: { hero: {} } },
  },
  initial: [{ prefab: "one", pos: { x: 50, y: 50 } }, { prefab: "two", pos: { x: 150, y: 50 } }, { prefab: "shared", pos: { x: 100, y: 20 } }],
  systems: [{ use: "tally" }],
  hud: [{ text: "{p1.score} : {p2.score}", x: 0, y: 0 }],
});

test("입력 토큰: 앞에 번호가 붙으면 그 플레이어의 것, 없으면 1번, 수를 넘는 번호는 버린다", () => {
  const [a, b] = parseInput(["left", "2:right", "2:@30,40", "2:~0,100", "3:fire", "@1,2"], 2);
  assert.deepEqual([[...a.actions], a.pointer, a.stick], [["left"], { x: 1, y: 2 }, undefined]);
  assert.deepEqual([[...b.actions], b.pointer, b.stick], [["right"], { x: 30, y: 40 }, { x: 0, y: 1 }]);
  assert.deepEqual(asPlayer(1, ["left", "@1,2"]), ["left", "@1,2"]);
  assert.deepEqual(asPlayer(2, ["left", "@1,2"]), ["2:left", "2:@1,2"]);
  assert.equal(parseInput(["2:fire"])[0].actions.size, 0, "플레이어가 하나인 게임에 2번 입력은 들어가지 않는다");
});

test("ctx.player(n): 플레이어마다 새로 누름·뗌을 따로 세고, ctx 의 입력은 누구든 누른 것이다", () => {
  const d = base();
  let s = createState(d, 1);
  for (const input of [["fire"], ["fire", "2:fire"], ["2:fire"], []]) s = step(d, systems, s, input);
  assert.deepEqual(s.players.map((p) => p.vars.score), [1, 1]);
  assert.deepEqual(s.vars, { anyone: 2, up: 2 }, "2번이 누른 틱도 새로 누른 틱이다 (1번이 누르고 있어도)");
  assert.deepEqual(step(d, systems, s, ["2:fire", "left"]).held, ["2:fire", "left"], "지난 틱 입력은 플레이어 번호와 함께 State 에");
  const solo: GameDef = { ...base(), players: undefined, hud: [], prefabs: { shared: base().prefabs.shared }, initial: [], systems: [{ use: "bad" }] };
  const bad = { ...systems, bad: system({}, "테스트: 없는 플레이어", (ctx) => void ctx.player(2)) };
  assert.throws(() => step(solo, bad, createState(solo, 1), []), /없는 플레이어 2/);
});

test("플레이어별 값: 플레이어마다 사본을 갖고, 씬이 덮어쓰며, 해시에 들어가고, HUD 가 {p1.score} 로 읽는다", () => {
  const d = base();
  d.scenes = { play: { players: { vars: { lives: 5 } } } };
  d.startScene = "play";
  const s0 = createState(d, 1);
  assert.deepEqual(s0.players, [{ vars: { score: 0, lives: 5 } }, { vars: { score: 0, lives: 5 } }]);
  const s = step(d, systems, s0, ["2:fire"]);
  assert.deepEqual([s.players[0].vars.score, s.players[1].vars.score, s0.players[1].vars.score], [0, 1, 0], "step 은 받은 State 를 고치지 않는다");
  assert.notEqual(hashState(s), hashState({ ...s, players: [s.players[0], { vars: { ...s.players[1].vars, score: 2 } }] }), "플레이어별 값만 달라도 해시가 다르다");
  const texts = buildFrame(d, s).cmds.flatMap((c) => (c.k === "text" ? [c.text] : []));
  assert.deepEqual(texts, ["0 : 1"]);
  assert.deepEqual(createState({ ...d, players: undefined, hud: [], scenes: undefined, startScene: undefined, initial: [], prefabs: {} }, 1).players, [], "players 가 없는 게임은 빈 배열");
});

test("검증: 플레이어 수·키·pawn 번호·플레이어별 값 참조를 실행 전에 거부한다", () => {
  const errs = (edit: (d: GameDef) => void) => {
    const d = base();
    edit(d);
    return validateDef(d, systems).join("\n");
  };
  assert.match(errs((d) => (d.players!.count = 5)), /players\.count: 1~4 정수/);
  assert.match(errs((d) => (d.players!.keys = [{ left: ["ArrowLeft"] }])), /players\.keys\[0\]\.left: 키 "ArrowLeft" 는 actions\.left 가 이미 쓴다/);
  assert.match(errs((d) => (d.players!.keys = [{ dash: ["q"] }])), /players\.keys\[0\]\.dash: 없는 액션/);
  assert.match(errs((d) => (d.players!.keys = [{}, {}])), /players\.keys: 2번 플레이어부터/);
  for (const bad of [[1], "a", []] as unknown[]) assert.match(errs((d) => (d.players!.keys = [{ left: bad as string[] }])), /players\.keys\[0\]\.left: 키 이름 배열/);
  assert.match(errs((d) => (d.players!.vars = { score: {} as number })), /players\.vars\.score: 숫자·글·참거짓/);
  assert.match(errs((d) => (d.prefabs.two.components!.pawn.player = 3)), /prefabs\.two\.components\.pawn\.player: 1~2/);
  assert.match(errs((d) => (d.hud = [{ text: "{p3.score}", x: 0, y: 0 }])), /없는 변수 \{p3\.score\}/);
  assert.match(errs((d) => (d.hud = [{ text: "{p1.coins}", x: 0, y: 0 }])), /없는 변수 \{p1\.coins\}/);
  assert.match(errs((d) => ((d.scenes = { play: { players: { vars: { lives: "x" } } } }), (d.startScene = "play"))), /scenes\.play\.players\.vars\.lives/);
  assert.match(errs((d) => (d.players!.vars = { Score: 0 })), /players\.vars\.Score: 이름은/);
  assert.match(errs((d) => (d.hud = [{ text: "{coins}", x: 0, y: 0 }])), /없는 변수 \{coins\}/);
  assert.match(errs((d) => ((d.players!.count = 1), (d.prefabs.two.components!.pawn.player = 1), (d.camera = { follow: "hero", perPlayer: true }))), /camera\.perPlayer: players\.count 가 2 이상/);
  assert.match(errs((d) => (d.camera = { follow: "hero", zoom: "score" })), /camera\.zoom: 숫자 vars 가 아닌 "score"/, "perPlayer 가 아니면 플레이어별 값을 못 읽는다");
  assert.match(errs((d) => (d.online = "nope")), /online: "nope" 를 발생시키는 버튼·시스템이 없음/);
  const solo = base();
  solo.players = undefined;
  solo.hud = [];
  assert.match(validateDef({ ...solo, online: "nope" }, systems).join("\n"), /online: 온라인은 기기마다 한 플레이어라 players\.count 가 2 이상/);
  assert.match(validateDef(solo, systems).join("\n"), /prefabs\.two\.components\.pawn\.player: 1~1/, "players 가 없는 게임에는 1번뿐이다");
});

test("플레이어마다 카메라 (camera.perPlayer): n번 카메라는 pawn n 을 따라가고 그 플레이어의 배율을 쓰며, 그리기는 보는 플레이어의 카메라·값으로", () => {
  const d = base();
  d.view = { width: 100, height: 50 };
  d.players!.vars = { ...d.players!.vars, zoom: 1, hint: "" };
  d.camera = { follow: "hero", perPlayer: true, zoom: "zoom", speed: 1e9 };
  d.hud = [{ text: "{hint}", x: 0, y: 0 }];
  assert.deepEqual(validateDef(d, systems), []);
  const s0 = createState(d, 1);
  assert.deepEqual([s0.camera.x, s0.camera.y], [25, 10], "1번은 pawn 1 (50, 50) 과 pawn 없는 (100, 20) 을 감싼 가운데 (75, 35)");
  assert.deepEqual([s0.camera.players?.[0].x, s0.camera.players?.[0].y], [100, 25], "2번은 pawn 2 (150, 50) 가 가운데");
  s0.players[1].vars.zoom = 2;
  s0.players[1].vars.hint = "two";
  s0.players[0].vars.hint = "one";
  const s = step(d, systems, s0, []);
  assert.deepEqual([s.camera.zoom, s.camera.players?.[0].zoom], [1, 2], "배율 변수 zoom 은 플레이어마다");
  const texts = (n?: number) => buildFrame(d, s, n ? { player: n } : {}).cmds.flatMap((c) => (c.k === "text" ? [c.text] : []));
  assert.deepEqual([texts(), texts(1), texts(2)], [["one"], ["one"], ["two"]], "{hint} 는 보는 플레이어의 값 (기본 1번)");
  assert.deepEqual(seenBy(s, 2).camera, s.camera.players?.[0]);
  assert.deepEqual(seenBy(s, 1).camera, s.camera);
  assert.notEqual(hashState(s), hashState({ ...s, camera: { ...s.camera, players: [{ ...s.camera.players![0], x: 1 }] } }), "2번 카메라도 해시에 들어간다");
  assert.deepEqual(readSave(d, saveData(d, s))?.camera, s.camera, "저장·불러오기도 2번 카메라를 지닌다");
  const alone = { ...d, initial: d.initial.filter((e) => e.prefab !== "two") };
  const a0 = createState(alone, 1);
  assert.deepEqual(a0.camera.players, [{ x: a0.camera.x, y: a0.camera.y, zoom: a0.camera.zoom }], "제 엔티티가 없는 2번(참가 전)은 1번 화면을 본다");
});

test("플레이어마다 3D 카메라: 바라보는 점은 제 pawn, orbit 변수는 제 값", () => {
  const d = base();
  d.players!.vars = { ...d.players!.vars, yaw: 0 };
  d.camera = { follow: "hero", perPlayer: true, orbit: { distance: 100, yaw: "yaw" } };
  assert.deepEqual(validateDef(d, systems), []);
  const s = createState(d, 1);
  s.players[1].vars.yaw = 90;
  assert.deepEqual([s.camera.look?.x, s.camera.players?.[0].look?.x], [50, 150]);
  const eye = (n: number) => orbitView(d, seenBy(s, n).camera, seenBy(s, n).vars)!.eye.map(Math.round);
  assert.deepEqual([eye(1)[0], eye(1)[1]], [50 - 82, 50], "1번은 yaw 0: +x 를 보니 눈은 -x 쪽 (기본 pitch 35)");
  assert.deepEqual([eye(2)[0], eye(2)[1]], [150, 50 - 82], "2번은 yaw 90: +y 를 보니 눈은 -y 쪽");
});
