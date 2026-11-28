// 뼈대 그림 테스트: 키 사이 자세, 관절 둘레로 도는 조각과 좌우 반전, 검증 오류, 엔티티 sprite 로 쓰면 애니메이션 시간에 맞춰 움직인다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { currentPose } from "./draw.ts";
import { rigCmds, rigErrors, rigPose } from "./rig.ts";
import { EASES } from "./tween.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import type { DrawCmd } from "./draw.ts";
import type { GameDef, RigAnimDef, RigSpriteDef, SpriteDef } from "./types.ts";

const swing: RigAnimDef = { rig: "bot", seconds: 1, ease: "linear", bones: { arm: { angle: [[0, 0], [0.5, 40], [1, 0]] } } };

test("뼈대 자세: 키 사이는 ease 로, 루프는 다시, loop:false 는 마지막 키에서 멈춘다", () => {
  assert.equal(rigPose(swing, 0.25).arm.angle, 20);
  assert.equal(rigPose(swing, 1.25).arm.angle, 20, "루프");
  assert.equal(rigPose({ ...swing, loop: false }, 0.75).arm.angle, 20);
  assert.equal(rigPose({ ...swing, loop: false }, 3).arm.angle, 0, "끝에서 멈춤");
  assert.deepEqual(rigPose(swing, 0.5).arm, { angle: 40, x: 0, y: 0 }, "없는 채널은 0");
  assert.equal(rigPose({ ...swing, ease: undefined }, 0.125).arm.angle, 40 * EASES.inOutSine(0.25), "기본 곡선은 inOutSine");
});

const parts: Record<string, SpriteDef> = {
  body: { pixels: ["bbbb", "bbbb", "bbbb", "bbbb"], palette: { b: "#fff" } },
  arm: { pixels: ["aaaaaa", "aaaaaa"], palette: { a: "#f00" } },
};
const bot: RigSpriteDef = {
  size: { x: 20, y: 20 },
  bones: [
    { name: "body", x: 10, y: 10, sprite: "body" },
    { name: "arm", parent: "body", x: 5, y: 0, sprite: "arm", pivot: [0, 1], z: -1 },
  ],
};
const sprites = (cmds: DrawCmd[]) => cmds.map((c) => (c.k === "sprite" ? [c.sprite === parts.arm ? "arm" : "body", c.x, c.y, c.w, c.h, c.angle ?? 0, c.flip] : c.k));

test("뼈대 그리기: 부모가 돌면 자식 관절이 함께 돌고, 조각은 관절(pivot) 둘레로 돌며 z 순서로 그린다", () => {
  const rest: DrawCmd[] = [];
  rigCmds(rest, parts, bot, undefined, 0, 0, 20, 20);
  assert.deepEqual(sprites(rest), [["arm", 15, 9, 6, 2, 0, false], ["body", 8, 8, 4, 4, 0, false]], "쉬는 자세: 팔의 관절 점(0,1)이 (15,10), z 가 낮은 팔이 먼저");
  const turned: DrawCmd[] = [];
  rigCmds(turned, parts, bot, { body: { angle: 90, x: 0, y: 0 } }, 0, 0, 20, 20);
  assert.deepEqual(sprites(turned), [["arm", 7, 17, 6, 2, 90, false], ["body", 8, 8, 4, 4, 90, false]], "몸이 90° 돌면 팔 관절이 (10,15) 로 가고 팔도 90°");
  const flipped: DrawCmd[] = [];
  rigCmds(flipped, parts, bot, { body: { angle: 90, x: 0, y: 0 } }, 0, 0, 20, 20, true);
  assert.deepEqual(sprites(flipped), [["arm", 7, 17, 6, 2, -90, true], ["body", 8, 8, 4, 4, -90, true]], "좌우 반전은 거울: 각도가 거꾸로, 같은 자리");
  const big: DrawCmd[] = [];
  rigCmds(big, parts, bot, undefined, 100, 50, 40, 40);
  assert.deepEqual(sprites(big), [["arm", 130, 68, 12, 4, 0, false], ["body", 116, 66, 8, 8, 0, false]], "상자 크기에 맞춰 늘어난다");
  const whole: DrawCmd[] = [];
  rigCmds(whole, parts, bot, undefined, 0, 0, 20, 20, false, { alpha: 0.5, angle: 90, px: 10, py: 10 });
  assert.deepEqual(sprites(whole), [["arm", 7, 17, 6, 2, 90, false], ["body", 8, 8, 4, 4, 90, false]], "엔티티 look 은 뼈대 전체를 돌린다 (몸을 90° 돌린 자세와 같은 자리)");
  assert.ok(whole.every((c) => c.k === "sprite" && c.alpha === 0.5), "look.alpha 는 조각마다");
});

