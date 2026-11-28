// 플레이테스트 봇. 메뉴와 대화는 act 를 눌렀다 떼며 넘기고, 방에서는 타일과 막는 엔티티를 피해 한 칸씩 길을 찾는다.
import { has } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import { tileAt } from "../../engine/sim/tilemap.ts";
import type { Entity, GameDef, State } from "../../engine/sim/types.ts";
import { C, V, vars } from "./components.gen.ts";

const STEPS: [string, number, number][] = [
  ["left", -1, 0],
  ["right", 1, 0],
  ["up", 0, -1],
  ["down", 0, 1],
];
/** 누르고 있으면 한 번만 먹으므로 한 틱 걸러 누른다 */
const tapAct = (s: State) => (s.tick % 2 === 0 ? ["act"] : []);

/** from 칸에서 to 칸으로 가는 첫 걸음의 액션 (길이 없거나 이미 그 칸이면 undefined). 너비 우선 탐색 */
function firstStep(def: GameDef, blocked: Set<string>, from: [number, number], to: [number, number]): string | undefined {
  const key = (x: number, y: number) => `${x},${y}`;
  const first = new Map<string, string | undefined>([[key(...from), undefined]]);
  const queue = [from];
  for (const [x, y] of queue) {
    if (x === to[0] && y === to[1]) return first.get(key(x, y));
    for (const [action, dx, dy] of STEPS) {
      const k = key(x + dx, y + dy);
      if (first.has(k) || blocked.has(k) || tileAt(def, x + dx, y + dy).solid) continue;
      first.set(k, first.get(key(x, y)) ?? action);
      queue.push([x + dx, y + dy]);
    }
  }
  return undefined;
}

/** 시작만 누르고 서 있는다 */
export const idle: Policy = (s) => (s.scene === "title" ? tapAct(s) : []);

/** 장로에게 부탁을 받고(첫 선택지), 상자를 옆으로 밀어 열쇠를 줍고, 문을 열어 등불을 주워 돌려준다 */
export const quester: Policy = (s, def) => {
  if (s.scene !== "play") return tapAct(s);
  const all = entities(s), cell = def.tilemap?.tileSize ?? 1;
  const at = (e: Entity): [number, number] => [Math.floor(e.pos.x / cell), Math.floor(e.pos.y / cell)];
  const me = all.find((e) => has(e, C.player)), elder = all.find((e) => e.prefab === "elder"), lantern = all.find((e) => has(e, C.lantern));
  const key = all.find((e) => has(e, C.key)), gate = all.find((e) => has(e, C.gate));
  if (!me || !elder) return [];
  const step = me.components.step;
  if (step.ready === true && (me.pos.x !== step.tx || me.pos.y !== step.ty)) return []; // 걷는 중
  const blocked = new Set(all.filter((e) => has(e, C.solid)).map((e) => at(e).join(",")));
  const [ex, ey] = at(elder);
  const seeking = vars(s)[V.quest] === "accepted" && vars(s)[V.lantern] === 0 && lantern;
  if (at(me)[0] === ex && at(me)[1] === ey + 1 && !seeking) return step.dx === 0 && step.dy === -1 ? tapAct(s) : ["up"]; // 장로 아래 칸: 위를 보고 말을 건다
  const here = at(me);
  const is = (x: number, y: number) => here[0] === x && here[1] === y;
  let goal: [number, number] = seeking ? at(lantern) : [ex, ey + 1];
  if (seeking && gate) {
    const [gx, gy] = at(gate);
    if (vars(s)[V.key] > 0) {
      if (is(gx, gy + 1)) return ["up"]; // 문 아래 칸: 위로 부딪혀 연다
      goal = [gx, gy + 1];
    } else if (key) {
      const [kx, ky] = at(key);
      if (blocked.has(`${kx},${ky + 1}`)) {
        // 열쇠 아래를 막은 상자를 비어 있는 옆으로 민다 (오른쪽이 비었으면 왼쪽에 서서 오른쪽으로)
        const [side, push]: [number, string] = blocked.has(`${kx + 1},${ky + 1}`) || tileAt(def, kx + 1, ky + 1).solid ? [1, "left"] : [-1, "right"];
        if (is(kx + side, ky + 1)) return [push];
        goal = [kx + side, ky + 1];
      } else goal = [kx, ky];
    }
  }
  const walk = firstStep(def, blocked, here, goal);
  return walk ? [walk] : []; // 길이 없으면 서 있는다
};

/** 메뉴에서 button 의 field 값이 value 인 버튼으로 포커스를 옮겨(위·아래) 고른다 */
function choose(s: State, field: "goto" | "push" | "pop" | "emit", value: string | boolean): string[] {
  if (s.tick % 2) return [];
  const buttons = entities(s).filter((e) => has(e, C.button));
  const now = buttons.find((e) => e.components.button.focused === true), want = buttons.find((e) => e.components.button[field] === value);
  if (!now || !want) return [];
  return now.id === want.id ? ["act"] : [want.pos.y < now.pos.y ? "up" : "down"];
}

/** tourist 가 게임 중에 일시정지를 여는 간격 (틱) */
const PAUSE_EVERY = 300;

/** 메뉴를 한 바퀴 도는 봇: 타이틀 → 설정(언어·소리를 바꾼다) → 게임 → 일시정지 → 계속, 열쇠를 가진 동안 가끔 가방을 열어 본다. 그 밖에는 quester 처럼 끝까지 간다 */
export const tourist: Policy = (s, def) => {
  const changed = vars(s)[V.lang] !== def.locale?.langs[0];
  if (s.scene === "title") return changed ? choose(s, "goto", "play") : choose(s, "push", "settings");
  if (s.scene === "settings") return !changed ? choose(s, "emit", "lang") : vars(s)[V.volume] === vars(s)[V.volumeMax] ? choose(s, "emit", "volume") : choose(s, "pop", true);
  if (s.scene === "pause") return choose(s, "pop", true);
  if (s.scene === "bag") return s.sceneTick > 30 && s.tick % 2 === 0 ? ["bag"] : []; // 가방을 잠깐 보고 닫는다
  if (s.scene === "play" && vars(s)[V.key] > 0 && s.tick % PAUSE_EVERY === 0) return ["bag"];
  if (s.scene === "play" && s.tick % PAUSE_EVERY === PAUSE_EVERY / 2) return ["menu"];
  return quester(s, def);
};

// 마지막 봇이 기본이다 (sim·썸네일·녹화): 소리를 끄지 않는 quester 를 마지막에 둔다
export const bots = { idle, tourist, quester };
