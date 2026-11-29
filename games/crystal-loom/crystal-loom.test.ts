// 크리스탈 룸 계약 테스트: 공통 gameContract + 규칙 문장 목록별 동작 검증.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldOf } from "../../engine/sim/components.ts";
import { entitiesWith } from "../../engine/sim/ecs.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { type Scenario, scenario } from "../../engine/test/scenario.ts";
import { C, F, V, vars } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems, bots } = game;

const COLS = 8;
const ROWS = 8;

/** 현재 보드에서 (col, row) -> kind 2차원 배열을 읽는다 */
const readKinds = (state: State): number[][] => {
  const kinds: number[][] = [];
  for (let r = 0; r < ROWS; r++) kinds.push(new Array<number>(COLS).fill(-1));
  for (const g of entitiesWith(state, C.gem)) {
    const c = Number(fieldOf(g.components, F.gem.col));
    const r = Number(fieldOf(g.components, F.gem.row));
    const k = Number(fieldOf(g.components, F.gem.kind));
    if (r >= 0 && r < ROWS && c >= 0 && c < COLS) kinds[r][c] = k;
  }
  return kinds;
};

const hasMatch = (kinds: number[][]): boolean => {
  for (let r = 0; r < ROWS; r++) {
    let run = 1;
    for (let c = 1; c < COLS; c++) {
      run = kinds[r][c] === kinds[r][c - 1] && kinds[r][c] >= 0 ? run + 1 : 1;
      if (run >= 3) return true;
    }
  }
  for (let c = 0; c < COLS; c++) {
    let run = 1;
    for (let r = 1; r < ROWS; r++) {
      run = kinds[r][c] === kinds[r - 1][c] && kinds[r][c] >= 0 ? run + 1 : 1;
      if (run >= 3) return true;
    }
  }
  return false;
};

/** 매치가 되거나(wantMatch=true) 안 되는(wantMatch=false) 인접 쌍 하나를 찾는다 */
const findAdjacentPair = (
  kinds: number[][],
  wantMatch: boolean,
): { c1: number; r1: number; c2: number; r2: number } => {
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const k = kinds[r][c];
      if (c + 1 < COLS && kinds[r][c + 1] !== k) {
        kinds[r][c] = kinds[r][c + 1];
        kinds[r][c + 1] = k;
        const ok = hasMatch(kinds);
        kinds[r][c + 1] = kinds[r][c];
        kinds[r][c] = k;
        if (ok === wantMatch) return { c1: c, r1: r, c2: c + 1, r2: r };
      }
      if (r + 1 < ROWS && kinds[r + 1][c] !== k) {
        kinds[r][c] = kinds[r + 1][c];
        kinds[r + 1][c] = k;
        const ok = hasMatch(kinds);
        kinds[r + 1][c] = kinds[r][c];
        kinds[r][c] = k;
        if (ok === wantMatch) return { c1: c, r1: r, c2: c, r2: r + 1 };
      }
    }
  }
  throw new Error(`인접 쌍을 찾지 못함 (wantMatch=${wantMatch})`);
};

/** 커서를 (fromC, fromR) 에서 (toC, toR) 로 이동시키는 입력 펄스 배열 */
const moveInputs = (fromC: number, fromR: number, toC: number, toR: number): string[][] => {
  const out: string[][] = [];
  for (let c = fromC; c < toC; c++) out.push(["right"], []);
  for (let c = fromC; c > toC; c--) out.push(["left"], []);
  for (let r = fromR; r < toR; r++) out.push(["down"], []);
  for (let r = fromR; r > toR; r--) out.push(["up"], []);
  return out;
};

/** 타이틀을 통과해 보드가 준비된 play 씬 초기 입력과 상태를 돌려준다 */
const startPlay = (seed = 1): { prefix: string[][]; state: State; curCol: number; curRow: number } => {
  const prefix: string[][] = [["select"], [], [], []];
  const r = runHeadless(def, systems, { seed, maxTicks: prefix.length, inputs: prefix });
  const cursor = entitiesWith(r.final, C.cursor)[0];
  assert.ok(cursor, "커서 엔티티가 있어야 한다");
  return {
    prefix,
    state: r.final,
    curCol: Number(fieldOf(cursor.components, F.cursor.col)),
    curRow: Number(fieldOf(cursor.components, F.cursor.row)),
  };
};

