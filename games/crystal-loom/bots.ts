// 플레이테스트 봇 (하한 → 상한 순). 타이틀에서는 select 로 시작하고, matcher 는 최선의 매치를 찾아 교환한다.
import { fieldOf } from "../../engine/sim/components.ts";
import { entitiesWith } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import { C, F, V, vars } from "./components.gen.ts";

const COLS = 8;
const ROWS = 8;

const countMatches = (kinds: number[][]): number => {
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

  let total = 0;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (marked[r][c]) total += 1;
    }
  }
  return total;
};

const findBestSwap = (kinds: number[][]): { c1: number; r1: number; c2: number; r2: number } | undefined => {
  let bestScore = 0;
  let best: { c1: number; r1: number; c2: number; r2: number } | undefined;

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const k = kinds[r][c];
      if (k < 0) continue;
      if (c + 1 < COLS && kinds[r][c + 1] >= 0 && kinds[r][c + 1] !== k) {
        kinds[r][c] = kinds[r][c + 1];
        kinds[r][c + 1] = k;
        const score = countMatches(kinds);
        kinds[r][c + 1] = kinds[r][c];
        kinds[r][c] = k;
        if (score > bestScore) {
          bestScore = score;
          best = { c1: c, r1: r, c2: c + 1, r2: r };
        }
      }
      if (r + 1 < ROWS && kinds[r + 1][c] >= 0 && kinds[r + 1][c] !== k) {
        kinds[r][c] = kinds[r + 1][c];
        kinds[r + 1][c] = k;
        const score = countMatches(kinds);
        kinds[r + 1][c] = kinds[r][c];
        kinds[r][c] = k;
        if (score > bestScore) {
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

/** 숙련 봇: 가장 많이 지워지는 인접 교환을 찾아 커서로 이동·선택·교환한다 */
export const matcher: Policy = (s) => {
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

  const move = findBestSwap(kinds);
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

export const bots = { idle, matcher };
