// 플레이테스트 봇 (하한 → 상한 순). 타이틀에서는 pick(Enter) 으로 "공원 열기" 를 누른다.
import { entitiesWith } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import type { State } from "../../engine/sim/types.ts";

/** 시작만 누르고 아무것도 안 함 (놀이기구가 없어 손님이 실망한다) */
export const idle: Policy = (s) => (s.scene === "title" && s.tick % 2 ? ["pick"] : []);

/** 할 일: 코스터(땅 번호·커서 칸·트랙) 또는 가게(메뉴 키·목록에서 몇 번째·칸) 또는 청소부 */
type Task = { coaster: number; kind: string; index: number; at: [number, number]; track: string; money: number } | { menu: string; index: number; shop: string; at: [number, number]; money: number } | { staff: number; money: number };
const PLAN: Task[] = [
  { coaster: 0, kind: "steel", index: 0, at: [15, 18], track: "ULHLVWOL", money: 1400 },
  { menu: "two", index: 0, shop: "burger", at: [19, 36], money: 150 },
  { menu: "three", index: 0, shop: "drinks", at: [19, 35], money: 130 },
  { menu: "three", index: 1, shop: "toilets", at: [21, 36], money: 120 },
  { staff: 1, money: 150 },
  { coaster: 2, kind: "wood", index: 2, at: [15, 25], track: "SQUUQVRVR", money: 1700 },
  { staff: 2, money: 150 },
  { menu: "four", index: 1, shop: "bin", at: [19, 21], money: 25 },
  { menu: "two", index: 1, shop: "hotdog", at: [21, 21], money: 160 },
  { coaster: 1, kind: "steel", index: 0, at: [24, 10], track: "ULHLVWOL", money: 1500 },
  { menu: "three", index: 1, shop: "toilets", at: [21, 2], money: 120 },
  { menu: "four", index: 0, shop: "bench", at: [19, 2], money: 30 },
  { coaster: 3, kind: "wood", index: 2, at: [24, 25], track: "SQUUQVRVR", money: 1500 },
  { menu: "two", index: 2, shop: "fruit", at: [19, 4], money: 120 },
  { menu: "four", index: 1, shop: "bin", at: [21, 4], money: 25 },
];
/** 트랙 글자 → 누르는 액션 (숫자 1~0·z·x 순서) */
const KEY: Record<string, string> = { S: "one", L: "two", R: "three", U: "four", D: "five", H: "six", V: "seven", B: "eight", O: "nine", Q: "ten", W: "eleven", P: "twelve" };

const rides = (s: State) => entitiesWith(s, "ride").map((e) => e.components.ride as { lot: number; track: string; state: string });
const stalls = (s: State) => entitiesWith(s, "stall").map((e) => ({ shop: String(e.components.stall.shop), x: Math.floor(e.pos.x / 40), y: Math.floor(e.pos.y / 40) }));
function done(s: State, t: Task): boolean {
  if ("coaster" in t) return rides(s).some((r) => r.lot === t.coaster && r.state !== "build");
  if ("staff" in t) return Number(s.vars.staff) >= t.staff;
  return stalls(s).some((x) => x.shop === t.shop && x.x === t.at[0] && x.y === t.at[1]);
}
/** 커서를 칸으로 한 칸씩 옮긴다 (카메라는 북쪽이 위). 다 왔으면 빈 목록 */
function steer(s: State, at: [number, number]): string[] {
  const cx = Number(s.vars.cx), cy = Number(s.vars.cy);
  if (cx < at[0]) return ["right"];
  if (cx > at[0]) return ["left"];
  if (cy < at[1]) return ["down"];
  if (cy > at[1]) return ["up"];
  return [];
}

/** 계획대로 코스터 넷·가게·청소부를 차례로 짓는 봇 (돈이 모이면 다음 것) */
export const builder: Policy = (s) => {
  if (s.scene === "title") return s.tick % 2 ? ["pick"] : [];
  if (s.scene !== "play" || s.tick % 2) return []; // 누르고 한 틱 떼서 매번 새로 누른다
  const v = s.vars, mode = String(v.mode), tool = String(v.tool);
  const task = PLAN.find((t) => !done(s, t));
  if (mode === "build") {
    const r = rides(s).find((x) => x.state === "build");
    const want = task && "coaster" in task ? task.track : "";
    if (!r || !want.startsWith(r.track)) return ["back"];
    return r.track === want ? ["done"] : [KEY[want[r.track.length]]];
  }
  if (mode === "info") return ["back"];
  if (!task) return tool ? ["back"] : [];
  if (mode === "menu") {
    if (!("index" in task)) return ["back"];
    // 목록은 두 줄 칸: index 번째 칸으로 포커스를 옮긴다
    const focused = entitiesWith(s, "pick").filter((e) => e.components.menu).findIndex((e) => (e.components.button as { focused?: boolean } | undefined)?.focused);
    if (focused < task.index) return [task.index - focused === 1 ? "right" : "down"];
    return ["pick"];
  }
  if (tool) {
    const want = "coaster" in task ? `coaster:${task.kind}` : "shop" in task ? `shop:${task.shop}` : "";
    if (tool !== want || !("at" in task)) return ["back"];
    const m = steer(s, task.at);
    return m.length ? m : ["use"];
  }
  if (Number(v.money) < task.money) return [];
  if ("staff" in task) return ["six"];
  return ["coaster" in task ? "one" : task.menu];
};

export const bots = { idle, builder };