/** 보드 시스템(matchBoard)의 with 값 일부만 바꾼 게임 정의 */
const withBoard = (over: Record<string, number[]>): GameDef => ({
  ...def,
  systems: (def.systems ?? []).map((s) => (s.use === "matchBoard" ? { ...s, with: { ...s.with, ...over } } : s)),
});

const boardParam = (key: string): number => {
  const value = (def.systems ?? []).find((s) => s.use === "matchBoard")?.with?.[key];
  assert.equal(typeof value, "number", `matchBoard.with.${key}`);
  return Number(value);
};

/** 타이틀을 넘기고, 맞는 교환 하나를 커서로 둔 시나리오와 그 교환 자리·교환 전 상태를 돌려준다 */
const swapOnce = (d: GameDef): { sc: Scenario; pair: ReturnType<typeof findAdjacentPair>; before: State } => {
  const sc = scenario({ def: d, systems }).tap("select").wait(2);
  const before = sc.state;
  const cursor = entitiesWith(before, C.cursor)[0];
  assert.ok(cursor, "커서 엔티티가 있어야 한다");
  const pair = findAdjacentPair(readKinds(before), true);
  const walk = (inputs: string[][]) => inputs.forEach((input) => sc.hold(input, 1));
  walk(moveInputs(Number(fieldOf(cursor.components, F.cursor.col)), Number(fieldOf(cursor.components, F.cursor.row)), pair.c1, pair.r1));
  sc.tap("select");
  walk(moveInputs(pair.c1, pair.r1, pair.c2, pair.r2));
  sc.tap("select");
  return { sc, pair, before };
};

/** 첫 매치 하나로 1 스테이지를 넘기는 두 스테이지짜리 정의로 2 스테이지에 들어선 틱까지 간다. last = 넘어가기 직전 틱의 상태 */
const reachStageTwo = (kinds: number[]): { d: GameDef; sc: Scenario; last: State } => {
  const d = withBoard({ stageTargets: [100, 999999], stageMoves: [5, 7], stageKinds: kinds });
  const { sc } = swapOnce(d);
  let last = sc.state;
  for (let t = 0; t < 600 && vars(sc.state)[V.stage] === 1; t++) {
    last = sc.state;
    sc.wait(1);
  }
  assert.equal(vars(sc.state)[V.stage], 2, "2 스테이지로 넘어가야 한다");
  return { d, sc, last };
};

gameContract(game, { bot: "matcher" });

test("타이틀 화면에서 시작 버튼을 누르면 플레이 씬으로 전환된다", () => {
  const inputs: string[][] = [["select"], []];
  const r = runHeadless(def, systems, { seed: 1, maxTicks: inputs.length, inputs });
  assert.equal(r.final.scene, "play");
});

test("플레이 중 방향키를 누르면 커서가 보드 안에서 한 칸 이동한다", () => {
  const { prefix, curCol, curRow } = startPlay(1);
  const inputs: string[][] = [...prefix, ["right"], [], ["down"], []];
  const r = runHeadless(def, systems, { seed: 1, maxTicks: inputs.length, inputs });
  const cursor = entitiesWith(r.final, C.cursor)[0];
  assert.ok(cursor);
  assert.equal(fieldOf(cursor.components, F.cursor.col), curCol + 1);
  assert.equal(fieldOf(cursor.components, F.cursor.row), curRow + 1);
});

test("커서로 보석을 선택하고 인접한 보석과 교환해 같은 색 3개 이상을 맞추면 보석이 사라지고 점수가 오르며 남은 횟수가 줄어든다", () => {
  const { prefix, state, curCol, curRow } = startPlay(1);
  const startMoves = vars(state)[V.moves];
  const pair = findAdjacentPair(readKinds(state), true);
  const swapSeq: string[][] = [
    ...prefix,
    ...moveInputs(curCol, curRow, pair.c1, pair.r1),
    ["select"],
    [],
    ...moveInputs(pair.c1, pair.r1, pair.c2, pair.r2),
    ["select"],
    [],
    ...Array.from({ length: 80 }, () => []),
  ];
  const r = runHeadless(def, systems, { seed: 1, maxTicks: swapSeq.length, inputs: swapSeq });
  const v = vars(r.final);
  assert.ok(v[V.score] > 0, `점수가 올라야 함: ${v[V.score]}`);
  assert.equal(v[V.moves], startMoves - 1, "남은 횟수가 1 줄어야 한다");
});

