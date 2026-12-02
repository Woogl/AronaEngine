// 게임 계약 테스트: 공통 계약 + 런앤건 동작 (사격으로 처치·밟기·쓰러짐 연출·보스 연쇄 폭발·가만히 있으면 패배)
import { angleOf } from "../../../engine/sim/math.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { has } from "../../../engine/sim/components.ts";
import { entities } from "../../../engine/sim/ecs.ts";
import { runHeadless } from "../../../engine/sim/headless.ts";
import type { GameDef, State } from "../../../engine/sim/types.ts";
import { gameContract } from "../../../engine/test/contract.ts";
import { C, vars } from "./components.gen.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;
const MAX = 60 * 240;
/** 출격한 뒤 오른쪽으로 달리며 깡충깡충 뛴다 (볼트봇을 밟는 장면) */
const hopRight = (s: State) => (s.scene !== "mission" ? ["jump"] : s.tick % 24 < 12 ? ["right", "jump"] : ["right"]);

/** 작은 무대: 맵 아래 두 줄(바닥)만 두고 그 위를 rows 로 바꾼 사본 (rows 의 마지막 줄이 바닥 바로 위, 그 기능만 따로 본다) */
const stage = (rows: string[]): GameDef => {
  const d = structuredClone(def);
  const w = d.tilemap!.rows[0].length;
  const top = d.tilemap!.rows.length - 2;
  d.tilemap!.rows = [...[...Array(top - rows.length).fill(""), ...rows].map((r) => r.padEnd(w)), ...d.tilemap!.rows.slice(-2)];
  return d;
};
/** 맞아도 끝나지 않게 목숨을 넉넉히 준 사본 (타이틀 씬이 판마다 vars 를 다시 정한다) */
const tough = (d: GameDef): GameDef => {
  d.vars = { ...d.vars, lives: 99 };
  for (const x of d.systems) if (x.use === "rules") x.with = { ...x.with, maxLives: 99 }; // 구급상자가 목숨을 maxLives 로 깎지 않게
  d.scenes!.title = { ...d.scenes!.title, vars: { ...d.scenes!.title.vars, lives: 99 } };
  return d;
};
/** 출격한 뒤 keys 를 누르고, 쏘기는 한 틱씩 떼었다 누른다 (권총·부채꼴은 누를 때마다 한 발) */
const press = (keys: (s: State) => string[]) => (s: State) => (s.scene !== "mission" ? ["jump"] : [...keys(s), ...(s.tick % 2 ? ["fire"] : [])]);

gameContract(game, { bot: "commando" });

test("타이틀: 시작을 누르지 않으면 출격하지 않는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 600, policy: () => [] });
  assert.equal(r.status, "playing");
  assert.equal(r.final.scene, "title");
});

test("임무: 쏘며 끝까지 달려 메카를 부수면 승리 화면 (헤비·구급상자·최고 기록)", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.commando });
  assert.equal(r.status, "won", `상태 ${r.status}, ${r.ticks}틱, 씬 ${r.final.scene}, 보스 체력 ${vars(r).bossHp}`);
  assert.equal(r.final.scene, "victory");
  assert.equal(vars(r).bossMax, def.prefabs.boss.components?.health?.hp, "체력 막대의 최대 = 보스 hp");
  assert.equal(vars(r).bossHp, 0, "체력 막대가 다 닳는다");
  assert.ok(r.events.filter((e) => e.type === "kill" || e.type === "down").length >= 10, "적을 쓰러뜨린다 (포탑·보스 kill, 볼트봇 down)");
  // 보스는 바로 사라지지 않고 연쇄 폭발한 뒤(chain) 잔해가 다 타면(bossdown) 승리
  const firstChain = r.events.find((e) => e.type === "chain")!;
  const bossKill = r.events.filter((e) => e.type === "kill" && e.tick <= firstChain.tick).at(-1)!; // 연쇄 폭발 직전의 kill = 보스
  assert.equal(r.events.filter((e) => e.type === "bossdown").length, 1);
  assert.ok(firstChain.tick - bossKill.tick < Number(def.systems.find((x) => x.use === "rules")?.with?.chainEveryTicks) + 1, "보스를 부수자마자 연쇄 폭발");
  const chains = r.events.filter((e) => e.type === "chain" && e.tick > bossKill.tick).length;
  assert.ok(chains >= 5, `연쇄 폭발 ${chains}번`);
  // 보스와 달린 포 (병사·문도 fsm 을 쓰니 보스 쪽만 센다): 보스가 처음 내려선 틱(quake)의 상태에서 고른다
  const landed = r.events.find((e) => e.type === "quake")!;
  const at = entities(runHeadless(def, systems, { seed: 1, maxTicks: landed.tick + 1, policy: bots.commando }).final);
  const bossId = landed.a!;
  const bossSide = new Set([bossId, ...at.filter((e) => has(e, C.bossgun) && e.components.parent?.id === bossId).map((e) => e.id)]);
  assert.equal(bossSide.size, 3, "보스에 포 두 개가 달려 있다");
  const changes = r.events.filter((e) => e.type === "fsm" && e.a !== undefined && bossSide.has(e.a) && e.tick > landed.tick);
  const bossChanges = changes.filter((e) => e.a === bossId).map((e) => e.tick);
  assert.equal(bossChanges.length, 1, "보스 단계가 phase2 로 한 번 바뀐다");
  assert.equal(changes.filter((e) => e.tick === bossChanges[0]).length, 3, "보스와 달린 포 두 개가 같은 틱에 같이 바뀐다");
  assert.ok(r.events.some((e) => e.type === "overheat" && e.tick - bossChanges[0] >= 0 && e.tick - bossChanges[0] <= 1), "phase2 가 되면 바로 과열(overheat): 단계는 피해 뒤 phases 가, 과열은 다음 틱 메카가 본다");
  for (const type of ["powerup", "heal", "fire", "open"]) assert.ok(r.events.some((e) => e.type === type), `${type} 이벤트`);
  assert.equal(vars(r).best, vars(r).score, "최고 기록 갱신");
});

