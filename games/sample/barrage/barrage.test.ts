// 게임 계약 테스트: 공통 계약 + 탄막 쇼케이스 동작.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldOf, has } from "../../../engine/sim/components.ts";
import { entities, entitiesWith } from "../../../engine/sim/ecs.ts";
import { scenario } from "../../../engine/test/scenario.ts";
import { runHeadless } from "../../../engine/sim/headless.ts";
import { baseline, gameContract } from "../../../engine/test/contract.ts";
import { C, F, playerVars, vars } from "./components.gen.ts";
import * as game from "./index.ts";
import type { State } from "../../../engine/sim/types.ts";

const { bots, def, systems } = game;

const B = baseline("barrage"); // 기준치는 baseline.json (바꾸면 CI 가 사람 확인을 요구)
const MIN_PEAK = B.num("minPeakBullets");
const MAX = 60 * 180; // 3분
const BLINK = Number(def.systems.find((x) => x.use === "hurt")?.with?.invulnTicks); // 피격 뒤 무적 틱
/** 화면의 적 탄 수 (엔티티 객체를 만들지 않고 테이블 길이만 센다) */
const bulletCount = (s: State) => s.ecs.tables.reduce((n, t) => n + (t.components.includes(C.bullet) ? t.ids.length : 0), 0);

gameContract(game, { bot: "dodger" });

test(`쇼케이스: 숙련 봇 한 판 동안 화면의 적 탄이 ${MIN_PEAK}발 이상까지 쌓인다`, () => {
  let peak = 0;
  const policy: typeof bots.dodger = (s, d) => {
    peak = Math.max(peak, bulletCount(s));
    return bots.dodger(s, d);
  };
  runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy });
  assert.ok(peak >= MIN_PEAK, `최대 탄 ${peak}발`);
});

test("피격: 맞으면 화면의 적 탄이 모두 사라지고, 무적 시간 동안은 다시 맞지 않는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.idle });
  const hits = r.events.filter((e) => e.type === "hurt").map((e) => e.tick);
  assert.ok(hits.length >= 2);
  for (let i = 1; i < hits.length; i++) assert.ok(hits[i] - hits[i - 1] >= BLINK, `연속 피격 간격 ${hits[i] - hits[i - 1]}틱`);
  const at = runHeadless(def, systems, { seed: 1, maxTicks: hits[0] + 1, policy: bots.idle });
  assert.equal(bulletCount(at.final), 0, "피격 틱에 탄 전부 삭제");
});

test("보스 단계: 피해가 쌓일수록 패턴이 늘어 탄이 많아진다", () => {
  // 단계 = 보스의 fsm.state (phases 모듈이 피해에 따라 바꾼다)
  const phases = ["phase1", "phase2", "phase3"];
  const counts: number[] = phases.map(() => 0);
  const policy: typeof bots.dodger = (s, d) => {
    const boss = entitiesWith(s, C.boss)[0];
    const phase = boss ? phases.indexOf(String(fieldOf(boss.components, F.fsm.state))) : -1;
    if (phase >= 0) counts[phase] = Math.max(counts[phase], bulletCount(s));
    return bots.dodger(s, d);
  };
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy });
  assert.equal(r.events.filter((e) => e.type === "fsm").length, 2, "단계는 두 번 바뀐다");
  for (let i = 1; i < counts.length; i++) assert.ok(counts[i - 1] < counts[i], `단계별 최대 탄 ${counts.join(" / ")}`);
});

test("정밀 이동: Shift 를 누르는 동안 느리게 움직이고 판정 점이 보인다", () => {
  const start = scenario(game).hold("start", 25).hold([], 5);
  const fast = start.fork().hold("right", 20).state, slow = start.fork().hold(["right", "precise"], 20).state;
  const player = (s: State) => entitiesWith(s, C.player)[0];
  const dot = (s: State) => entitiesWith(s, C.hitbox)[0];
  const x0 = player(start.state).pos.x;
  const dFast = player(fast).pos.x - x0, dSlow = player(slow).pos.x - x0;
  assert.ok(dSlow > 0 && dSlow < dFast * 0.6, `보통 ${dFast}px, 정밀 ${dSlow}px`);
  assert.equal(fieldOf(dot(slow).components, F.look.alpha), 1);
  assert.equal(fieldOf(dot(fast).components, F.look.alpha), 0);
  assert.deepEqual(dot(slow).pos, player(slow).pos, "판정 점은 기체 가운데");
});

test("스치기: 적 탄이 가까이 지나가면 탄마다 한 번 점수가 오른다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.dodger });
  const grazed = new Set(r.events.filter((e) => e.type === "graze").map((e) => e.b));
  assert.ok(grazed.size > 0, "스친 탄이 없다");
  assert.equal(vars(r.final).graze, grazed.size, "같은 탄은 한 번만");
});

