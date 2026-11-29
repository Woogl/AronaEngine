// 플레이테스트 봇 (하한 → 상한 순). 타이틀에서는 start 로 시작한다.
import { entitiesWith } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import { isoProject } from "../../engine/sim/math.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";

/** 시작만 누르고 아무것도 안 함 (식량이 떨어져 사람이 모두 떠난다) */
export const idle: Policy = (s) => (s.scene === "title" ? ["start"] : []);

/** 도구 이름 (game.json useTools.tools 순서) → 고르는 액션 */
const TOOL_ACTIONS: Record<string, string> = { road: "road", house: "house", field: "field", mill: "mill", smithy: "smithy", wall: "wall", harvest: "harvest", demolish: "demolish", keep: "upgrade" };

interface ToolsWith {
  tools: { kind: string; wood: number; stone: number }[];
  keepLevels: { stone: number; gold: number; pop: number; walls: number }[];
  bridge: { wood: number; stone: number };
  bar: { y: number };
}

/** 봇이 차례로 짓는 것: [도구, 칸 col, row]. 성(7,8) 아래로 길을 내고 동쪽에 집, 서쪽에 밭을 붙이고, 9열에 성벽(길 위는 성문)을 쌓는다 */
const PLAN: [string, number, number][] = [
  ["road", 7, 9], ["road", 7, 10], ["house", 8, 10], ["field", 5, 9], ["field", 5, 10], ["road", 7, 11], ["house", 8, 11], ["field", 6, 11],
  ["house", 6, 8], ["road", 7, 7], ["house", 8, 7], ["field", 5, 11], ["road", 7, 12], ["house", 8, 12], ["field", 6, 12], ["field", 5, 12],
  ["road", 7, 13], ["mill", 6, 13], ["smithy", 8, 13], ["wall", 9, 8], ["wall", 9, 7], ["wall", 9, 9], ["wall", 9, 6], ["wall", 9, 10], ["wall", 9, 5], ["road", 7, 6], ["house", 6, 7], ["house", 8, 6], ["house", 6, 6], ["field", 4, 9],
  ["field", 4, 10], ["field", 4, 11], ["road", 7, 5], ["house", 8, 5], ["house", 6, 5], ["road", 7, 14], ["house", 8, 14], ["field", 6, 14],
  ["mill", 4, 12], ["field", 4, 13], ["house", 6, 4], ["road", 7, 4], ["house", 8, 4], ["field", 5, 13],
  ["road", 7, 3], ["house", 6, 3], ["house", 8, 3], ["road", 7, 15], ["house", 8, 15], ["field", 6, 15], ["field", 5, 14], ["field", 3, 10],
  ["field", 3, 11], ["mill", 3, 9], ["wall", 9, 11], ["wall", 9, 4], ["wall", 9, 12], ["wall", 9, 13], ["wall", 9, 14], ["wall", 9, 15], ["road", 6, 2], ["road", 7, 2], ["house", 8, 2], ["house", 5, 2], ["house", 7, 1], ["house", 6, 1],
];

function toolsWith(def: GameDef): ToolsWith | undefined {
  const w = def.systems.find((x) => x.use === "useTools")?.with;
  return w as unknown as ToolsWith | undefined;
}

/** 지금 칸 지도: "c,r" → 바닥 종류·물건 종류 */
function read(s: State) {
  const ground = new Map<string, string>(), thing = new Map<string, string>(), marked = new Set<string>();
  for (const e of entitiesWith(s, "cell")) ground.set(`${e.components.cell.col},${e.components.cell.row}`, String(e.components.cell.kind));
  for (const e of entitiesWith(s, "thing")) {
    const key = `${e.components.thing.col},${e.components.thing.row}`;
    thing.set(key, String(e.components.thing.kind));
    if (e.components.thing.marked === true) marked.add(key);
  }
  return { ground, thing, marked };
}

