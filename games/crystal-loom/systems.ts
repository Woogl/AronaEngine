// 크리스탈 룸 전용 시스템: 매치-3 보드 생성·조작·교환·매치·연쇄 낙하·승패 판정.
import { core, fieldCol, numCol } from "../../engine/sim/ecs.ts";
import { arr, emits, num, ref, str, system } from "../../engine/sim/params.ts";
import type { Ctx, SystemRegistry } from "../../engine/sim/types.ts";
import { F, V, vars } from "./components.gen.ts";

interface GemCell {
  id: number;
  kind: number;
}

const MAX_INIT_ATTEMPTS = 40;

const cellX = (originX: number, cellSize: number, col: number): number => originX + col * cellSize + cellSize / 2;
const cellY = (originY: number, cellSize: number, row: number): number => originY + row * cellSize + cellSize / 2;

/** 가로·세로 3개 이상 같은 종류가 이어진 칸을 찾는다 */
const findMatches = (kinds: number[][], cols: number, rows: number): { matched: boolean[][]; count: number } => {
  const matched: boolean[][] = [];
  for (let r = 0; r < rows; r++) matched.push(new Array<boolean>(cols).fill(false));

  for (let r = 0; r < rows; r++) {
    let run = 1;
    for (let c = 1; c <= cols; c++) {
      if (c < cols && kinds[r][c] >= 0 && kinds[r][c] === kinds[r][c - 1]) {
        run += 1;
      } else {
        if (run >= 3) {
          for (let k = c - run; k < c; k++) matched[r][k] = true;
        }
        run = 1;
      }
    }
  }

  for (let c = 0; c < cols; c++) {
    let run = 1;
    for (let r = 1; r <= rows; r++) {
      if (r < rows && kinds[r][c] >= 0 && kinds[r][c] === kinds[r - 1][c]) {
        run += 1;
      } else {
        if (run >= 3) {
          for (let k = r - run; k < r; k++) matched[k][c] = true;
        }
        run = 1;
      }
    }
  }

  let count = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (matched[r][c]) count += 1;
    }
  }
  return { matched, count };
};

/** 인접한 두 칸을 바꿨을 때 매치가 생기는 수가 하나라도 있는지 확인 */
const hasValidMove = (kinds: number[][], cols: number, rows: number): boolean => {
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const k = kinds[r][c];
      if (c + 1 < cols && kinds[r][c + 1] !== k) {
        kinds[r][c] = kinds[r][c + 1];
        kinds[r][c + 1] = k;
        const ok = findMatches(kinds, cols, rows).count > 0;
        kinds[r][c + 1] = kinds[r][c];
        kinds[r][c] = k;
        if (ok) return true;
      }
      if (r + 1 < rows && kinds[r + 1][c] !== k) {
        kinds[r][c] = kinds[r + 1][c];
        kinds[r + 1][c] = k;
        const ok = findMatches(kinds, cols, rows).count > 0;
        kinds[r + 1][c] = kinds[r][c];
        kinds[r][c] = k;
        if (ok) return true;
      }
    }
  }
  return false;
};

/** 초기 매치가 없고 최소 1개 이상의 유효한 수가 있는 보드 종류 배열을 만든다 */
const generateKinds = (ctx: Ctx, cols: number, rows: number, kindCount: number): number[][] => {
  let kinds: number[][] = [];
  for (let attempt = 0; attempt < MAX_INIT_ATTEMPTS; attempt++) {
    kinds = [];
    for (let r = 0; r < rows; r++) {
      const line: number[] = [];
      for (let c = 0; c < cols; c++) {
        let pick = ctx.rng.int(0, kindCount - 1);
        for (let tries = 0; tries < kindCount; tries++) {
          const leftMatch = c >= 2 && line[c - 1] === pick && line[c - 2] === pick;
          const upMatch = r >= 2 && kinds[r - 1][c] === pick && kinds[r - 2][c] === pick;
          if (!leftMatch && !upMatch) break;
          pick = (pick + 1) % kindCount;
        }
        line.push(pick);
      }
      kinds.push(line);
    }
    if (findMatches(kinds, cols, rows).count === 0 && hasValidMove(kinds, cols, rows)) {
      return kinds;
    }
  }
  // 드문 경우: (0,0)-(0,1) 과 (1,2) 를 같은 색으로 맞춰 유효한 수를 보장한다
  if (rows >= 2 && cols >= 3) {
    const k = kinds[0][0];
    kinds[0][1] = k;
    kinds[1][2] = k;
    if (kinds[0][2] === k) kinds[0][2] = (k + 1) % kindCount;
  }
  return kinds;
};