test("단계 전환: 보스 단계가 올라가는 틱에 적 탄이 모두 사라지고 단계 이름이 뜬다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.dodger });
  const ticks = r.events.filter((e) => e.type === "fsm").map((e) => e.tick);
  assert.equal(ticks.length, 2);
  for (const t of ticks) {
    const at = runHeadless(def, systems, { seed: 1, maxTicks: t + 1, policy: bots.dodger });
    assert.equal(bulletCount(at.final), 0, `${t} 틱에 탄이 남았다`);
    assert.ok(entities(at.final).some((e) => has(e, "label") && e.components.label.text !== ""), "단계 이름이 없다");
  }
});

test("격파: 보스 피해가 다 차면 보스가 잔해가 되어 폭발하고, 잠시 뒤 승리한다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.dodger });
  assert.equal(r.status, "won");
  const defeat = r.events.find((e) => e.type === "defeat");
  assert.ok(defeat, "격파 이벤트가 없다");
  const blasts = r.events.filter((e) => e.type === "blast" && e.tick > defeat.tick);
  assert.ok(blasts.length >= 5, `폭발 ${blasts.length}번`);
  const wait = Number(def.systems.find((x) => x.use === "rules")?.with?.defeatTicks);
  assert.ok(r.final.tick - defeat.tick >= wait - 1, "격파 뒤 바로 끝나지 않는다");
  const mid = runHeadless(def, systems, { seed: 1, maxTicks: defeat.tick + 30, policy: bots.dodger });
  assert.equal(entitiesWith(mid.final, C.boss).length, 0, "보스는 사라졌다");
  assert.equal(entitiesWith(mid.final, C.wreck).length, 1, "잔해가 있다");
  assert.equal(bulletCount(mid.final), 0, "격파 뒤 탄이 없다");
});

test("둘이서: 2번이 start 를 누르면 끼어들어 자기 입력으로만 움직이고, 안내 글 자리에 2번 점수가 뜬다", () => {
  const solo = scenario(game).hold("start", 25).hold([], 5);
  assert.equal(entitiesWith(solo.state, C.second).length, 0);
  assert.equal(entitiesWith(solo.state, C.hint).length, 1, "끼어들기 안내");
  const both = solo.fork().hold("2:start", 1).hold([], 1);
  const p = playerVars(both.state, 2);
  assert.deepEqual([p.joined, p.lives], [true, 3]);
  assert.equal(entitiesWith(both.state, C.hint).length, 0);
  assert.ok(entities(both.state).some((e) => e.components.label?.text === "{p2.score}"), "2번 점수 글자");
  const x = (s: State, c: string) => entitiesWith(s, c)[0].pos.x;
  const moved = both.fork().hold(["2:left", "right"], 20).state;
  assert.ok(x(moved, C.first) > x(both.state, C.first) && x(moved, C.second) < x(both.state, C.second), "1번은 오른쪽, 2번은 왼쪽으로");
  const slow = both.fork().hold(["2:left", "2:precise", "left"], 20).state;
  assert.ok(x(both.state, C.second) - x(slow, C.second) < (x(both.state, C.first) - x(slow, C.first)) * 0.6, "정밀 이동은 누른 플레이어의 기체만");
});

test("둘이서: 점수와 목숨은 플레이어마다 따로 세고, 팀 점수는 둘의 합이다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.duo });
  assert.equal(r.status, "won");
  const [one, two] = [playerVars(r.final, 1), playerVars(r.final, 2)];
  assert.ok(one.score > 0 && two.score > 0, `1P ${one.score}, 2P ${two.score}`);
  assert.equal(one.score + two.score, vars(r.final).score);
  assert.equal(one.graze + two.graze, vars(r.final).graze);
});

test("둘이서: 목숨이 다한 기체는 터지고, 남은 플레이어가 있는 동안 판은 이어진다", () => {
  // 1번은 가만히 있고 2번만 피한다 (2번 기체가 생긴 뒤로는 dodger 와 같은 방법으로 2번을 몬다)
  const policy: typeof bots.duo = (s, d) => bots.duo(s, d).filter((a) => a.startsWith("2:"));
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: (s, d) => (s.scene === "title" ? ["start"] : policy(s, d)) });
  const down = r.events.find((e) => e.type === "down");
  assert.ok(down, "1번 기체가 터지지 않았다");
  const after = runHeadless(def, systems, { seed: 1, maxTicks: down.tick + 60, inputs: r.replay.inputs });
  assert.equal(after.status, "playing", "2번이 남아 있으면 이어진다");
  assert.deepEqual([entitiesWith(after.final, C.first).length, entitiesWith(after.final, C.second).length], [0, 1]);
  assert.equal(playerVars(after.final, 1).lives, 0);
  const lone = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.idle });
  assert.equal(lone.status, "lost", "혼자일 때는 1번의 목숨이 다하면 패배");
});