test("보스방: 문을 지나면 등 뒤에서 잠기고 메카가 떨어져 내리며, 카메라가 당겨져 방 전체를 비추고 되돌아갈 수 없다", () => {
  // 오른쪽으로만 달린다 (쏘지 않음): 문이 잠기면 보스가 생기고, 그 뒤 왼쪽으로 가려 해도 문 앞에서 막힌다
  let lockTick = -1;
  let minX = Infinity;
  const policy = (s: State) => {
    if (s.scene !== "mission") return ["jump"];
    const gate = entities(s).find((e) => has(e, C.gate));
    const p = entities(s).find((e) => has(e, C.player));
    if (gate?.components.fsm?.state === "lock" && lockTick < 0) lockTick = s.tick;
    if (lockTick >= 0 && p) minX = Math.min(minX, p.pos.x);
    return lockTick >= 0 && s.tick > lockTick + 30 ? ["left"] : ["right", ...(s.tick % 20 < 10 ? ["jump"] : [])];
  };
  const d = tough(structuredClone(def));
  const r = runHeadless(d, systems, { seed: 1, maxTicks: 60 * 60, policy });
  assert.ok(lockTick > 0, "보스방 문이 잠긴다");
  const gate = entities(r.final).find((e) => has(e, C.gate))!;
  const edge = gate.pos.x + d.tilemap!.tileSize / 2;
  assert.ok(minX >= edge, `잠긴 뒤에는 문 앞(${edge})을 넘어 돌아가지 못한다 (가장 왼쪽 ${minX})`);
  assert.equal(vars(r).bossMax, d.prefabs.boss.components?.health?.hp, "메카가 오면 체력 막대가 그 hp 로 찬다");
  assert.ok(r.events.some((e) => e.type === "quake" && e.tick > lockTick), "잠긴 뒤 메카가 떨어져 땅이 울린다");
  assert.equal(vars(r).camZoom, d.systems.find((x) => x.use === "rules")?.with?.roomZoom, "카메라를 당겨 방 전체를 비춘다");
  assert.ok(r.final.camera.zoom < 1, "실제 카메라 배율도 줄어든다");
});

test("메카: 처음 내려설 땐 물결 없이 버티고, 그 뒤 쿵 뛸 때마다 양옆으로 불꽃 물결, 과열(phase2)하면 플레이어 쪽으로 크게 뛴다", () => {
  const m = def.systems.find((x) => x.use === "mech")!.with!;
  // 보스방만: 플레이어 옆에 보스 도착 자리. 보스는 문이 잠겨야 오니 시작할 때 바로 만든다
  // 보스는 문이 잠겨야 도착 자리(Z)에 오니, 문이 없는 작은 무대에서는 Z 에 보스 프리팹을 직접 놓는다
  const d = tough(stage(["", "", "     Z", "", "", "  P"]));
  d.tilemap!.legend.Z = { prefab: "boss" };
  const waves = (st: State) => entities(st).filter((e) => has(e, C.wave));
  const r = runHeadless(d, systems, { seed: 1, maxTicks: 60 * 12, policy: (s) => (s.scene !== "mission" ? ["jump"] : []) });
  const quakes = r.events.filter((e) => e.type === "quake");
  assert.ok(quakes.length >= 2, `쿵 ${quakes.length}번`);
  const after = (t: number) => waves(runHeadless(d, systems, { seed: 1, maxTicks: t + 2, policy: (s) => (s.scene !== "mission" ? ["jump"] : []) }).final);
  assert.equal(after(quakes[0].tick).length, 0, "처음 내려설 때는 물결이 없다");
  const w = after(quakes[1].tick);
  assert.equal(w.length, 2, "쿵 하면 물결 둘");
  assert.ok(w.some((e) => e.vel.x < 0) && w.some((e) => e.vel.x > 0), "양옆으로");
  assert.ok(quakes[1].tick - quakes[0].tick >= Number(m.introTicks), "내려선 뒤 introTicks 동안은 뛰지 않는다");
  // 과열: 체력을 phase2 아래로 깎은 보스는 가로로 크게 뛰어든다
  const hot = structuredClone(d);
  hot.prefabs.boss.components!.health = { hp: 40 };
  const jumps: number[] = [];
  const h = runHeadless(hot, systems, {
    seed: 1,
    maxTicks: 60 * 12,
    policy: (s) => {
      for (const e of entities(s)) if (has(e, C.boss) && !e.onGround) jumps.push(Math.abs(e.vel.x));
      return s.scene !== "mission" ? ["jump"] : [];
    },
  });
  assert.ok(h.events.some((e) => e.type === "overheat"), "과열");
  assert.ok(Math.max(...jumps) > 0, "플레이어 쪽으로 가로로 뛰어든다");
  assert.equal(entities(h.final).find((e) => has(e, C.boss))?.sprite?.startsWith("mech_hot"), true, "과열하면 주황 그림");
});

