// 게임 계약 테스트: 공통 계약 + 런앤건 동작 (사격으로 처치·밟기·쓰러짐 연출·보스 연쇄 폭발·가만히 있으면 패배)
import assert from "node:assert/strict";
import { test } from "node:test";
import { has } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { C, vars } from "./components.gen.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;
const MAX = 60 * 240;
/** 출격한 뒤 오른쪽으로 달리며 깡충깡충 뛴다 (볼트봇을 밟는 장면) */
const hopRight = (s: State) => (s.scene !== "mission" ? ["jump"] : s.tick % 24 < 12 ? ["right", "jump"] : ["right"]);

/** 작은 무대: 맵 아래 두 줄(바닥)만 두고 위 다섯 줄을 rows 로 바꾼 사본 (그 기능만 따로 본다) */
const stage = (rows: string[]): GameDef => {
  const d = structuredClone(def);
  const w = d.tilemap!.rows[0].length;
  d.tilemap!.rows = [...rows.map((r) => r.padEnd(w)), ...d.tilemap!.rows.slice(-2)];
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

test("임무: 쏘며 끝까지 달려 기어헐크를 부수면 승리 화면 (헤비·구급상자·최고 기록)", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.commando });
  assert.equal(r.status, "won", `상태 ${r.status}, ${r.ticks}틱, 씬 ${r.final.scene}, 보스 피해 ${vars(r).bossDmg}`);
  assert.equal(r.final.scene, "victory");
  const boss = def.prefabs.boss.components?.health?.hp;
  assert.equal(vars(r).bossDmg, boss, "보스 피해 = 보스 hp");
  assert.ok(r.events.filter((e) => e.type === "kill" || e.type === "down").length >= 10, "적을 쓰러뜨린다 (포탑·보스 kill, 볼트봇 down)");
  // 보스는 바로 사라지지 않고 연쇄 폭발한 뒤(chain) 잔해가 다 타면(bossdown) 승리
  const firstChain = r.events.find((e) => e.type === "chain")!;
  const bossKill = r.events.filter((e) => e.type === "kill" && e.tick <= firstChain.tick).at(-1)!; // 연쇄 폭발 직전의 kill = 보스
  assert.equal(r.events.filter((e) => e.type === "bossdown").length, 1);
  assert.ok(firstChain.tick - bossKill.tick < Number(def.systems.find((x) => x.use === "rules")?.with?.chainEveryTicks) + 1, "보스를 부수자마자 연쇄 폭발");
  const chains = r.events.filter((e) => e.type === "chain" && e.tick > bossKill.tick).length;
  assert.ok(chains >= 5, `연쇄 폭발 ${chains}번`);
  assert.ok(r.events.some((e) => e.type === "bossdown"), "잔해가 다 탐");
  // 보스와 달린 포 (병사도 fsm 을 쓰니 보스 쪽만 센다)
  const start = entities(runHeadless(def, systems, { seed: 1, maxTicks: 120, policy: bots.commando }).final);
  const bossId = start.find((e) => has(e, C.boss))!.id;
  const bossSide = new Set([bossId, ...start.filter((e) => has(e, C.bossgun)).map((e) => e.id)]);
  const changes = r.events.filter((e) => e.type === "fsm" && e.a !== undefined && bossSide.has(e.a));
  const bossChanges = changes.filter((e) => e.a === bossId).map((e) => e.tick);
  assert.equal(bossChanges.length, 2, "보스 단계가 phase2·phase3 로 바뀐다");
  const perTick = bossChanges.map((t) => changes.filter((e) => e.tick === t).length);
  assert.deepEqual(perTick, [3, 3], "보스와 달린 포 두 개가 같은 틱에 같이 바뀐다");
  for (const type of ["powerup", "heal", "fire"]) assert.ok(r.events.some((e) => e.type === type), `${type} 이벤트`);
  assert.equal(vars(r).best, vars(r).score, "최고 기록 갱신");
});

test("밟기: 오른쪽으로 뛰어가기만 해도 적을 밟아 쓰러뜨린다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 20, policy: hopRight });
  const stomp = r.events.find((e) => e.type === "stomp");
  assert.ok(stomp, "밟기");
  assert.ok(r.events.some((e) => (e.type === "down" || e.type === "kill") && e.a === stomp.b && e.tick === stomp.tick), "밟힌 적이 그 틱에 쓰러진다");
});

test("가만히 있으면 맞기만 하고 이기지 못한다 (무적 시간 동안은 다시 맞지 않는다)", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.idle });
  assert.notEqual(r.status, "won");
  const hurts = r.events.filter((e) => e.type === "hurt").map((e) => e.tick);
  assert.ok(hurts.length >= 2 && vars(r).lives < 3, `피격 ${hurts.length}번, 목숨 ${vars(r).lives}`);
  const blink = Number(def.systems.find((x) => x.use === "hurt")?.with?.invulnTicks);
  for (let i = 1; i < hurts.length; i++) assert.ok(hurts[i] - hurts[i - 1] >= blink, `연속 피격 간격 ${hurts[i] - hurts[i - 1]}틱`);
});

test("기관총: H 를 먹으면 탄약 heavyAmmo 발, 쏠 때마다 하나씩 준다", () => {
  const d = stage(["", "", "", "", "  P H"]);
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
  const d = stage(["", "", "", "", "  P     g"]);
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
  const r = runHeadless(stage(["", "", "", "", "  P H"]), systems, { seed: 1, maxTicks: 60 * 30, policy: press(() => ["right"]) });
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
  const r = runHeadless(stage(["", "", "", "", "  P H F"]), systems, { seed: 1, maxTicks: 60 * 30, policy: press(() => ["right"]) });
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
  const d = stage(["", "", "", "", "  P      g"]);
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
  assert.ok(r.events.some((e) => e.type === "hurt"), "가만히 있으면 병사 탄에 맞는다");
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
