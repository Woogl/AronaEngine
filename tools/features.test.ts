// tools/features.ts: 게임 정의에서 엔진 기능 목록을 뽑는다.
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { test } from "node:test";
import type { GameDef } from "../engine/sim/types.ts";
import { engineFeatures, gameFiles } from "./features.ts";

const load = async (id: string) => (await import(`../games/sample/${id}/index.ts`)).def as GameDef;

test("샘플 게임마다 엔진 기능을 하나 이상 보여 준다", async () => {
  for (const id of readdirSync("games/sample").filter((g) => existsSync(`games/sample/${g}/main.ts`))) {
    assert.ok(engineFeatures(await load(id), gameFiles(`games/sample/${id}`)).length > 0, `[${id}] 목록에 보일 엔진 기능이 없다`);
  }
});

test("정의·파일에서 기능을 뽑는다", async () => {
  const platformer = engineFeatures(await load("platformer"), gameFiles("games/sample/platformer"));
  for (const f of ["패럴랙스 배경", "경사로", "한쪽 통과 발판", "올라타는 발판", "Tiled 맵", "타일 층 (배경·전경)", "오토타일", "애니메이션 타일", "트리거 영역", "겹치는 씬 (일시정지·메뉴)", "UI 버튼", "다국어", "카메라 줌", "PNG 가져오기", "Aseprite 애니메이션"]) assert.ok(platformer.includes(f), `platformer: ${f}`);
  assert.ok(engineFeatures(await load("iron-lizard"), gameFiles("games/sample/iron-lizard")).includes("시야 판정"));
  assert.ok(engineFeatures(await load("barrage"), gameFiles("games/sample/barrage")).some((f) => f.startsWith("후처리 (블룸")));
  // 카메라가 없는 화면 고정 게임의 배경 레이어는 패럴랙스가 아니다
  assert.ok(!engineFeatures(await load("breakout"), gameFiles("games/sample/breakout")).includes("패럴랙스 배경"));
});

test("샘플 게임마다 목록 카드에 보일 플레이어용 태그를 단다", async () => {
  for (const id of readdirSync("games/sample").filter((g) => existsSync(`games/sample/${g}/main.ts`))) {
    const tags = (await load(id)).tags;
    assert.ok(tags && tags.length > 0, `[${id}] game.json tags 가 없다 (engine/sim/game-tags.ts 공용 어휘에서 3~6개)`);
  }
});