test("폭탄: 누르면 포물선으로 던져 닿은 자리에서 터지고, 둘레의 적을 함께 부순다 (플레이어는 안 다침)", () => {
  const w = def.systems.find((x) => x.use === "rules")!.with!;
  const run = (rows: string[], n: number, keys: (s: State) => string[]) => runHeadless(stage(["", "", "", "", "", ...rows]), systems, { seed: 1, maxTicks: n, policy: (s) => (s.scene !== "mission" ? ["jump"] : keys(s)) });
  const once = (s: State) => (s.tick === 40 ? ["bomb"] : []);
  const start = Number(def.prefabs.player.components?.gun?.bombs);
  // 바로 앞 포탑: 날아가 몸에 닿으면(fraghit) 터져 부순다
  const r = run(["  P   t"], 90, once);
  const toss = r.events.filter((e) => e.type === "toss");
  assert.equal(toss.length, 1, "한 번 누르면 한 개");
  const after = run(["  P   t"], toss[0].tick + 6, once);
  assert.equal(entities(after.final).find((e) => has(e, C.player))?.components.gun?.bombs, start - 1, "폭탄이 하나 준다");
  assert.equal(vars(after).bombs, start - 1, "HUD 의 폭탄 수");
  const mid = entities(after.final).find((e) => has(e, C.frag))!;
  assert.ok(mid.vel.y < 0 && mid.vel.x > 0, "앞으로 높이 던진다");
  const hitBoom = r.events.find((e) => e.type === w.fragEvent)!;
  assert.ok(r.events.some((e) => e.type === "fraghit" && e.tick === hitBoom.tick), "적 몸에 닿아 터진다");
  assert.ok(r.events.some((e) => e.type === "kill" && e.tick === hitBoom.tick), "포탑(hp 5)을 한 방에");
  // 조금 먼 포탑: 땅에 떨어져 터져도 둘레(fragRadius) 안이면 부순다
  const near = run(["  P    t"], 90, once);
  const boom = near.events.find((e) => e.type === w.fragEvent)!;
  assert.ok(!near.events.some((e) => e.type === "fraghit"), "몸에 닿지 않고 땅에서 터진다");
  assert.ok(near.events.some((e) => e.type === "kill" && e.tick === boom.tick), "폭발 둘레의 적도 부순다");
  // 빈 땅: 플레이어 발밑 가까이 터져도 플레이어는 안 다친다
  const self = run(["  P"], 120, (s) => (s.tick === 40 ? ["bomb", "left"] : []));
  assert.ok(self.events.some((e) => e.type === w.fragEvent) && !self.events.some((e) => e.type === "die"), "자기 폭탄에는 안 다친다");
  // 다 쓰면 안 나간다
  const spam = run(["  P"], 40 + 25 * (start + 2), (s) => (s.tick >= 40 && s.tick % 25 === 0 ? ["bomb"] : []));
  assert.equal(spam.events.filter((e) => e.type === "toss").length, start, "가진 만큼만");
});

test("폭탄 상자: B 를 먹으면 폭탄이 늘고 bombMax 를 넘지 않는다, 전차를 타고 내려도 이어진다", () => {
  const w = def.systems.find((x) => x.use === "rules")!.with!;
  const start = Number(def.prefabs.player.components?.gun?.bombs);
  const d = stage(["", "", "", "", "", "  P bbb"]);
  const r = runHeadless(d, systems, { seed: 1, maxTicks: 120, policy: (s) => (s.scene !== "mission" ? ["jump"] : ["right"]) });
  assert.equal(r.events.filter((e) => e.type === "bombup").length, 3);
  assert.equal(vars(r).bombs, Math.min(Number(w.bombMax), start + 3 * Number(w.bombBox)));
  const t = stage(["", "", "", "", "", "  P  R"]);
  const ride = runHeadless(t, systems, { seed: 1, maxTicks: 200, policy: (s) => (s.scene !== "mission" ? ["jump"] : s.tick < 100 ? ["right"] : s.tick === 140 ? ["down", "jump"] : s.tick > 130 ? ["down"] : []) });
  assert.ok(ride.events.some((e) => e.type === "mount"), "전차에 탄다");
  assert.equal(entities(ride.final).find((e) => has(e, C.soldier))?.components.gun?.bombs, start, "내려도 폭탄 수 그대로");
});

test("밟기: 오른쪽으로 뛰어가기만 해도 적을 밟아 쓰러뜨린다", () => {
  const foot = structuredClone(def);
  foot.tilemap!.rows = foot.tilemap!.rows.map((r) => r.replace("R", " ")); // 걸어서 (처음 전차에 타지 않고)
  const r = runHeadless(foot, systems, { seed: 1, maxTicks: 60 * 20, policy: hopRight });
  const stomp = r.events.find((e) => e.type === "stomp");
  assert.ok(stomp, "밟기");
  assert.ok(r.events.some((e) => (e.type === "down" || e.type === "kill") && e.a === stomp.b && e.tick === stomp.tick), "밟힌 적이 그 틱에 쓰러진다");
});