test("교환해도 3개 이상 맞지 않으면 두 보석이 원래 자리로 되돌아가고 남은 횟수는 줄지 않는다", () => {
  const { prefix, state, curCol, curRow } = startPlay(1);
  const startMoves = vars(state)[V.moves];
  const beforeKinds = readKinds(state);
  const pair = findAdjacentPair(readKinds(state), false);
  const swapSeq: string[][] = [
    ...prefix,
    ...moveInputs(curCol, curRow, pair.c1, pair.r1),
    ["select"],
    [],
    ...moveInputs(pair.c1, pair.r1, pair.c2, pair.r2),
    ["select"],
    [],
    ...Array.from({ length: 40 }, () => []),
  ];
  const r = runHeadless(def, systems, { seed: 1, maxTicks: swapSeq.length, inputs: swapSeq });
  const v = vars(r.final);
  const afterKinds = readKinds(r.final);
  assert.equal(v[V.score], 0, "점수는 0 그대로여야 한다");
  assert.equal(v[V.moves], startMoves, "남은 횟수는 줄지 않아야 한다");
  assert.equal(v[V.phase], "idle", "복귀 후 idle 로 돌아와야 한다");
  assert.equal(afterKinds[pair.r1][pair.c1], beforeKinds[pair.r1][pair.c1]);
  assert.equal(afterKinds[pair.r2][pair.c2], beforeKinds[pair.r2][pair.c2]);
});

test("매치로 빈 칸이 생기면 위쪽 보석이 지워진 칸 수만큼 아래로 떨어지고 맨 위 빈 자리에 새 보석이 채워진다", () => {
  const { sc, pair, before: start } = swapOnce(def);
  const before = new Map(
    entitiesWith(start, C.gem).map((g) => [
      g.id,
      { col: Number(fieldOf(g.components, F.gem.col)), row: Number(fieldOf(g.components, F.gem.row)) },
    ]),
  );
  // 교환 → 첫 소멸이 끝나 낙하가 시작된 틱까지 (연쇄가 섞이기 전)
  sc.within(200, (st) => vars(st)[V.phase] === "falling", "첫 소멸 뒤 낙하 시작");
  const s = sc.state;
  const after = entitiesWith(s, C.gem);
  assert.equal(after.length, COLS * ROWS, "보석이 64개 모두 채워져야 한다");
  const alive = new Set(after.map((g) => g.id));
  // 교환한 두 보석은 자리를 바꿨으므로 교환 뒤 자리로 본다
  const swapped = new Map([...before].map(([id, at]) => [id, { ...at }]));
  for (const at of swapped.values()) {
    if (at.col === pair.c1 && at.row === pair.r1) Object.assign(at, { col: pair.c2, row: pair.r2 });
    else if (at.col === pair.c2 && at.row === pair.r2) Object.assign(at, { col: pair.c1, row: pair.r1 });
  }
  const removed = [...swapped].filter(([id]) => !alive.has(id)).map(([, at]) => at);
  assert.ok(removed.length >= 3, `3개 이상 지워져야 함: ${removed.length}`);
  let fell = 0;
  for (const g of after) {
    const col = Number(fieldOf(g.components, F.gem.col));
    const row = Number(fieldOf(g.components, F.gem.row));
    const was = swapped.get(g.id);
    const gone = removed.filter((at) => at.col === col).length;
    if (!was) {
      assert.ok(row < gone, `새 보석은 지워진 수만큼의 맨 위 칸에 생긴다 (열 ${col}, 행 ${row}, 지워진 수 ${gone})`);
      continue;
    }
    const below = removed.filter((at) => at.col === was.col && at.row > was.row).length;
    assert.equal(col, was.col, "보석은 자기 열에서만 떨어진다");
    assert.equal(row, was.row + below, `아래에서 지워진 칸 수(${below})만큼 내려간다`);
    if (below > 0) fell += 1;
  }
  const newCount = after.filter((g) => !before.has(g.id)).length;
  assert.equal(newCount, removed.length, "지워진 수만큼 새 보석이 생긴다");
  // 가로 매치가 맨 윗줄이 아니면 떨어지는 보석이 있다. 시드 1 의 첫 매치는 그런 자리다
  assert.ok(fell > 0, "위쪽 보석이 실제로 내려가야 한다");
});