const def = (): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 100, height: 100, background: "#000" },
  actions: {},
  vars: {},
  components: {},
  prefabs: {},
  initial: [],
  sprites: { ...parts, bot },
  animations: { swing },
  systems: [],
});

test("뼈대 애니메이션 sprite: 시작한 뒤 시간(sceneTick − animStart)으로 자세를 고른다", () => {
  const d = def();
  assert.equal(currentPose(d, "swing", 10, 15)?.arm.angle, 40, "5틱 = 0.5초");
  assert.equal(currentPose(d, "bot", 10, 15), undefined, "뼈대 그림만이면 쉬는 자세");
});

test("뼈대 검증: 뼈 이름·부모 순서·조각·키 모양·없는 뼈, 뼈대 그림은 엔티티 sprite 로만", () => {
  const d = def();
  assert.deepEqual(rigErrors(d), []);
  d.sprites!.bad = {
    size: { x: 8, y: 8 },
    bones: [
      { name: "a", parent: "b", x: 0, y: 0 },
      { name: "b", x: 0, y: 0, sprite: "bot" },
      { name: "b", x: 0, y: 0, sprite: "zzz", pivot: [1] },
    ],
  };
  d.animations!.bad = { rig: "bot", seconds: 0, ease: "wobble", bones: { leg: { angle: [[0, 1]] }, arm: { angle: [[0.5, 1], [0.2, 2]], x: [[2, 0]] } } };
  d.animations!.lost = { rig: "body", seconds: 1, bones: {} };
  const errs = rigErrors(d).join("\n");
  assert.match(errs, /bones\[0\]\.parent: 앞에 나온 뼈/);
  assert.match(errs, /bones\[1\]\.sprite: 조각은 뼈대 그림이 아닌 그림/);
  assert.match(errs, /bones\[2\]\.name: 비어 있지 않고 뼈마다 다른 이름/);
  assert.match(errs, /bones\[2\]\.sprite: 없는 스프라이트 "zzz"/);
  assert.match(errs, /bones\[2\]\.pivot: \[x, y\]/);
  assert.match(errs, /animations\.bad\.seconds: 양수/);
  assert.match(errs, /animations\.bad\.ease:/);
  assert.match(errs, /animations\.bad\.bones\.leg: 뼈대 "bot" 에 없는 뼈/);
  assert.match(errs, /animations\.bad\.bones\.arm\.angle: \[시간\(0\.\.1\), 값\] 쌍들, 시간 순/);
  assert.match(errs, /animations\.bad\.bones\.arm\.x: /);
  assert.match(errs, /animations\.lost\.rig: 뼈대 그림\(bones\)이 아님 "body"/);
  d.animations!.nulls = { rig: "bot", seconds: 1, bones: JSON.parse('{"arm": null}') };
  d.sprites!.loose = JSON.parse('{"size": {"x": 1, "y": 1}, "bones": {"a": 1}}');
  d.sprites!.holes = JSON.parse('{"size": {"x": 1, "y": 1}, "bones": [null]}');
  d.animations!.onLoose = { rig: "loose", seconds: 1, bones: {} };
  const more = rigErrors(d).join("\n");
  assert.match(more, /animations\.nulls\.bones\.arm: \{ angle·x·y: 키 \} 객체/, "던지지 않고 오류로");
  assert.match(more, /sprites\.loose: 뼈대 그림은 size\(양수\)\+bones\(1개 이상\)/);
  assert.match(more, /sprites\.holes\.bones\[0\]: 뼈 \{ name, x, y, \.\.\. \}/);
});

test("뼈대 그림은 엔티티 sprite 로만: 타일·HUD 아이콘·배경 레이어·프레임 애니메이션에 쓰면 거부", () => {
  const d = def();
  d.hud = [{ icon: "bot", x: 0, y: 0 }];
  d.tilemap = { tileSize: 10, legend: { "#": { solid: true, sprite: "bot" } }, rows: Array(10).fill("#".repeat(10)) };
  d.backdrop = { layers: [{ sprite: "bot", y: 0 }] };
  d.animations!.flick = { frames: ["body", "bot"], frameMs: 100 };
  const errs = validateDef(d, builtinSystems).join("\n");
  assert.match(errs, /hud: 없는 스프라이트 icon "bot" \(뼈대 그림은 엔티티 sprite 로만\)/);
  assert.match(errs, /tilemap\.legend\["#"\]\.sprite: 없는 스프라이트 "bot" \(뼈대 그림은 엔티티 sprite 로만\)/);
  assert.match(errs, /backdrop\.layers: 없는 스프라이트 "bot" \(뼈대 그림은 엔티티 sprite 로만\)/);
  assert.match(errs, /animations\.flick: 없는 스프라이트 "bot" \(뼈대 그림은 뼈대 애니메이션 rig 로\)/);
});