test("가만히 있으면 목숨을 다 잃고 진다 (한 방에 하나씩)", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.idle });
  assert.equal(r.status, "lost");
  const deaths = r.events.filter((e) => e.type === "die");
  assert.equal(deaths.length, Number(def.scenes!.title.vars?.lives), "목숨 수만큼 쓰러진다");
  assert.equal(vars(r).lives, 0);
  const gap = Number(def.prefabs.hero_down.components?.fuse?.ticks) + Number(def.systems.find((x) => x.use === "rules")?.with?.safeTicks);
  for (let i = 1; i < deaths.length; i++) assert.ok(deaths[i].tick - deaths[i - 1].tick >= gap, `쓰러짐 + 무적 동안은 다시 쓰러지지 않는다: 간격 ${deaths[i].tick - deaths[i - 1].tick}틱`);
});

test("한 방 사망: 맞으면 뒤로 넘어가 눕고, 목숨 하나를 잃고, 그 자리에서 권총을 들고 깜빡이며 되살아난다", () => {
  const rules = def.systems.find((x) => x.use === "rules")!.with!;
  const safe = Number(rules.safeTicks);
  const fuse = Number(def.prefabs.hero_down.components?.fuse?.ticks);
  const d = stage(["  P H      g"]);
  const policy = (s: State) => (s.scene !== "mission" ? ["jump"] : s.tick < 90 ? ["right"] : []); // 기관총을 먹고 가만히 서서 병사 탄을 맞는다
  const r = runHeadless(d, systems, { seed: 3, maxTicks: 60 * 20, policy });
  const die = r.events.find((e) => e.type === "die")!;
  assert.ok(die, "병사 탄에 맞는다");
  assert.ok(!r.events.some((e) => e.type === "hurt"), "체력 대신 한 방 사망");
  const at = (t: number) => runHeadless(d, systems, { seed: 3, maxTicks: t, policy }).final;
  const before = entities(at(die.tick - 1)).find((e) => has(e, C.player))!;
  assert.ok(Number(before.components.gun?.ammo) > 0, "맞기 전엔 기관총");
  const down = at(die.tick + fuse - 2);
  const body = entities(down).find((e) => has(e, C.fallen))!;
  assert.ok(body && !entities(down).some((e) => has(e, C.player)), "쓰러진 동안은 몸만 있다");
  assert.equal(Math.abs(Number(body.components.look?.angle)), 90, "뒤로 넘어가 눕는다");
  assert.ok(body.onGround && body.pos.x < before.pos.x, "뒤로 튕겨 땅에 눕는다");
  assert.equal(down.vars.lives, Number(d.scenes!.title.vars?.lives) - 1, "목숨 하나를 잃는다");
  const up = at(die.tick + fuse + 2);
  const me = entities(up).find((e) => has(e, C.player))!;
  assert.ok(me && !entities(up).some((e) => has(e, C.fallen)), "되살아난다");
  assert.ok(Math.abs(me.pos.x - body.pos.x) < 1, "쓰러진 자리에서");
  assert.equal(Number(me.components.gun?.ammo), 0, "무기는 권총부터");
  assert.ok(Number(me.components.life?.safe) > safe - 10 && Number(me.components.blink?.ticks) > 0, "무적으로 깜빡인다");
  const second = r.events.filter((e) => e.type === "die")[1];
  assert.ok(!second || second.tick - die.tick >= fuse + safe, "무적 동안은 다시 쓰러지지 않는다");
});

test("공중 조준: 뛰어서 아래를 누르고 쏘면 아래로·옆과 함께면 대각선 아래로, 자세도 그쪽 (땅에서 아래는 숙이기)", () => {
  const d = stage(["  P"]);
  const shotsAt = (keys: string[]) => {
    const policy = (s: State) => (s.scene !== "mission" ? ["jump"] : s.tick === 60 ? ["jump"] : s.tick > 62 && s.tick < 70 ? [...keys, ...(s.tick === 66 ? ["fire"] : [])] : []);
    const r = runHeadless(d, systems, { seed: 1, maxTicks: 67, policy });
    const me = entities(r.final).find((e) => has(e, C.player))!;
    return { shots: entities(r.final).filter((e) => has(e, C.shot)), sprite: me.sprite, air: !me.onGround };
  };
  const down = shotsAt(["down"]);
  assert.ok(down.air, "공중");
  assert.equal(down.shots.length, 1);
  assert.ok(down.shots[0].vel.y > 0 && down.shots[0].vel.x === 0, `아래로 ${down.shots[0].vel.x},${down.shots[0].vel.y}`);
  assert.equal(down.sprite, "hero_aim_down");
  const diag = shotsAt(["down", "right"]);
  assert.ok(diag.shots[0].vel.y > 0 && diag.shots[0].vel.x > 0, "대각선 아래");
  assert.equal(diag.sprite, "hero_aim_diagdown");
  assert.equal(shotsAt(["up"]).sprite, "hero_up", "공중에서 위로 겨눈 자세");
});

/** 전차 주포를 쏘는 액션 (game.json 의 tank_shell 을 쏘는 shoot 줄) */
const cannon = String(def.systems.find((x) => x.use === "shoot" && x.with?.tag === C.tank && x.with?.shot === "tank_shell")?.with?.action);

