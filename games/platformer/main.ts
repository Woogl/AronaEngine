import def from "./game.gen.json" with { type: "json" };
import { boot } from "../../engine/browser/browser.ts";
import type { GameDef } from "../../engine/sim/types.ts";
import { systems } from "./systems.ts";

boot(def as GameDef, systems);
