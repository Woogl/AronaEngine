import assert from "node:assert/strict";
import { test } from "node:test";
import { gameContract } from "../../engine/test/contract.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { scenario } from "../../engine/test/scenario.ts";
import type { Entity, GameDef, State } from "../../engine/sim/types.ts";
import * as game from "./index.ts";
import { vars } from "./components.gen.ts";

const { bots, def, systems } = game;
const COURSES = ["run1", "run2", "run3"];
const MAX = 60 * 90; // 타이틀 + 코스 하나 (50초 안팎) + 여유

gameContract(game, { bot: "jumper" });

const find = (s: State, prefab: string): Entity | undefined => entities(s).find((e) => e.prefab === prefab);
const count = (r: { events: { type: string }[] }, type: string) => r.events.filter((e) => e.type === type).length;
/** 그 씬에서 바로 시작하는 정의 (씬 vars 가 처음 값을 채운다) */
const from = (scene: string, extra: Record<string, unknown> = {}): GameDef => ({ ...def, startScene: scene, vars: { ...def.vars, ...extra } as GameDef["vars"] });

for (const [i, course] of COURSES.entries()) {
  test(`코스 ${i + 1}(${course}): 봇이 뛰고 2단 점프하고 미끄러지며 끝까지 달려 완주 화면에 닿는다 (코인·꿀단지·점수·최고 기록·진행 저장)`, () => {
    let doubled = false, slid = false;
    const r = runHeadless(def, systems, {
      seed: 1,
      maxTicks: MAX,
      saved: { progress: i }, // 시작 버튼은 아직 깨지 않은 첫 코스로 간다
      policy: (s, d) => {
        const p = find(s, "player");
        if (p && Number(p.components.jumper?.air) > 0) doubled = true;
        if (p && p.collider.h < 28) slid = true;
        return bots.jumper(s, d);
      },
    });
    assert.equal(r.status, "won", `상태 ${r.status}, ${r.ticks}틱, 씬 ${r.final.scene}, 체력 ${vars(r).hp}`);
    assert.equal(r.final.scene, "finish");
    assert.equal(vars(r).course, i + 1);
    assert.equal(vars(r).progress, i + 1, "깬 코스 수가 남는다");
    assert.ok(vars(r).coins > 100, `코인 (${vars(r).coins})`);
    assert.equal(vars(r).best, vars(r).score, "최고 점수 갱신");
    assert.ok(vars(r).score > vars(r).coins * 10, "남은 체력이 점수에 더해진다");
    assert.ok(count(r, "sip") >= 2, "꿀단지로 체력을 채운다");
    assert.ok(doubled, "공중에서 한 번 더 뛴다");
    assert.ok(slid, "미끄러진다");
  });
}

test("밟기: 코스를 달리며 적을 밟으면 점수가 오르고 적은 울며 달아난다", () => {
  let stomps = 0, cries = 0;
  for (const [i] of COURSES.entries()) {
    const r = runHeadless(def, systems, {
      seed: 1,
      maxTicks: MAX,
      saved: { progress: i },
      policy: (s, d) => {
        cries = Math.max(cries, entities(s).filter((e) => "flee" in e.components).length);
        return bots.jumper(s, d);
      },
    });
    stomps += count(r, "stomp");
  }
  assert.ok(stomps >= 1, `밟기 ${stomps}`);
  assert.ok(cries >= 1, "밟힌 적이 울며 달아난다");
});

test("가만히 있으면: 첫 가시에 다치고 첫 구덩이에 떨어져 결과 화면, 그때까지의 점수가 최고 기록이 된다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.idle });
  assert.equal(r.status, "lost");
  assert.equal(r.final.scene, "result");
  assert.equal(count(r, "hurt"), 1);
  assert.equal(count(r, "fell"), 1);
  assert.ok(vars(r).score > 0 && vars(r).best === vars(r).score);
});

test("미끄러지지 않으면: 낮게 매달린 가시덩굴에 걸려 다친다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.hopper });
  const brambles = new Set(r.events.filter((e) => e.type === "hit").map((e) => e.b));
  const hurtByBramble = r.events.filter((e) => e.type === "hurt" && brambles.has(e.b)).length;
  assert.ok(hurtByBramble >= 1, `가시덩굴 피격 ${hurtByBramble}`);
});

test("미끄러지기: 누르는 동안 키가 낮아지고 발은 그 자리, 떼면 일어선다. 공중에서는 미끄러지지 않는다", () => {
  const sc = scenario({ def: from("run1"), systems }).wait(5);
  const stand = find(sc.state, "player")!;
  const feet = stand.pos.y + stand.collider.h / 2;
  sc.hold("slide", 2);
  const low = find(sc.state, "player")!;
  assert.equal(low.collider.h, 14);
  assert.ok(Math.abs(low.pos.y + low.collider.h / 2 - feet) < 0.01, "발은 그대로");
  assert.equal(low.sprite, "hero_slide");
  sc.wait(1);
  assert.equal(find(sc.state, "player")!.collider.h, 28, "떼면 일어선다");
  sc.hold("jump", 1).hold(["jump", "slide"], 2);
  const air = find(sc.state, "player")!;
  assert.ok(!air.onGround && air.collider.h === 28, "공중에서는 그대로");
});

