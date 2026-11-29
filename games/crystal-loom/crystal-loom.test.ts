// 크리스탈 룸 계약 테스트: 공통 gameContract + 규칙 문장 목록별 동작 검증.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldOf } from "../../engine/sim/components.ts";
import { entitiesWith } from "../../engine/sim/ecs.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { gameContract } from "../../engine/test/contract.ts";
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

test("매치로 빈 칸이 생기면 위쪽 보석이 아래로 떨어지고 빈 자리에 새 보석이 채워진다", () => {
  const { prefix, state, curCol, curRow } = startPlay(1);
  const beforeIds = new Set(entitiesWith(state, C.gem).map((g) => g.id));
  const pair = findAdjacentPair(readKinds(state), true);
  const swapSeq: string[][] = [
    ...prefix,
    ...moveInputs(curCol, curRow, pair.c1, pair.r1),
    ["select"],
    [],
    ...moveInputs(pair.c1, pair.r1, pair.c2, pair.r2),
    ["select"],
    [],
    ...Array.from({ length: 120 }, () => []),
  ];
  const r = runHeadless(def, systems, { seed: 1, maxTicks: swapSeq.length, inputs: swapSeq });
  const afterGems = entitiesWith(r.final, C.gem);
  assert.equal(afterGems.length, COLS * ROWS, "보석이 64개 모두 채워져야 한다");
  const newGems = afterGems.filter((g) => !beforeIds.has(g.id));
  assert.ok(newGems.length >= 3, `새 보석이 최소 3개 생겨야 함: ${newGems.length}`);
});

test("목표 점수에 도달하면 승리하고 승리 화면으로 전환된다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 3600, policy: bots.matcher });
  assert.equal(r.status, "won");
  assert.equal(r.final.scene, "win");
  assert.ok(vars(r.final)[V.score] >= vars(r.final)[V.target]);
});

test("목표 점수에 도달하지 못한 채 남은 횟수가 0이 되면 패배하고 패배 화면으로 전환된다", () => {
  const playScene = def.scenes?.play;
  assert.ok(playScene);
  const hardDef: GameDef = {
    ...def,
    vars: { ...def.vars, target: 999999 },
    scenes: {
      ...def.scenes,
      play: { ...playScene, vars: { ...playScene.vars, moves: 1 } },
    },
  };
  const r = runHeadless(hardDef, systems, { seed: 1, maxTicks: 1200, policy: bots.matcher });
  assert.equal(r.status, "lost");
  assert.equal(r.final.scene, "lose");
  assert.equal(vars(r.final)[V.moves], 0);
});

test("숙련 봇이 플레이하면 매치를 만들어 목표 점수에 도달해 승리한다", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const r = runHeadless(def, systems, { seed, maxTicks: 3600, policy: bots.matcher });
    assert.equal(r.status, "won", `seed=${seed} 에서 승리해야 함`);
  }
});