test("전차: 닿으면 타고, 포탄은 땅에 닿으면 터지며, 아래+점프로 내리면 그 자리에 장갑 그대로 남는다", () => {
  const d = stage(["", "  P  R"]);
  const rules = def.systems.find((x) => x.use === "rules")!.with!;
  let exitAt = -1;
  const policy = (s: State) => {
    if (s.scene !== "mission") return ["jump"];
    const t = entities(s).find((e) => has(e, C.tank));
    if (t && exitAt < 0 && s.tick > 120) exitAt = s.tick;
    if (exitAt > 0 && s.tick === exitAt + 1) return ["down"];
    if (exitAt > 0 && s.tick === exitAt + 2) return ["down", "jump"];
    return exitAt > 0 ? [] : ["right", ...(s.tick % 30 === 0 ? [cannon] : [])];
  };
  const r = runHeadless(d, systems, { seed: 1, maxTicks: 160, policy });
  assert.ok(r.events.some((e) => e.type === "mount"), "탄다");
  assert.ok(r.events.some((e) => e.type === "tankfire"), "포를 쏜다");
  const shell = r.events.find((e) => e.type === "tankfire")!;
  const after = runHeadless(d, systems, { seed: 1, maxTicks: shell.tick + 90, policy: (s) => (s.scene !== "mission" ? ["jump"] : ["right", ...(s.tick === shell.tick ? [cannon] : [])]) });
  assert.equal(entities(after.final).filter((e) => has(e, C.cannonball)).length, 0, "포탄은 떨어져 터지고 사라진다");
  const me = entities(r.final).find((e) => has(e, C.player))!;
  assert.ok(me && has(me, C.soldier), "내리면 병사로 돌아온다");
  const parked = entities(r.final).find((e) => has(e, C.vehicle))!;
  assert.ok(parked && Number(parked.components.vehicle?.hp) === Number(d.prefabs.tank.components?.tank?.hp), "전차는 장갑 그대로 남는다");
  assert.ok(Number(parked.components.vehicle?.cool) > 0 && Number(parked.components.vehicle?.cool) <= Number(rules.boardCoolTicks), "바로 다시 타지 않는다");
});

test("전차 포탄: 적을 맞히면 power 만큼 피해를 주고 그 자리에서 터진다", () => {
  const d = stage(["", "  PR   T"]);
  const power = Number(d.prefabs.tank_shell.components?.cannonball?.power);
  const hp = Number(d.prefabs.turret.components?.health?.hp);
  const policy = (s: State) => (s.scene !== "mission" ? ["jump"] : s.tick % 30 === 0 ? [cannon] : []);
  const r = runHeadless(tough(d), systems, { seed: 1, maxTicks: 60 * 8, policy });
  const hits = r.events.filter((e) => e.type === "strike");
  assert.ok(hits.length > 0, "포탄이 포탑을 맞힌다");
  if (hp > power) assert.ok(hits.length < hp, `한 발에 ${power} 피해: ${hits.length}발`);
  assert.ok(r.events.some((e) => e.type === "kill"), "포탑이 부서진다");
  assert.ok(hits.length <= Math.ceil(hp / power), `포탑 hp ${hp} 는 ${Math.ceil(hp / power)}발이면 부서진다 (${hits.length}발)`);
});

test("전차: 사격 버튼을 누르고 있으면 기관포가 이어 나간다 (낮은 적도 맞는다)", () => {
  const d = stage(["", "  PR      g"]);
  const r = runHeadless(tough(d), systems, { seed: 1, maxTicks: 60 * 4, policy: (s) => (s.scene !== "mission" ? ["jump"] : ["fire"]) });
  const mount = r.events.find((e) => e.type === "mount")!;
  assert.ok(mount, "탄다");
  assert.ok(r.events.filter((e) => e.type === "vulcan" && e.tick > mount.tick).length > 10, "누르고 있으면 계속 쏜다");
  assert.ok(r.events.some((e) => e.type === "down"), "숙인 병사도 기관포에 맞아 쓰러진다");
});

test("전차: 한 칸 높이 문·통로를 지나간다 (끼지 않는다)", () => {
  const d = stage(["", "    55555555", "  PR        "]);
  const r = runHeadless(d, systems, { seed: 1, maxTicks: 60 * 6, policy: (s) => (s.scene !== "mission" ? ["jump"] : ["right"]) });
  const tank = entities(r.final).find((e) => has(e, C.tank));
  assert.ok(tank && tank.pos.x > 13 * d.tilemap!.tileSize, `통로 끝까지 x=${tank?.pos.x}`);
});

test("공격 예고: 포탑은 쏠 때마다 windupTicks 앞서 붉게 번쩍이고, 예고 없이 쏘지 않는다", () => {
  const tele = def.systems.find((x) => x.use === "telegraph")!.with!;
  const lead = Number(def.systems.find((x) => x.use === "shoot" && x.with?.tag === C.turret)?.with?.windupTicks);
  const d = tough(stage(["  P    t"]));
  const red: number[] = [];
  const fired: number[] = [];
  const seen = new Set<number>();
  runHeadless(d, systems, {
    seed: 1,
    maxTicks: 60 * 15,
    policy: (s) => {
      const all = entities(s);
      if (all.some((e) => has(e, C.turret) && Number(e.components.flash?.ticks) > 0 && e.components.flash?.color === tele.color)) red.push(s.tick);
      const fresh = all.filter((e) => e.prefab === "shell" && !seen.has(e.id));
      for (const e of fresh) seen.add(e.id);
      if (fresh.length) fired.push(s.tick);
      return s.scene !== "mission" ? ["jump"] : [];
    },
  });
  assert.ok(fired.length >= 2, `포탑이 쏜다 (${fired.length})`);
  for (const t of fired) assert.ok(red.includes(t - lead), `틱 ${t} 의 사격 ${lead}틱 앞에 예고가 있다`);
  const starts = red.filter((t) => !red.includes(t - 1));
  for (const w of starts) assert.ok(fired.includes(w + lead), `틱 ${w} 의 예고 뒤에 쏜다`);
});