test("체력: 달리는 동안 조금씩 줄고, 꿀단지가 채운다 (최대치는 넘지 않는다)", () => {
  const drain = Number(def.systems!.find((x) => x.use === "rules")!.with!.drain);
  const r = runHeadless(from("run1"), systems, { seed: 1, maxTicks: 120, policy: () => [] });
  assert.ok(Math.abs(vars(r).hp - (100 - drain * 2)) < 0.5, `2초 뒤 체력 ${vars(r).hp}`);
  let healed = false;
  runHeadless(def, systems, {
    seed: 1,
    maxTicks: MAX,
    policy: (s, dd) => {
      if (s.events.some((e) => e.type === "sip")) healed = true;
      assert.ok(vars(s).hp <= vars(s).hpMax, `틱 ${s.tick}: 체력이 최대치 이하`);
      return bots.jumper(s, dd);
    },
  });
  assert.ok(healed);
});

test("타이틀: 시작을 누르지 않으면 게임이 시작되지 않는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 600, policy: () => [] });
  assert.equal(r.status, "playing");
  assert.equal(r.final.scene, "title");
});

test("저장: 이전 최고 기록보다 낮으면 유지된다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.idle, saved: { best: 99999 } });
  assert.equal(vars(r).best, 99999);
});

test("완주 화면: 다음 코스 버튼은 다음 코스로, 마지막 코스 뒤에는 코스 선택으로. 결과 화면의 다시 달리기는 그 코스로", () => {
  const press = (scene: string, course: number) => scenario({ def: from(scene, { course }), systems }).wait(2).tap("jump").state.scene;
  assert.equal(press("finish", 1), "run2");
  assert.equal(press("finish", 2), "run3");
  assert.equal(press("finish", 3), "stages");
  assert.equal(press("result", 2), "run2");
});

test("코스 선택: 깬 코스 다음까지만 열리고, 잠긴 코스를 누르면 들어가지 않는다", () => {
  const sc = scenario({ def: from("stages", { progress: 1 }), systems }).wait(1);
  const buttons = entities(sc.state).filter((e) => "stage_button" in e.components);
  assert.deepEqual(buttons.map((b) => b.components.look?.alpha), [1, 1, 0.35]);
  assert.equal(buttons.find((b) => b.components.button?.focused)?.components.stage_button.stage, 2, "열린 마지막 코스에 포커스");
  const locked = sc.fork().tap("right").tap("jump");
  assert.equal(locked.state.scene, "stages");
  assert.equal(count(locked, "locked"), 1, "잠긴 코스");
  assert.equal(locked.tap("left").tap("jump").state.scene, "run2");
});

test("메뉴: 저장값이 이상해도 열린 코스 안에서 고르고, 다 깼으면 시작은 코스 선택으로. 다시 달리기도 범위 안", () => {
  const start = (progress: number) => scenario({ def, systems }, { saved: { progress } }).wait(2).tap("jump").state.scene;
  assert.equal(start(2.5), "run3");
  assert.equal(start(-2), "run1");
  assert.equal(start(3), "stages");
  const retry = (course: number) => scenario({ def: from("result", { course }), systems }).wait(2).tap("jump").state.scene;
  assert.equal(retry(9), "run3");
  assert.equal(retry(0), "run1");
});

test("진행 막대: goal 은 깃발이 선 칸이다", () => {
  for (const course of COURSES) {
    const sc = scenario({ def: from(course), systems }).wait(1);
    const flag = find(sc.state, "flag")!;
    assert.equal(vars(sc.state).goal, Math.floor(flag.pos.x / 32), course);
  }
});

test("코스: 첫 코스는 경사·한쪽 통과 판자·오르내리는 발판·배경/전경 타일 층, 둘째 코스는 Tiled 맵(maps/hills.json)에서 조립된다", () => {
  const sc = def.scenes!;
  assert.deepEqual(COURSES.map((n) => [sc[n].onWin, sc[n].onLose]), COURSES.map(() => ["finish", "result"]));
  const legend = Object.values(def.tilemap!.legend);
  assert.ok(legend.some((t) => t.slope) && legend.some((t) => t.platform), "경사와 한쪽 통과 판자");
  assert.ok(def.tilemap!.rows.some((r) => r.includes("L")), "발판");
  assert.equal(def.tilemap!.layers?.length, 2);
  const hills = sc.run2.tilemap!;
  assert.ok(!("tiled" in hills), "조립이 Tiled 맵을 타일맵으로 바꿨다");
  assert.ok(Object.values(hills.legend).some((t) => t.prefab === "bramble") && Object.values(hills.legend).some((t) => t.prefab === "foe_b"));
});