const matchBoard = system(
  {
    cols: num("보드 가로 칸 수"),
    rows: num("보드 세로 칸 수"),
    cellSize: num("한 칸 크기 px"),
    originX: num("보드 왼쪽 위 x"),
    originY: num("보드 왼쪽 위 y"),
    swapTicks: num("교환 애니메이션 틱"),
    clearTicks: num("매치 소멸 연출 틱"),
    fallSpeed: num("낙하 속도 px/틱"),
    baseScore: num("보석 하나당 기본 점수"),
    bonusScore: num("한 번에 3개를 넘겨 지운 보석 하나당 추가 점수"),
    comboStep: num("연쇄 한 단계마다 점수 배수에 더하는 값 (첫 매치는 1배)"),
    stageTargets: arr(num(), "스테이지별 목표 점수 (그 스테이지에서 얻은 점수)"),
    stageMoves: arr(num(), "스테이지별 교환 횟수"),
    stageKinds: arr(num(), "스테이지별 결정 종류 수 (gemPrefabs 앞에서부터)"),
    moveBonus: num("스테이지를 넘길 때 남은 횟수 하나당 점수"),
    stageNotice: str("스테이지를 넘겼을 때 띄우는 글"),
    shuffleNotice: str("둘 수 있는 수가 없어 다시 섞을 때 띄우는 글"),
    noticeTicks: num("알림 글을 띄워 두는 틱"),
    gemPrefabs: arr(ref("prefab"), "보석 프리팹 목록"),
    sparkPrefab: ref("prefab", "매치 이펙트 프리팹"),
    cellPrefab: ref("prefab", "보드 칸 배경 프리팹"),
    cursorTag: ref("component", "커서 컴포넌트"),
    gemTag: ref("component", "보석 컴포넌트"),
    ringTag: ref("component", "선택 링 컴포넌트"),
    selectAction: ref("action", "선택·교환 액션"),
    tapAction: ref("action", "포인터 클릭 액션"),
    moveEvent: emits("커서 이동 이벤트"),
    selectEvent: emits("보석 선택·해제 이벤트"),
    swapEvent: emits("보석 교환 시도 이벤트"),
    invalidEvent: emits("잘못된 교환 복귀 이벤트"),
    matchEvent: emits("보석 매치 이벤트"),
    comboEvent: emits("연쇄 매치 이벤트"),
    shuffleEvent: emits("교착 재섞기 이벤트"),
    stageEvent: emits("스테이지 넘김 이벤트"),
  },
  "매치-3 퍼즐 보드: 생성·커서/포인터 조작·교환·매치·연쇄 낙하·승패",
  (ctx, p) => {
    const v = vars(ctx.game);
    const stageCount = Math.min(p.stageTargets.length, p.stageMoves.length, p.stageKinds.length);
    const stageIndex = Math.max(0, Math.min(stageCount - 1, v[V.stage] - 1));
    const kindCount = Math.max(3, Math.min(p.gemPrefabs.length, p.stageKinds[stageIndex]));
    if (v[V.noticeTicks] > 0) {
      v[V.noticeTicks] -= 1;
      if (v[V.noticeTicks] === 0) v[V.notice] = "";
    }

    const spawnGem = (col: number, row: number, kind: number, startY: number): number => {
      const id = ctx.spawn(p.gemPrefabs[kind], {
        pos: { x: cellX(p.originX, p.cellSize, col), y: startY },
      });
      ctx.setField(id, F.gem.kind, kind);
      ctx.setField(id, F.gem.col, col);
      ctx.setField(id, F.gem.row, row);
      ctx.setField(id, F.gem.matched, false);
      return id;
    };

    // 커서 찾기
    let cursorId = 0;
    let cursorCol = 0;
    let cursorRow = 0;
    const cursorRows = ctx.rows(p.cursorTag);
    if (cursorRows.length > 0) {
      const cr = cursorRows[0];
      cursorId = cr.t.ids[cr.row];
      const cc = numCol(cr.t, F.cursor.col);
      const crow = numCol(cr.t, F.cursor.row);
      if (cc && crow) {
        cursorCol = cc[cr.row];
        cursorRow = crow[cr.row];
      }
    }

    // 현재 보드 읽기
    const grid: (GemCell | undefined)[][] = [];
    const kinds: number[][] = [];
    for (let r = 0; r < p.rows; r++) {
      grid.push(new Array<GemCell | undefined>(p.cols).fill(undefined));
      kinds.push(new Array<number>(p.cols).fill(-1));
    }
    let gemCount = 0;
    for (const t of ctx.tables(p.gemTag)) {
      const colA = numCol(t, F.gem.col);
      const rowA = numCol(t, F.gem.row);
      const kindA = numCol(t, F.gem.kind);
      if (!colA || !rowA || !kindA) continue;
      for (let i = 0; i < t.ids.length; i++) {
        const id = t.ids[i];
        if (!ctx.alive(id)) continue;
        const c = colA[i];
        const r = rowA[i];
        if (r >= 0 && r < p.rows && c >= 0 && c < p.cols) {
          grid[r][c] = { id, kind: kindA[i] };
          kinds[r][c] = kindA[i];
          gemCount += 1;
        }
      }
    }

    // 첫 틱: 보드 배경 + 보석 생성
    if (gemCount === 0 && ctx.game.sceneTick === 0) {
      v[V.stages] = stageCount;
      v[V.target] = p.stageTargets[stageIndex];
      v[V.moves] = p.stageMoves[stageIndex];
      for (let r = 0; r < p.rows; r++) {
        for (let c = 0; c < p.cols; c++) {
          ctx.spawn(p.cellPrefab, {
            pos: { x: cellX(p.originX, p.cellSize, c), y: cellY(p.originY, p.cellSize, r) },
          });
        }
      }
      const initKinds = generateKinds(ctx, p.cols, p.rows, kindCount);
      for (let r = 0; r < p.rows; r++) {
        for (let c = 0; c < p.cols; c++) {
          spawnGem(c, r, initKinds[r][c], cellY(p.originY, p.cellSize, r));
        }
      }
    }

    const setCursor = (col: number, row: number): void => {
      cursorCol = Math.max(0, Math.min(p.cols - 1, col));
      cursorRow = Math.max(0, Math.min(p.rows - 1, row));
      if (cursorId) {
        const l = ctx.locate(cursorId);
        if (l) {
          const cc = numCol(l.t, F.cursor.col);
          const cr = numCol(l.t, F.cursor.row);
          if (cc) cc[l.row] = cursorCol;
          if (cr) cr[l.row] = cursorRow;
          const co = core(l.t);
          co.x[l.row] = cellX(p.originX, p.cellSize, cursorCol);
          co.y[l.row] = cellY(p.originY, p.cellSize, cursorRow);
        }
      }
    };

    const syncRing = (): void => {
      const ringRows = ctx.rows(p.ringTag);
      if (ringRows.length === 0) return;
      const rr = ringRows[0];
      const co = core(rr.t);
      const alpha = numCol(rr.t, F.look.alpha);
      if (v[V.selCol] >= 0 && v[V.selRow] >= 0) {
        co.x[rr.row] = cellX(p.originX, p.cellSize, v[V.selCol]);
        co.y[rr.row] = cellY(p.originY, p.cellSize, v[V.selRow]);
        if (alpha) alpha[rr.row] = 1;
      } else if (alpha) {
        alpha[rr.row] = 0;
      }
    };

    // 커서 방향 이동은 idle 단계에서 입력 받기
    if (v[V.phase] === "idle") {
      let dc = 0;
      let dr = 0;
      if (ctx.pressed.has("left")) dc -= 1;
      if (ctx.pressed.has("right")) dc += 1;
      if (ctx.pressed.has("up")) dr -= 1;
      if (ctx.pressed.has("down")) dr += 1;
      if (dc !== 0 || dr !== 0) {
        const prevC = cursorCol;
        const prevR = cursorRow;
        setCursor(cursorCol + dc, cursorRow + dr);
        if (cursorCol !== prevC || cursorRow !== prevR) {
          ctx.emit(p.moveEvent, cursorId);
        }
      } else {
        setCursor(cursorCol, cursorRow);
      }

      const handleSelect = (col: number, row: number): void => {
        if (gemCount === 0) return;
        const sc = v[V.selCol];
        const sr = v[V.selRow];
        if (sc < 0 || sr < 0) {
          v[V.selCol] = col;
          v[V.selRow] = row;
          ctx.emit(p.selectEvent, cursorId);
          return;
        }
        if (sc === col && sr === row) {
          v[V.selCol] = -1;
          v[V.selRow] = -1;
          ctx.emit(p.selectEvent, cursorId);
          return;
        }
        if (Math.abs(sc - col) + Math.abs(sr - row) === 1) {
          const a = grid[sr]?.[sc];
          const b = grid[row]?.[col];
          v[V.selCol] = -1;
          v[V.selRow] = -1;
          if (a && b) {
            v[V.swapA] = a.id;
            v[V.swapB] = b.id;
            v[V.phase] = "swapping";
            v[V.phaseTicks] = 0;
            ctx.emit(p.swapEvent, a.id, b.id);
          }
          return;
        }
        v[V.selCol] = col;
        v[V.selRow] = row;
        ctx.emit(p.selectEvent, cursorId);
      };

      if (ctx.pressed.has(p.tapAction) && ctx.pointer) {
        const tc = Math.floor((ctx.pointer.x - p.originX) / p.cellSize);
        const tr = Math.floor((ctx.pointer.y - p.originY) / p.cellSize);
        if (tc >= 0 && tc < p.cols && tr >= 0 && tr < p.rows) {
          setCursor(tc, tr);
          handleSelect(tc, tr);
        }
      } else if (ctx.pressed.has(p.selectAction)) {
        handleSelect(cursorCol, cursorRow);
      }
    } else if (v[V.phase] === "swapping") {
      v[V.phaseTicks] += 1;
      const la = ctx.locate(v[V.swapA]);
      const lb = ctx.locate(v[V.swapB]);
      if (!la || !lb) {
        v[V.phase] = "idle";
        v[V.phaseTicks] = 0;
      } else {
        const ac = numCol(la.t, F.gem.col)?.[la.row] ?? 0;
        const ar = numCol(la.t, F.gem.row)?.[la.row] ?? 0;
        const bc = numCol(lb.t, F.gem.col)?.[lb.row] ?? 0;
        const br = numCol(lb.t, F.gem.row)?.[lb.row] ?? 0;
        const ax = cellX(p.originX, p.cellSize, ac);
        const ay = cellY(p.originY, p.cellSize, ar);
        const bx = cellX(p.originX, p.cellSize, bc);
        const by = cellY(p.originY, p.cellSize, br);
        const ratio = Math.min(1, v[V.phaseTicks] / p.swapTicks);
        const coA = core(la.t);
        const coB = core(lb.t);
        coA.x[la.row] = ax + (bx - ax) * ratio;
        coA.y[la.row] = ay + (by - ay) * ratio;
        coB.x[lb.row] = bx + (ax - bx) * ratio;
        coB.y[lb.row] = by + (ay - by) * ratio;

        if (v[V.phaseTicks] >= p.swapTicks) {
          const tmp = kinds[ar][ac];
          kinds[ar][ac] = kinds[br][bc];
          kinds[br][bc] = tmp;
          const res = findMatches(kinds, p.cols, p.rows);
          if (res.count > 0) {
            const colA = numCol(la.t, F.gem.col);
            const rowA = numCol(la.t, F.gem.row);
            const colB = numCol(lb.t, F.gem.col);
            const rowB = numCol(lb.t, F.gem.row);
            if (colA && rowA && colB && rowB) {
              colA[la.row] = bc;
              rowA[la.row] = br;
              colB[lb.row] = ac;
              rowB[lb.row] = ar;
            }
            coA.x[la.row] = bx;
            coA.y[la.row] = by;
            coB.x[lb.row] = ax;
            coB.y[lb.row] = ay;
            const swapCell = grid[ar][ac];
            grid[ar][ac] = grid[br][bc];
            grid[br][bc] = swapCell;

            v[V.moves] -= 1;
            v[V.combo] = 0;
            for (let r = 0; r < p.rows; r++) {
              for (let c = 0; c < p.cols; c++) {
                const cell = grid[r][c];
                if (res.matched[r][c] && cell) {
                  ctx.setField(cell.id, F.gem.matched, true);
                }
              }
            }
            v[V.swapA] = 0;
            v[V.swapB] = 0;
            v[V.phase] = "clearing";
            v[V.phaseTicks] = 0;
          } else {
            ctx.emit(p.invalidEvent, v[V.swapA], v[V.swapB]);
            v[V.phase] = "reverting";
            v[V.phaseTicks] = 0;
          }
        }
      }
    } else if (v[V.phase] === "reverting") {
      v[V.phaseTicks] += 1;
      const la = ctx.locate(v[V.swapA]);
      const lb = ctx.locate(v[V.swapB]);
      if (!la || !lb) {
        v[V.phase] = "idle";
        v[V.phaseTicks] = 0;
      } else {
        const ac = numCol(la.t, F.gem.col)?.[la.row] ?? 0;
        const ar = numCol(la.t, F.gem.row)?.[la.row] ?? 0;
        const bc = numCol(lb.t, F.gem.col)?.[lb.row] ?? 0;
        const br = numCol(lb.t, F.gem.row)?.[lb.row] ?? 0;
        const ax = cellX(p.originX, p.cellSize, ac);
        const ay = cellY(p.originY, p.cellSize, ar);
        const bx = cellX(p.originX, p.cellSize, bc);
        const by = cellY(p.originY, p.cellSize, br);
        const ratio = Math.max(0, 1 - v[V.phaseTicks] / p.swapTicks);
        const coA = core(la.t);
        const coB = core(lb.t);
        coA.x[la.row] = ax + (bx - ax) * ratio;
        coA.y[la.row] = ay + (by - ay) * ratio;
        coB.x[lb.row] = bx + (ax - bx) * ratio;
        coB.y[lb.row] = by + (ay - by) * ratio;
        if (v[V.phaseTicks] >= p.swapTicks) {
          coA.x[la.row] = ax;
          coA.y[la.row] = ay;
          coB.x[lb.row] = bx;
          coB.y[lb.row] = by;
          v[V.swapA] = 0;
          v[V.swapB] = 0;
          v[V.phase] = "idle";
          v[V.phaseTicks] = 0;
        }
      }
    } else if (v[V.phase] === "clearing") {
      v[V.phaseTicks] += 1;
      const fade = Math.max(0.1, 1 - v[V.phaseTicks] / p.clearTicks);
      const toRemove: number[] = [];
      const removedAt: boolean[][] = [];
      for (let r = 0; r < p.rows; r++) removedAt.push(new Array<boolean>(p.cols).fill(false));

      for (const t of ctx.tables(p.gemTag)) {
        const mCol = fieldCol(t, F.gem.matched);
        const colA = numCol(t, F.gem.col);
        const rowA = numCol(t, F.gem.row);
        const scaleA = numCol(t, F.look.scale);
        const alphaA = numCol(t, F.look.alpha);
        if (!mCol || !colA || !rowA) continue;
        for (let i = 0; i < t.ids.length; i++) {
          if (mCol[i] === true) {
            if (scaleA) scaleA[i] = fade;
            if (alphaA) alphaA[i] = fade;
            toRemove.push(t.ids[i]);
            removedAt[rowA[i]][colA[i]] = true;
          }
        }
      }

      if (v[V.phaseTicks] >= p.clearTicks) {
        v[V.combo] += 1;
        if (v[V.combo] > v[V.maxCombo]) v[V.maxCombo] = v[V.combo];
        const cleared = toRemove.length;
        for (let i = 0; i < cleared; i++) {
          const id = toRemove[i];
          ctx.spawn(p.sparkPrefab, { at: id });
          if (i === 0 && v[V.combo] >= 2) {
            ctx.emit(p.comboEvent, id);
          } else {
            ctx.emit(p.matchEvent, id);
          }
          ctx.destroy(id);
        }
        if (cleared > 0) {
          const chain = 1 + (v[V.combo] - 1) * p.comboStep;
          const gained = Math.round((cleared * p.baseScore + Math.max(0, cleared - 3) * p.bonusScore) * chain);
          v[V.score] += gained;
          v[V.stageScore] += gained;
          if (v[V.score] > v[V.best]) v[V.best] = v[V.score];
        }

        // 중력: 각 열마다 남은 보석을 아래로 내리고 위에서 새 보석 생성
        for (let c = 0; c < p.cols; c++) {
          let writeRow = p.rows - 1;
          for (let r = p.rows - 1; r >= 0; r--) {
            if (removedAt[r][c]) continue;
            const cell = grid[r][c];
            if (!cell) continue;
            if (writeRow !== r) {
              const l = ctx.locate(cell.id);
              if (l) {
                const rowA = numCol(l.t, F.gem.row);
                if (rowA) rowA[l.row] = writeRow;
              }
            }
            writeRow -= 1;
          }
          const missing = writeRow + 1;
          for (let r = 0; r < missing; r++) {
            const kind = ctx.rng.int(0, kindCount - 1);
            const startY = p.originY - (missing - r) * p.cellSize + p.cellSize / 2;
            spawnGem(c, r, kind, startY);
          }
        }
        v[V.phase] = "falling";
        v[V.phaseTicks] = 0;
      }
    } else if (v[V.phase] === "falling") {
      let moving = false;
      for (const t of ctx.tables(p.gemTag)) {
        const co = core(t);
        const colA = numCol(t, F.gem.col);
        const rowA = numCol(t, F.gem.row);
        if (!colA || !rowA) continue;
        for (let i = 0; i < t.ids.length; i++) {
          const tx = cellX(p.originX, p.cellSize, colA[i]);
          const ty = cellY(p.originY, p.cellSize, rowA[i]);
          co.x[i] = tx;
          if (co.y[i] < ty) {
            co.y[i] = Math.min(ty, co.y[i] + p.fallSpeed);
            if (co.y[i] < ty) moving = true;
          }
        }
      }
      if (!moving) {
        const res = findMatches(kinds, p.cols, p.rows);
        if (res.count > 0) {
          for (let r = 0; r < p.rows; r++) {
            for (let c = 0; c < p.cols; c++) {
              const cell = grid[r][c];
              if (res.matched[r][c] && cell) {
                ctx.setField(cell.id, F.gem.matched, true);
              }
            }
          }
          v[V.phase] = "clearing";
          v[V.phaseTicks] = 0;
        } else {
          v[V.combo] = 0;
          const cleared = v[V.stageScore] >= v[V.target];
          const stuck = !hasValidMove(kinds, p.cols, p.rows);
          if (cleared && v[V.stage] >= stageCount) {
            ctx.game.status = "won";
          } else if (!cleared && v[V.moves] <= 0) {
            ctx.game.status = "lost";
          } else {
            v[V.phase] = "idle";
            v[V.phaseTicks] = 0;
            if (cleared) {
              v[V.score] += v[V.moves] * p.moveBonus;
              if (v[V.score] > v[V.best]) v[V.best] = v[V.score];
              v[V.stage] += 1;
              v[V.stageScore] = 0;
              v[V.target] = p.stageTargets[v[V.stage] - 1];
              v[V.moves] = p.stageMoves[v[V.stage] - 1];
            }
            if (cleared || stuck) {
              // 새 판: 지금 결정을 모두 지우고 위에서 새 결정을 떨어뜨린다
              const nextCount = Math.max(3, Math.min(p.gemPrefabs.length, p.stageKinds[v[V.stage] - 1]));
              const nextKinds = generateKinds(ctx, p.cols, p.rows, nextCount);
              for (let r = 0; r < p.rows; r++) {
                for (let c = 0; c < p.cols; c++) {
                  const cell = grid[r][c];
                  if (cell) ctx.destroy(cell.id);
                  spawnGem(c, r, nextKinds[r][c], cellY(p.originY, p.cellSize, r) - p.rows * p.cellSize);
                }
              }
              v[V.selCol] = -1;
              v[V.selRow] = -1;
              v[V.notice] = cleared ? p.stageNotice : p.shuffleNotice;
              v[V.noticeTicks] = p.noticeTicks;
              v[V.phase] = "falling";
              ctx.emit(cleared ? p.stageEvent : p.shuffleEvent, cursorId);
            }
          }
        }
      }
    }

    syncRing();
  },
);

export const systems: SystemRegistry = { matchBoard };
