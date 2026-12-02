// 게임 모듈 진입점 (헤드리스/테스트/CLI 용). 모든 게임은 { def, systems, bots } 를 export 한다.
import json from "./game.gen.json" with { type: "json" };
import type { GameDef } from "../../../engine/sim/types.ts";
export { systems } from "./systems.gen.ts";
export { bots } from "./bots.ts";
export const def = json as GameDef;