/** 성에서 가장 가까운, 거둘 표시가 아직 없는 kind 물건 칸 */
function nearest(things: Map<string, string>, marked: Set<string>, kind: string): [number, number] | undefined {
  let best: [number, number] | undefined, bd = Infinity;
  for (const [k, v] of things) {
    if (v !== kind || marked.has(k)) continue;
    const [c, r] = k.split(",").map(Number);
    const d = Math.abs(c - 7) + Math.abs(r - 8);
    if (d < bd) (bd = d), (best = [c, r]);
  }
  return best;
}

/** 칸을 누르는 입력: 화면 안이면 use + 포인터, 아니면 그쪽으로 카메라를 옮긴다 */
function clickCell(s: State, def: GameDef, c: number, r: number, barY: number): string[] {
  const iso = def.camera?.iso, size = iso?.cell ?? 32;
  if (!iso) return [];
  const at = isoProject(iso, c * size + size / 2, r * size + size / 2), cam = s.camera;
  const x = Math.round((at.x - cam.x) * cam.zoom), y = Math.round((at.y - cam.y) * cam.zoom);
  const view = def.view ?? def.world;
  const pan: string[] = [];
  if (x < 60) pan.push("left");
  if (x > view.width - 60) pan.push("right");
  if (y < 40) pan.push("up");
  if (y > barY - 20) pan.push("down"); // 맨 아래 줄 칸도 막대 바로 위에 보인다
  return pan.length ? pan : ["use", `@${x},${y}`];
}

/** 계획대로 길·집·밭·풍차·대장간·성벽을 짓고, 모자란 목재·돌은 가까운 나무·바위에 거둘 표시를 붙여 모으고, 되는 대로 성을 올린다 */
export const builder: Policy = (s, def) => {
  if (s.scene !== "play") return ["start"];
  if (s.tick % 2) return []; // 누른 것을 한 틱 뗀다 (다음 누름이 새로 눌림이 되게)
  const w = toolsWith(def);
  if (!w) return [];
  const v = s.vars, num = (k: string) => (typeof v[k] === "number" ? (v[k] as number) : 0);
  const { ground, thing, marked } = read(s);
  const want = (kind: string, c: number, r: number) => {
    const i = w.tools.findIndex((t) => t.kind === kind);
    return num("tool") !== i + 1 ? [TOOL_ACTIONS[kind]] : clickCell(s, def, c, r, w.bar.y);
  };
  // 표시된 것이 남아 있으면 기다리고, 없으면 가까운 것에 거둘 표시를 붙인다 (일 없는 사람이 거둔다)
  const harvest = (kind: string) => {
    if ([...marked].some((k) => thing.get(k) === kind)) return [];
    const at = nearest(thing, marked, kind);
    return at ? want("harvest", at[0], at[1]) : [];
  };
  const next = w.keepLevels[num("keepLevel")];
  if (next && num("pop") >= next.pop && num("stone") >= next.stone && num("gold") >= next.gold && num("walls") >= next.walls) return want("keep", 7, 8);
  // 거둘 표시는 짓기와 함께 돌린다: 목재가 적으면 나무, 다음 성 단계의 돌이 모자라면 바위
  const hasMark = (kind: string) => [...marked].some((k) => thing.get(k) === kind);
  if (num("wood") < 40 && !hasMark("tree") && !hasMark("cactus")) {
    const kind = nearest(thing, marked, "tree") ? "tree" : "cactus"; // 숲이 다 베이면 사막 선인장
    if (nearest(thing, marked, kind)) return harvest(kind);
  }
  if (next && num("stone") < next.stone + 20 && !hasMark("rock") && nearest(thing, marked, "rock")) return harvest("rock");
  for (const [kind, c, r] of PLAN) {
    const key = `${c},${r}`, g = ground.get(key), t = thing.get(key);
    const done = kind === "road" || kind === "field" ? g === kind : t === kind;
    if (done) continue;
    if (t === "tree" || t === "rock") {
      if (!marked.has(key)) return want("harvest", c, r); // 자리에 자란 나무·바위는 거둘 표시를 붙이고 다음 것으로
      continue;
    }
    const tool = w.tools.find((x) => x.kind === kind);
    if (!tool) continue;
    if (num("wood") < tool.wood || num("stone") < tool.stone) return [];
    return want(kind, c, r);
  }
  return [];
};

export const bots = { idle, builder };