test("타격감: 맞은 적은 하얗게 번쩍이고, 쓰러뜨리면 그 자리에 +점수가 떠오른다", () => {
  const d = stage(["  P    t"]);
  const rules = def.systems.find((x) => x.use === "rules")!.with!;
  let white = false;
  let pop = "";
  runHeadless(d, systems, {
    seed: 1,
    maxTicks: 60 * 6,
    policy: (s) => {
      for (const e of entities(s)) {
        if (has(e, C.turret) && Number(e.components.flash?.ticks) > 0 && e.components.flash?.color === rules.hitFlashColor) white = true;
        if (e.prefab === rules.scorePop) pop = String(e.components.label?.text);
      }
      return s.scene !== "mission" ? ["jump"] : s.tick % 2 ? ["fire"] : [];
    },
  });
  assert.ok(white, "맞으면 하얗게");
  assert.equal(pop, String(rules.scoreText).replace("{n}", String(rules.killScore)));
});

test("전차: 뒤가 벽이면 앞으로 내린다 (벽 속에 생기지 않는다)", () => {
  const d = stage(["", "5", "5", "5 R P"]);
  d.tilemap!.rows = d.tilemap!.rows.map((r, i, all) => (i === all.length - 3 ? r : r.replace("P", " ")));
  let out = -1;
  const policy = (s: State) => {
    if (s.scene !== "mission") return ["jump"];
    const tank = entities(s).find((e) => has(e, C.tank));
    if (tank && out < 0) out = s.tick + 30;
    if (s.tick === out) return ["down"];
    if (s.tick === out + 1) return ["down", "jump"];
    if (s.tick >= out - 8 && s.tick <= out - 5) return ["right"]; // 벽을 등지게 돌아선다
    return out < 0 || s.tick < out - 10 ? ["left"] : [];
  };
  const r = runHeadless(d, systems, { seed: 1, maxTicks: 160, policy });
  assert.equal(r.events.filter((e) => e.type === "mount").length, 1);
  const me = entities(r.final).find((e) => has(e, C.soldier))!;
  const wallRight = d.tilemap!.tileSize;
  assert.ok(me && me.pos.x - me.collider.w / 2 >= wallRight, `벽 밖 x=${me?.pos.x}`);
  assert.ok(me.onGround && me.pos.y > 300, `땅 위 y=${me.pos.y}`);
});

test("전차: 장갑은 맞을 때마다 하나씩, 다 깨지면 터지고 병사가 목숨을 잃지 않고 무적으로 튕겨 나온다", () => {
  const d = tough(stage(["", "  R    g g g"]));
  d.tilemap!.rows = d.tilemap!.rows.map((r) => r.replace("P", " "));
  const at = d.tilemap!.rows.findIndex((r) => r.includes("R"));
  d.tilemap!.rows[at] = d.tilemap!.rows[at].replace("R ", "RP");
  const r = runHeadless(d, systems, { seed: 2, maxTicks: 60 * 60, policy: (s) => (s.scene !== "mission" ? ["jump"] : []) });
  assert.ok(r.events.some((e) => e.type === "mount"), "탄다");
  const down = r.events.find((e) => e.type === "tankdown");
  assert.ok(down, "가만히 있으면 장갑이 다 깨진다");
  const armor = Number(d.prefabs.tank.components?.tank?.hp);
  const seen = new Set<number>();
  runHeadless(d, systems, { seed: 2, maxTicks: down.tick, policy: (s) => { for (const e of entities(s)) if (has(e, C.tank)) seen.add(Number(e.components.tank?.hp)); return s.scene !== "mission" ? ["jump"] : []; } });
  assert.deepEqual([...seen].sort((x, y) => y - x), Array.from({ length: armor }, (_, i) => armor - i), "장갑은 맞을 때마다 하나씩 준다");
  assert.ok(!r.events.some((e) => e.type === "die" && e.tick <= down.tick), "전차에 타는 동안은 쓰러지지 않는다");
  const st = runHeadless(d, systems, { seed: 2, maxTicks: down.tick + 2, policy: (s) => (s.scene !== "mission" ? ["jump"] : []) }).final;
  const me = entities(st).find((e) => has(e, C.player))!;
  assert.ok(me && has(me, C.soldier) && Number(me.components.life?.safe) > 0, "병사가 무적으로 나온다");
  assert.equal(st.vars.lives, 99, "목숨은 그대로");
});

test("기관총: 쏘면서 위를 누르면 탄이 앞에서 위로 부채꼴로 쓸려 나간다 (권총은 바로 위)", () => {
  const d = stage(["  P H"]);
  let picked = -1;
  const dirs = new Set<number>();
  runHeadless(d, systems, {
    seed: 1,
    maxTicks: 60 * 4,
    policy: (s) => {
      if (s.scene !== "mission") return ["jump"];
      for (const e of entities(s)) if (has(e, C.shot) && e.vel.x > 0) dirs.add(Math.round(angleOf(e.vel.x, e.vel.y) / 10) * 10);
      if (picked < 0 && vars(s).ammo > 0) picked = s.tick;
      if (picked < 0) return ["right"];
      return s.tick < picked + 30 ? ["fire"] : ["fire", "up"];
    },
  });
  const between = [...dirs].filter((a) => a < -10 && a > -80);
  assert.ok(between.length >= 2, `앞과 위 사이 방향의 탄 ${[...dirs].sort((x, y) => x - y)}`);
});

