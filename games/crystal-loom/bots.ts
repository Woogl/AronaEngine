// 플레이테스트 봇 (하한 → 상한 순). 타이틀에서는 select 로 시작한다. casual 은 처음 보이는 매치를, matcher 는 떨어진 뒤의 연쇄까지 따져 가장 많이 지워지는 교환을 고른다.
import { fieldOf } from "../../engine/sim/components.ts";
import { entitiesWith } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import { C, F, V, vars } from "./components.gen.ts";

const COLS = 8;
const ROWS = 8;

const markMatches = (kinds: number[][]): boolean[][] => {
  const marked: boolean[][] = [];
  for (let r = 0; r < ROWS; r++) marked.push(new Array<boolean>(COLS).fill(false));

  for (let r = 0; r < ROWS; r++) {
    let run = 1;
    for (let c = 1; c <= COLS; c++) {
      if (c < COLS && kinds[r][c] >= 0 && kinds[r][c] === kinds[r][c - 1]) {
        run += 1;
      } else {
        if (run >= 3) {
          for (let k = c - run; k < c; k++) marked[r][k] = true;
        }
        run = 1;
      }
    }
  }

  for (let c = 0; c < COLS; c++) {
    let run = 1;
    for (let r = 1; r <= ROWS; r++) {
      if (r < ROWS && kinds[r][c] >= 0 && kinds[r][c] === kinds[r - 1][c]) {
        run += 1;
      } else {
        if (run >= 3) {
          for (let k = r - run; k < r; k++) marked[k][c] = true;
        }
        run = 1;
      }
    }
  }

  return marked;
};

/** 교환한 뒤 판에서 지워질 결정 수. 연쇄는 지금 보이는 결정만으로 따지고(새로 떨어질 결정은 모른다) 뒤 단계일수록 크게 친다 */
const cascadeValue = (swapped: number[][]): number => {
  const kinds = swapped.map((line) => [...line]);
  let value = 0;
  for (let chain = 1; chain <= ROWS; chain++) {
    const marked = markMatches(kinds);
    let cleared = 0;
    for (let c = 0; c < COLS; c++) {
      let write = ROWS - 1;
      for (let r = ROWS - 1; r >= 0; r--) {
        if (marked[r][c]) {
          cleared += 1;
          continue;
        }
        kinds[write][c] = kinds[r][c];
        write -= 1;
      }
      for (let r = write; r >= 0; r--) kinds[r][c] = -1;
    }
    if (cleared === 0) break;
    value += cleared * chain;
  }
  return value;
};

/** 처음 보이는 매치만 찾을 때: 맞는 줄이 하나라도 있으면 1 */
const anyMatch = (kinds: number[][]): number => (markMatches(kinds).some((line) => line.includes(true)) ? 1 : 0);

const findSwap = (
  kinds: number[][],
  firstFound: boolean,
): { c1: number; r1: number; c2: number; r2: number } | undefined => {
  let bestScore = 0;
  let best: { c1: number; r1: number; c2: number; r2: number } | undefined;

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const k = kinds[r][c];
      if (k < 0) continue;
      if (c + 1 < COLS && kinds[r][c + 1] >= 0 && kinds[r][c + 1] !== k) {
        kinds[r][c] = kinds[r][c + 1];
        kinds[r][c + 1] = k;
        const score = firstFound ? anyMatch(kinds) : cascadeValue(kinds);
        kinds[r][c + 1] = kinds[r][c];
        kinds[r][c] = k;
        if (score > bestScore && !(firstFound && best)) {
          bestScore = score;
          best = { c1: c, r1: r, c2: c + 1, r2: r };
        }
      }
      if (r + 1 < ROWS && kinds[r + 1][c] >= 0 && kinds[r + 1][c] !== k) {
        kinds[r][c] = kinds[r + 1][c];
        kinds[r + 1][c] = k;
        const score = firstFound ? anyMatch(kinds) : cascadeValue(kinds);
        kinds[r + 1][c] = kinds[r][c];
        kinds[r][c] = k;
        if (score > bestScore && !(firstFound && best)) {
          bestScore = score;
          best = { c1: c, r1: r, c2: c, r2: r + 1 };
        }
      }
    }
  }
  return best;
};

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (s.scene === "title" && s.tick % 2 === 0 ? ["select"] : []);

/** 찾은 교환을 커서로 이동·선택·교환한다 */
const swapper =
  (firstFound: boolean): Policy =>
  (s) => {
  if (s.tick % 2 === 1) return [];
  if (s.scene === "title") return ["select"];
  if (s.scene !== "play") return [];

  const v = vars(s);
  if (v[V.phase] !== "idle") return [];

  const gems = entitiesWith(s, C.gem);
  if (gems.length < COLS * ROWS) return [];

  const kinds: number[][] = [];
  for (let r = 0; r < ROWS; r++) kinds.push(new Array<number>(COLS).fill(-1));
  for (const g of gems) {
    const col = Number(fieldOf(g.components, F.gem.col));
    const row = Number(fieldOf(g.components, F.gem.row));
    const kind = Number(fieldOf(g.components, F.gem.kind));
    if (row >= 0 && row < ROWS && col >= 0 && col < COLS) {
      kinds[row][col] = kind;
    }
  }

  const move = findSwap(kinds, firstFound);
  if (!move) return [];

  const cursor = entitiesWith(s, C.cursor)[0];
  if (!cursor) return [];
  const curCol = Number(fieldOf(cursor.components, F.cursor.col));
  const curRow = Number(fieldOf(cursor.components, F.cursor.row));

  const targetCol = v[V.selCol] === move.c1 && v[V.selRow] === move.r1 ? move.c2 : move.c1;
  const targetRow = v[V.selCol] === move.c1 && v[V.selRow] === move.r1 ? move.r2 : move.r1;

  if (curCol < targetCol) return ["right"];
  if (curCol > targetCol) return ["left"];
  if (curRow < targetRow) return ["down"];
  if (curRow > targetRow) return ["up"];
  return ["select"];
};

/** 가벼운 플레이: 위에서부터 처음 보이는 매치를 그대로 둔다 */
export const casual: Policy = swapper(true);

/** 숙련 봇: 가장 많이 지워지는 교환을 고른다 */
export const matcher: Policy = swapper(false);

export const bots = { idle, casual, matcher };
