// 플레이테스트 봇 (하한 → 상한 순). 타이틀·결과 화면(플레이어가 없는 씬)에서는 start 로 넘어간다.
import { has } from "../../engine/sim/components.ts";
import { viewRow } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import type { Entity, GameDef, State } from "../../engine/sim/types.ts";
import { C, V, vars } from "./components.gen.ts";
import { course, pilotInput, span, type Craft } from "./systems.ts";

const withComp = (s: State, comp: string): Entity[] => s.ecs.tables.filter((t) => t.components.includes(comp)).flatMap((t) => t.ids.map((_, r) => viewRow(t, r)));
const player = (s: State) => withComp(s, C.player)[0];
const num = (e: Entity, component: string, field: string) => Number(e.components[component]?.[field] ?? 0);

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (player(s) ? [] : ["start"]);

/** 라이벌과 같은 솜씨 (play 씬 pilot 의 값) */
function craft(def: GameDef): Craft {
  const use = def.scenes?.play?.systems?.find((x) => x.use === "pilot");
  return { laneRadius: 1200, look: 200, lookSpeed: 0.15, turn: 2.2, grip: 1800, decel: 1300, margin: 40, ...(use?.with as Partial<Craft>) };
}

/** 안내점을 따라 달리는 사람: 라이벌과 같은 길잡이로 핸들·가속·브레이크를 키로 누르고, 곧은 길에서 니트로 */
export const racer: Policy = (s, def) => {
  const me = player(s);
  if (!me) return ["start"];
  const wps = course(withComp(s, C.wp).sort((a, b) => a.id - b.id).map((e) => e.pos));
  const q = { x: num(me, "tilt", "x"), y: num(me, "tilt", "y"), z: num(me, "tilt", "z"), w: has(me, "tilt") ? num(me, "tilt", "w") : 1 };
  const fx = 1 - 2 * (q.y * q.y + q.z * q.z), fy = 2 * (q.x * q.y + q.w * q.z), len = span(fx, fy) || 1;
  const speed = num(me, "car", "speed");
  const out = pilotInput(wps, num(me, "racer", "passed") % wps.length, me.pos, { x: fx / len, y: fy / len }, speed, 0, craft(def));
  const keys: string[] = [];
  if (out.steer > 0.15) keys.push("right");
  if (out.steer < -0.15) keys.push("left");
  if (out.brake > 0.3) keys.push("down");
  else if (out.gas) keys.push("up");
  if (out.gas && out.allowed > speed + 500 && vars(s)[V.nitro] > 30) keys.push("nitro");
  return keys;
};

export const bots = { idle, racer };
