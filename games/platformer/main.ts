import def from "./game.gen.json" with { type: "json" };
import { boot } from "../../src/engine/browser.ts";
import type { GameDef } from "../../src/engine/types.ts";
import { systems } from "./systems.ts";

boot(def as GameDef, systems);