test("스테이지 목표 점수를 채우면 다음 스테이지로 넘어가 목표와 횟수가 새로 정해지고, 남은 횟수 하나마다 보너스 점수를 얻는다", () => {
  const { sc, last } = reachStageTwo([5, 5]);
  const before = vars(last);
  const v = vars(sc.state);
  assert.equal(before[V.moves], 4, "첫 매치 하나로 목표 100 을 넘긴다");
  assert.equal(v[V.score], before[V.score] + before[V.moves] * boardParam("moveBonus"));
  assert.equal(v[V.target], 999999);
  assert.equal(v[V.moves], 7);
  assert.equal(v[V.stageScore], 0);
  assert.equal(sc.state.status, "playing");
});

test("스테이지가 넘어가면 그 스테이지의 결정 종류 수로 새 판이 위에서 떨어져 채워진다", () => {
  const { sc, last } = reachStageTwo([5, 6]);
  assert.ok(readKinds(last).flat().every((k) => k >= 0 && k < 5), "1 스테이지에는 다섯 종류만 나온다");
  sc.wait(1); // 새 결정이 만들어진 다음 틱
  const top = boardParam("originY");
  assert.ok(entitiesWith(sc.state, C.gem).every((g) => g.pos.y < top), "새 판은 보드 위에서 떨어지기 시작한다");
  sc.within(300, (st) => vars(st)[V.phase] === "idle", "새 판이 다 떨어짐");
  const kinds = readKinds(sc.state).flat();
  assert.equal(kinds.filter((k) => k >= 0).length, COLS * ROWS);
  assert.ok(kinds.includes(5), "2 스테이지 판에는 여섯 번째 결정이 나온다");
  assert.equal(hasMatch(readKinds(sc.state)), false, "새 판은 이미 맞은 줄 없이 시작한다");
});

test("마지막 스테이지의 목표 점수에 도달하면 승리하고 승리 화면으로 전환된다", () => {
  const d = withBoard({ stageTargets: [100, 100], stageMoves: [5, 5], stageKinds: [5, 6] });
  const r = runHeadless(d, systems, { seed: 1, maxTicks: 3600, policy: bots.matcher });
  assert.equal(r.status, "won");
  assert.equal(r.final.scene, "win");
  assert.equal(vars(r.final)[V.stage], 2);
});

test("스테이지 목표에 도달하지 못한 채 남은 횟수가 0이 되면 패배하고 패배 화면으로 전환된다", () => {
  const d = withBoard({ stageTargets: [999999], stageMoves: [1], stageKinds: [5] });
  const r = runHeadless(d, systems, { seed: 1, maxTicks: 1200, policy: bots.matcher });
  assert.equal(r.status, "lost");
  assert.equal(r.final.scene, "lose");
  assert.equal(vars(r.final)[V.moves], 0);
});

test("숙련 봇은 다섯 스테이지를 모두 넘겨 승리하고, 아무것도 하지 않으면 끝나지 않는다", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const r = runHeadless(def, systems, { seed, maxTicks: 12000, policy: bots.matcher });
    assert.equal(r.status, "won", `seed=${seed} 에서 승리해야 함`);
    assert.equal(vars(r.final)[V.stage], vars(r.final)[V.stages]);
  }
  const idle = runHeadless(def, systems, { seed: 1, maxTicks: 1200, policy: bots.idle });
  assert.equal(idle.status, "playing");
  assert.equal(vars(idle.final)[V.score], 0);
});
