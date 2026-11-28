// 게임 계약 테스트: 공통 계약 + 핵앤슬래시 한 판 (숙련 봇이 보스를 잡고 나간다, 가만히 보스 앞에 서 있으면 진다, 마우스로 누른 곳까지 벽을 돌아 걷는다).
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "../../engine/sim/ecs.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { raycast } from "../../engine/sim/tilemap.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import type { GameDef, State, Vec } from "../../engine/sim/types.ts";
import { C, V, vars } from "./components.gen.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;
const MAX = 60 * 120; // 2분
const body = Number(def.scenes?.play.systems?.find((x) => x.use === "heroControl")?.with?.body);
const dist = (a: Vec, b: Vec) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));

const of = (s: State, tag: string) => entities(s).filter((e) => e.components[tag] !== undefined);
/** 월드 좌표의 땅(발 자리)을 마우스로 누른다: 화면 좌표 + 몸 높이 보정 */
const click = (s: State, at: Vec) => ["move", `@${(at.x - s.camera.x) * s.camera.zoom},${(at.y - body - s.camera.y) * s.camera.zoom}`];

gameContract(game, { bot: "slayer" });

for (const seed of [1, 2, 3]) {
  test(`숙련 봇 (seed ${seed}): 몬스터를 잡아 레벨이 오르고 장비를 끼우고, 보스를 쓰러뜨리고 문으로 나간다`, () => {
    const r = runHeadless(def, systems, { seed, maxTicks: MAX, policy: bots.slayer });
    assert.equal(r.status, "won", `결과 ${r.status}, hp ${vars(r.final)[V.hp]}`);
    const types = new Set(r.events.map((e) => e.type));
    for (const t of ["kill", "levelup", "equip", "whirl", "swing"]) assert.ok(types.has(t), `${t} 이벤트 없음`);
    assert.ok(vars(r.final)[V.lvl] >= 3, `레벨 ${vars(r.final)[V.lvl]}`);
  });
}

test("가만히: 시작 방에만 있으면 아무도 깨지 않아 끝나지 않는다 (몬스터는 보여야 깬다)", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 20, policy: bots.idle });
  assert.equal(r.status, "playing");
  assert.equal(vars(r.final)[V.hp], vars(r.final)[V.maxHp]);
});

test("보스 방에서 싸우지 않고 서 있으면 진다", () => {
  // 보스 옆 땅을 계속 누른다 (보스 위가 아니라 베지 않는다)
  const policy: Policy = (s) => {
    if (s.scene !== "play") return ["start"];
    const w = of(s, C.warden)[0];
    return w ? click(s, { x: w.pos.x - 90, y: w.pos.y }) : [];
  };
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy });
  assert.equal(r.status, "lost");
});

test("마우스로 누른 곳까지 벽을 돌아 걸어간다 (곧은 선은 벽에 막힌 곳)", () => {
  // 플레이 첫 틱에 곧은 선이 벽에 막히는 가장 가까운 상자를 목적지로 고른다 (상자는 몬스터라 누르면 다가가 벤다)
  let target: Vec | undefined;
  let closest = Infinity;
  const policy: Policy = (s, d: GameDef) => {
    if (s.scene !== "play") return ["start"];
    const me = of(s, C.player)[0]?.pos;
    if (!me) return [];
    target ??= of(s, C.chest)
      .map((e) => e.pos)
      .filter((p) => raycast(d, me, p))
      .sort((a, b) => dist(a, me) - dist(b, me))[0];
    if (!target) return [];
    closest = Math.min(closest, dist(me, target));
    return click(s, target);
  };
  runHeadless(def, systems, { seed: 1, maxTicks: 60 * 25, policy });
  assert.ok(target, "벽 너머 상자가 있어야 한다");
  assert.ok(closest < 60, `가장 가까이 ${Math.round(closest)}px`);
});