test("기관총: H 를 먹으면 탄약 heavyAmmo 발, 쏠 때마다 하나씩 준다", () => {
  const d = stage(["  P H"]);
  const policy = press(() => ["right"]);
  const r = runHeadless(d, systems, { seed: 1, maxTicks: 60 * 10, policy });
  const ammo = Number(def.systems.find((x) => x.use === "rules")?.with?.heavyAmmo);
  const pick = r.events.find((e) => e.type === "powerup")!;
  const at = (n: number) => vars(runHeadless(d, systems, { seed: 1, maxTicks: n, policy })).ammo;
  assert.equal(at(pick.tick + 1), ammo, "먹은 틱에 탄약이 찬다");
  const later = pick.tick + 120;
  const fired = r.events.filter((e) => e.type === "burst" && e.tick > pick.tick && e.tick <= later).length;
  assert.ok(fired > 0);
  assert.equal(at(later + 1), ammo - fired, "쏜 만큼 줄어든다");
});

test("권총: 꾹 누르고 있어도 한 발, 기관총이 없을 때 연사되지 않는다", () => {
  const start = (s: State) => (s.scene !== "mission" ? ["jump"] : ["fire"]);
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 3, policy: start });
  assert.equal(r.events.filter((e) => e.type === "fire").length, 1);
});

test("사격 자세: 쏜 직후 반동 그림, 위를 누르면 위로 겨눈 그림", () => {
  const hero = (st: State) => entities(st).find((e) => has(e, C.player))!;
  const shootAt = (keys: string[]) =>
    runHeadless(def, systems, { seed: 1, maxTicks: 40, policy: (s) => (s.scene !== "mission" ? ["jump"] : s.tick % 2 ? keys : keys.filter((k) => k !== "fire")) }).final;
  const p = def.systems.find((x) => x.use === "pose")!.with!;
  assert.equal(hero(shootAt(["fire"])).sprite, p.shoot);
  assert.equal(hero(shootAt(["up"])).sprite, p.up);
});

test("숙이기: ↓ 를 누르면 멈춰서 몸이 낮아지고(발은 그대로) 숙인 그림, 떼면 원래 높이", () => {
  const me = (st: State) => entities(st).find((e) => has(e, C.player))!;
  const go = (n: number, keys: string[]) => runHeadless(def, systems, { seed: 1, maxTicks: n, policy: (s) => (s.scene !== "mission" ? ["jump"] : keys) }).final;
  const stand = me(go(60, []));
  const duck = me(go(60, ["down", "right"]));
  const duckH = Number(def.systems.find((x) => x.use === "crouch")?.with?.duckHeight);
  assert.equal(duck.collider.h, duckH);
  assert.ok(Math.abs(duck.pos.y + duck.collider.h / 2 - (stand.pos.y + stand.collider.h / 2)) < 1e-6, "발 위치 그대로");
  assert.equal(duck.vel.x, 0, "숙이면 멈춘다");
  assert.equal(duck.sprite, def.systems.find((x) => x.use === "pose")!.with!.duck);
});

test("대각선 사격: ↑ 와 → 를 함께 누르고 쏘면 오른쪽 위 45° 로 나간다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 40, policy: (s) => (s.scene !== "mission" ? ["jump"] : s.tick % 2 ? ["up", "right", "fire"] : ["up", "right"]) });
  const shots = entities(r.final).filter((e) => has(e, C.shot));
  assert.ok(shots.length > 0 && shots.every((b) => b.vel.x > 0 && Math.abs(b.vel.x + b.vel.y) < 1e-6), "모두 오른쪽 위 45°");
});

test("숙인 채 ↑ 를 눌러도 위로 쏘지 않고 앞으로 낮게 쏜다", () => {
  // 출격 직후 떨어지는 동안은 숙일 수 없으니 착지해 숙인 뒤(30틱)부터, 첫 적 수류탄이 오기 전(50틱)까지 쏜다
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 52, policy: (s) => (s.scene !== "mission" ? ["jump"] : s.tick > 30 && s.tick % 2 ? ["down", "up", "fire"] : ["down", "up"]) });
  const shots = entities(r.final).filter((e) => has(e, C.shot));
  assert.ok(shots.length > 0 && shots.every((b) => b.vel.y === 0 && b.vel.x !== 0), "모두 수평");
});


test("쓰러짐: 병사는 폭발 대신 뒤로 넘어간 잔해를 남기고, 잔해는 깜빡이다 사라진다", () => {
  const d = stage(["  P     g"]);
  const corpses = (st: State) => entities(st).filter((e) => has(e, C.wreck));
  const policy = press(() => []);
  const r = runHeadless(d, systems, { seed: 1, maxTicks: 60 * 20, policy });
  const down = r.events.find((e) => e.type === "down")!;
  assert.ok(down, "병사를 쏴 쓰러뜨린다");
  const at = (t: number) => runHeadless(d, systems, { seed: 1, maxTicks: t, policy }).final;
  assert.equal(corpses(at(down.tick + 2)).length, 1, "잔해가 생긴다");
  assert.ok(!r.events.some((e) => e.type === "kill"), "병사는 폭발(kill) 하지 않는다");
  const fuse = Number(def.prefabs.grunt_corpse.components?.fuse?.ticks);
  const late = corpses(at(down.tick + fuse - 10))[0];
  assert.ok(late && Number(late.components.blink?.ticks) > 0, "사라지기 전에 깜빡인다");
  assert.equal(corpses(at(down.tick + fuse + 5)).length, 0, "그리고 사라진다");
});

