// verify 가 바뀐 파일에서 스모크할 게임을 고르는지
import assert from "node:assert/strict";
import { test } from "node:test";
import { changedGames } from "./verify.ts";

test("verify: 바뀐 파일이 든 게임만, 있는 게임만, 목록 순서로", () => {
  const ids = ["barrage", "bastion", "mine"];
  const paths = ["games/sample/bastion/game.json", "engine/sim/ecs.ts", "games/sample/barrage/systems.ts", "games/community/mine/prefabs/a.json", "games/sample/gone/game.json", "games/sample/bastion/bots.ts"];
  assert.deepEqual(changedGames(paths, ids), ["barrage", "bastion", "mine"]);
  assert.deepEqual(changedGames(["engine/sim/ecs.ts", "docs/rules/game.md"], ids), []);
});
