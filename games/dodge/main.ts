import def from "./game.gen.json" with { type: "json" };
import { boot } from "../../engine/browser.ts";
import type { GameDef } from "../../engine/types.ts";
import { systems } from "./systems.ts";

boot(def as GameDef, systems);