test("기관총: 다 쓰면 정확히 heavyAmmo 발을 쏜 뒤 권총으로 돌아간다", () => {
  const ammo = Number(def.systems.find((x) => x.use === "rules")?.with?.heavyAmmo);
  const r = runHeadless(stage(["  P H"]), systems, { seed: 1, maxTicks: 60 * 30, policy: press(() => ["right"]) });
  const pick = r.events.filter((e) => e.type === "powerup");
  assert.equal(pick.length, 1, "H 를 한 번 먹는다");
  const bursts = r.events.filter((e) => e.type === "burst");
  assert.equal(bursts.length, ammo, "기관총은 탄약 수만큼만 쏜다");
  const last = bursts[bursts.length - 1].tick;
  assert.ok(!r.events.some((e) => e.type === "fire" && e.tick > pick[0].tick && e.tick <= last), "탄이 남아 있는 동안 권총은 쉰다");
  assert.ok(r.events.some((e) => e.type === "fire" && e.tick > last), "탄약을 다 쓰면 권총(fire)으로 돌아간다");
});

test("부채꼴(F): 먹으면 기관총은 끝나고 spreadAmmo 번 3갈래로 쏜 뒤 권총으로 돌아간다", () => {
  const shots = Number(def.systems.find((x) => x.use === "rules")?.with?.spreadAmmo);
  const r = runHeadless(stage(["  P H F"]), systems, { seed: 1, maxTicks: 60 * 30, policy: press(() => ["right"]) });
  const pick = r.events.find((e) => e.type === "spreadup")!;
  assert.ok(pick && r.events.some((e) => e.type === "burst" && e.tick < pick.tick), "기관총을 쏘다가 F 를 먹는다");
  assert.ok(!r.events.some((e) => e.type === "burst" && e.tick > pick.tick), "F 를 먹으면 기관총은 더 쏘지 않는다");
  const fans = r.events.filter((e) => e.type === "fan");
  assert.equal(fans.length, shots, "부채꼴은 탄약 수만큼만 쏜다");
  const last = fans[fans.length - 1].tick;
  assert.ok(!r.events.some((e) => e.type === "fire" && e.tick > pick.tick && e.tick <= last), "탄이 남아 있는 동안 권총은 쉰다");
  assert.ok(r.events.some((e) => e.type === "fire" && e.tick > last), "탄을 다 쓰면 권총(fire)으로 돌아간다");
});

test("병사: 깨기 전엔 서 있다가, 플레이어 쪽으로 달려와 멈춰 서서·숙여서 쏜다 (숙이면 낮아진다)", () => {
  const d = stage(["  P      g"]);
  const seen = new Map<string, number>();
  const feet = new Set<number>();
  const policy = (s: State) => {
    for (const e of entities(s))
      if (has(e, C.trooper)) {
        seen.set(String(e.components.fsm?.state), e.collider.h);
        if (s.tick > 30) feet.add(Math.round(e.pos.y + e.collider.h / 2));
      }
    return s.scene !== "mission" ? ["jump"] : [];
  };
  const r = runHeadless(d, systems, { seed: 3, maxTicks: 60 * 20, policy });
  for (const st of ["wait", "run", "aim", "duck"]) assert.ok(seen.has(st), `상태 ${st} (본 것: ${[...seen.keys()]})`);
  const t = def.systems.find((x) => x.use === "trooper")!.with!;
  assert.equal(seen.get("duck"), t.duckHeight);
  assert.ok(r.events.some((e) => e.type === "die"), "가만히 있으면 병사 탄에 맞는다");
  assert.ok(feet.size === 1, `평지에서 병사는 뛰지 않는다 (멈췄다 다시 달릴 때 막힌 것으로 보지 않게): 발 높이 ${[...feet]}`);
});

test("비행 로봇은 머리 위로 따라와 폭탄을 떨어뜨리고, 보너스 운반기는 위로 쏴 부수면 아이템을 남긴다", () => {
  const bombs = runHeadless(stage(["", "        f", "", "", "  P"]), systems, { seed: 1, maxTicks: 60 * 6, policy: press(() => []) });
  assert.ok(bombs.events.some((e) => e.type === "blast"), "폭탄이 떨어져 터진다");
  const d = stage(["", "", "      c", "", "  P"]);
  let items = 0;
  const policy = (s: State) => {
    items = Math.max(items, entities(s).filter((e) => has(e, C.heavy) || has(e, C.fan) || has(e, C.medkit)).length);
    return press(() => ["up"])(s);
  };
  const r = runHeadless(d, systems, { seed: 1, maxTicks: 60 * 10, policy });
  assert.ok(r.events.some((e) => e.type === "kill"), "운반기를 부순다");
  assert.equal(items, 1, "아이템이 하나 떨어진다");
});

test("보너스 운반기: 못 맞히고 지나가면 화면 왼쪽 밖에서 사라진다", () => {
  const d = stage(["", "", "                               c", "", "                         P"]);
  const carriers = (n: number) => entities(runHeadless(d, systems, { seed: 1, maxTicks: n, policy: (s) => (s.scene !== "mission" ? ["jump"] : []) }).final).filter((e) => has(e, C.carrier)).length;
  assert.equal(carriers(60), 1);
  assert.equal(carriers(60 * 20), 0);
});
