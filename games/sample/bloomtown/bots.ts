// 플레이테스트 봇 (약한 봇 → 숙련 봇 순). 타이틀에서는 start 로 시작한다.
import { entitiesWith } from "../../../engine/sim/ecs.ts";
import type { Policy } from "../../../engine/sim/headless.ts";
import { isoProject } from "../../../engine/sim/math.ts";
import type { GameDef, State } from "../../../engine/sim/types.ts";

/** 시작만 누르고 아무것도 안 함 (도시가 자라지 않는다) */
export const idle: Policy = (s) => (s.scene === "title" ? ["start"] : []);

/** 도구 kind(구역은 kind+zone) → 고르는 액션 */
const TOOL_ACTIONS: Record<string, string> = { road: "road", R: "homes", C: "shops", I: "factories", park: "park", power: "power", school: "school", police: "police", hall: "hall", bulldoze: "bulldoze" };

interface ToolsWith {
  tools: { kind: string; zone?: string; cost: number }[];
  keys: string[];
  bar: { y: number };
  bridgeCost: number;
}

/** 줄(가로·세로)로 펼친 칸들 */
const line = (tool: string, c0: number, r0: number, c1: number, r1: number): [string, number, number][] => {
  const out: [string, number, number][] = [];
  for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c++) out.push([tool, c, r]);
  return out;
};

/** 봇이 차례로 짓는 것: [도구, col, row]. 큰길(10행) 끝에서 세로 길(9열)을 내고, 양옆에 주거, 큰길 옆에 상업·공업, 발전소, 공원, 학교·경찰서·시청 순서 */
const PLAN: [string, number, number][] = [
  ...line("road", 7, 10, 11, 10),
  ["power", 5, 11],
  ...line("road", 9, 4, 9, 9),
  ...line("R", 8, 5, 8, 9),
  ...line("R", 10, 5, 10, 6),
  ...line("R", 10, 8, 10, 9),
  ...line("I", 1, 11, 4, 11),
  ...line("C", 8, 11, 8, 11),
  ...line("road", 9, 11, 9, 16),
  ...line("C", 10, 11, 10, 13),
  ["park", 8, 4],
  ["park", 10, 4],
  ...line("I", 1, 9, 4, 9),
  ...line("road", 10, 7, 15, 7),
  ...line("R", 11, 6, 15, 6),
  ...line("R", 11, 8, 15, 8),
  ["park", 12, 5],
  ...line("C", 8, 12, 8, 14),
  ...line("road", 10, 14, 17, 14),
  ...line("R", 10, 15, 17, 15),
  ...line("C", 11, 13, 15, 13),
  ["power", 16, 13],
  ["school", 11, 9],
  ...line("road", 0, 11, 0, 13),
  ...line("road", 1, 13, 3, 13),
  ...line("I", 1, 12, 3, 12),
  ...line("I", 1, 14, 2, 14),
  ["park", 13, 9],
  ...line("road", 10, 16, 13, 16),
  ...line("road", 5, 12, 5, 16),
  ...line("I", 4, 12, 4, 16),
  ...line("road", 6, 16, 8, 16),
  ["police", 10, 12],
  ...line("C", 6, 12, 6, 15),
  ...line("R", 8, 15, 8, 15),
  ["park", 14, 9],
  ["park", 16, 15],
  ...line("road", 9, 3, 9, 0),
  ["power", 8, 0],
  ...line("road", 1, 3, 8, 3),
  ...line("R", 8, 1, 8, 2),
  ...line("R", 10, 1, 10, 3),
  ["park", 11, 2],
  ...line("R", 1, 2, 7, 2),
  ...line("R", 1, 4, 7, 4),
  ["park", 3, 5],
  ["park", 6, 5],
  ["park", 4, 1],
  ...line("road", 18, 14, 21, 14),
  ["R", 19, 13],
  ["road", 20, 13],
  ["R", 21, 13],
  ...line("C", 19, 15, 21, 15),
  ...line("road", 20, 12, 20, 6),
  ...line("R", 19, 6, 19, 12),
  ...line("R", 21, 6, 21, 12),
  ["park", 20, 5],
  ["power", 18, 9],
  ["school", 19, 16],
  ["police", 7, 17],
  ["road", 9, 17],
  ...line("C", 10, 17, 13, 17),
  ...line("road", 9, 18, 9, 20),
  ...line("road", 0, 19, 8, 19),
  ["power", 0, 20],
  ...line("I", 1, 18, 8, 18),
  ...line("I", 1, 20, 8, 20),
  ...line("road", 10, 19, 17, 19),
  ...line("C", 10, 18, 17, 18),
  ...line("C", 10, 20, 15, 20),
  ["police", 16, 20],
  ["park", 17, 20],
  ["hall", 8, 17],
];

function toolsWith(def: GameDef): ToolsWith | undefined {
  return def.systems.find((x) => x.use === "useTools")?.with as unknown as ToolsWith | undefined;
}

/** 지금 칸 지도: "c,r" → 바닥 종류 (구역은 zone 이름) */
function read(s: State) {
  const kind = new Map<string, string>();
  for (const e of entitiesWith(s, "cell")) {
    const c = e.components.cell;
    kind.set(`${c.col},${c.row}`, c.kind === "zone" ? String(c.zone) : String(c.kind));
  }
  return kind;
}

/** 칸을 누르는 입력: 화면 안이면 use + 포인터, 아니면 그쪽으로 카메라를 옮긴다 */
function clickCell(s: State, def: GameDef, c: number, r: number, barY: number): string[] {
  const iso = def.camera?.iso, size = iso?.cell ?? 32;
  if (!iso) return [];
  const p = isoProject(iso, c * size + size / 2, r * size + size / 2), cam = s.camera;
  const x = Math.round((p.x - cam.x) * cam.zoom), y = Math.round((p.y - cam.y) * cam.zoom);
  const view = def.view ?? def.world;
  const pan: string[] = [];
  if (x < 60) pan.push("left");
  if (x > view.width - 60) pan.push("right");
  if (y < 24) pan.push("up"); // 맨 위 줄 칸은 HUD 글 밑에서도 누를 수 있다
  if (y > barY - 30) pan.push("down");
  return pan.length ? pan : ["use", `@${x},${y}`];
}

/** 계획대로 길·구역·발전소·공원을 놓는다. 미션이 아직 잠근 도구의 칸은 건너뛰고 (열리면 돌아온다), 돈이 모자라면 기다리고, 빚이거나 흑자 미션이면 세금을 올린다 */
export const builder: Policy = (s, def) => {
  if (s.scene !== "play") return ["start"];
  if (s.tick % 2) return []; // 누른 것을 한 틱 뗀다 (다음 누름이 새로 눌림이 되게)
  const w = toolsWith(def);
  if (!w) return [];
  const num = (k: string) => (typeof s.vars[k] === "number" ? (s.vars[k] as number) : 0);
  if (num("money") < 0 && num("tax") < 12) return ["taxup"];
  const quest = def.systems.find((x) => x.use === "runMissions")?.with as unknown as { missions: { stat: string }[] } | undefined;
  if (quest?.missions[num("mission")]?.stat === "income" && num("monthTicks") < 2 && num("tax") < 13) return ["taxup"]; // 흑자 미션: 달마다 세금을 올린다
  if (num("money") > 3000 && num("tax") > 8 && num("monthTicks") < 2) return ["taxdown"]; // 돈이 넉넉하면 세금을 내려 수요를 살린다
  const kinds = read(s);
  for (const [tool, c, r] of PLAN) {
    const have = kinds.get(`${c},${r}`);
    if (have === tool || (tool === "road" && have === "bridge")) continue;
    if (tool !== "road" && tool !== "R" && tool !== "C" && tool !== "I" ? have !== "grass" : have !== "grass" && !(tool === "road" && have === "water")) continue; // 이미 다른 것이 선 칸은 건너뛴다
    const i = w.tools.findIndex((t) => (t.zone ?? t.kind) === tool);
    const t = w.tools[i];
    if (String(s.vars.locked).includes(` ${w.keys[i]} `)) continue; // 미션을 마치면 열린다
    const cost = tool === "road" && have === "water" ? w.bridgeCost : t.cost;
    if (num("money") < cost + (tool === "hall" ? 0 : 100)) return [];
    return num("tool") !== i + 1 ? [TOOL_ACTIONS[tool]] : clickCell(s, def, c, r, w.bar.y);
  }
  return [];
};

export const bots = { idle, builder };
