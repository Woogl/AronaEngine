// 게임 계약 + 요청 규칙 (문장마다 test 하나)
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHeadless } from "../../../engine/sim/headless.ts";
import { gameContract } from "../../../engine/test/contract.ts";
import { scenario } from "../../../engine/test/scenario.ts";
import { fieldOf } from "../../../engine/sim/components.ts";
import { entitiesWith } from "../../../engine/sim/ecs.ts";
import type { Entity, GameDef, State } from "../../../engine/sim/types.ts";
import { C, F, V } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems, bots } = game;

gameContract(game, { bot: "brawler" });

const hero = (s: State) => entitiesWith(s, C.hero)[0];
const foes = (s: State) => entitiesWith(s, C.foe);
const st = (e: Entity | undefined) => (e ? String(fieldOf(e.components, F.fsm.state)) : "");
const hp = (e: Entity | undefined) => Number(e ? fieldOf(e.components, F.fighter.hp) : NaN);

/** 시험장: stage1 에 주인공(x 300)과 적들을 바로 세운 정의. 구역 잠금 없이 싸움만 본다 */
function arena(extra: { prefab: string; x: number; y?: number; facing?: number }[], zones: { x: number; waves: string[][] }[] = []): GameDef {
  const stage1 = def.scenes?.stage1;
  assert.ok(stage1);
  const initial = [
    { prefab: "camrig", pos: { x: 480, y: 270 } },
    { prefab: "hero", pos: { x: 300, y: 450 }, facing: 1 },
    ...extra.map((e) => ({ prefab: e.prefab, pos: { x: e.x, y: e.y ?? 450 }, facing: e.facing ?? -1 })),
  ];
  const systemsWith = (def.systems ?? []).map((s) => (s.use === "stage" ? { ...s, with: { ...s.with, zones: { stage1: zones } } } : s));
  return { ...def, startScene: "stage1", systems: systemsWith, scenes: { ...def.scenes, stage1: { ...stage1, initial } } };
}
const start = (d: GameDef) => scenario({ def: d, systems }).wait(2);

test("시작 화면에서 start 를 누르면 1스테이지에서 주인공이 오른쪽으로 걷는다", () => {
  const s = scenario(game).wait(25).hold("start", 2).wait(5);
  assert.equal(s.state.scene, "stage1");
  const x0 = hero(s.state).pos.x;
  s.hold("right", 40);
  assert.ok(hero(s.state).pos.x > x0 + 60, `x ${x0} → ${hero(s.state).pos.x}`);
});

test("펀치를 이어 누르면 잽·잽·어퍼 3연타가 되고 마지막 어퍼가 적을 쓰러뜨린다", () => {
  const s = start(arena([{ prefab: "goblin", x: 370 }]));
  const seen: string[] = [];
  for (let i = 0; i < 60; i++) {
    s.hold(i % 6 === 0 ? "attack" : [], 1);
    const now = st(hero(s.state));
    if (seen[seen.length - 1] !== now) seen.push(now);
  }
  assert.deepEqual(seen.filter((x) => ["jab1", "jab2", "upper"].includes(x)).slice(0, 3), ["jab1", "jab2", "upper"]);
  assert.ok(s.events.some((e) => e.type === "smash"), "어퍼로 쓰러뜨림");
});

/** brawl 시스템 수치를 바꾼 정의 (규칙 하나만 보려고 다른 효과를 끈다) */
function tuned(d: GameDef, change: (w: Record<string, unknown>) => Record<string, unknown>): GameDef {
  return { ...d, systems: (d.systems ?? []).map((s) => (s.use === "brawl" ? { ...s, with: change({ ...s.with }) } : s)) };
}
/** 고블린 예비동작 중에 key 를 한 번 누르고, 고블린이 치는 동안 주인공 상태들과 끝난 뒤 체력 */
function dodgeTest(d: GameDef, key: string | undefined) {
  const s = start(d);
  s.within(200, (state) => st(foes(state)[0]) === "windup", "고블린이 예비동작을 한다");
  s.wait(14).hold(key ? key : [], 1); // 예비동작이 끝나기 조금 전에 눌러 고블린의 타격 틱이 그 동작 안에 들게
  const during = new Set<string>();
  for (let i = 0; i < 60; i++) {
    s.wait(1);
    if (st(foes(s.state)[0]) === "strike") during.add(st(hero(s.state)));
  }
  return { during, hp: hp(hero(s.state)) };
}

test("점프킥은 적을 쓰러뜨린다", () => {
  const s = start(arena([{ prefab: "goblin", x: 380 }]));
  s.hold("kick", 1).wait(30);
  assert.ok(s.events.some((e) => e.type === "smash"), "킥으로 쓰러뜨림");
});

test("점프킥·구르기 중에는 바로 앞 적의 공격을 맞지 않는다", () => {
  // 제자리에서 (나가지 않고) 상대를 맞히지 않는 킥·구르기로, 고블린의 타격 틱에 주인공이 그 상태로 타격 상자 안에 있게 한다
  const still = tuned(arena([{ prefab: "goblin", x: 360 }]), (w) => {
    const moves = w.moves as Record<string, Record<string, unknown>>;
    return { ...w, rollSpeed: 0, moves: { ...moves, hero_kick: { ...moves.hero_kick, step: 0, reach: [500, 501] } } };
  });
  const open = dodgeTest(still, undefined);
  assert.ok(open.hp < 100, `가만히 있으면 맞는다 (hp ${open.hp})`);
  for (const key of ["kick", "roll"]) {
    const r = dodgeTest(still, key);
    assert.ok(r.during.has(key), `고블린이 치는 동안 ${key} 중 (${[...r.during]})`);
    assert.equal(r.hp, 100, `${key} 중에는 맞지 않는다`);
  }
});

test("회전 공격은 체력을 조금 쓰고 양옆의 적을 모두 쓰러뜨린다", () => {
  const s = start(arena([{ prefab: "goblin", x: 360 }, { prefab: "goblin", x: 240, facing: 1 }]));
  s.hold("special", 1).wait(40);
  assert.ok(hp(hero(s.state)) < 100, "체력을 쓴다");
  const smashed = new Set(s.events.filter((e) => e.type === "smash").map((e) => e.a));
  assert.equal(smashed.size, 2);
});

test("구역에 들어가면 화면이 잠기고 웨이브를 모두 쓰러뜨리면 풀리며 GO 가 뜬다", () => {
  const s = start(arena([], [{ x: 500, waves: [["goblin"]] }]));
  s.within(200, (state) => state.vars[V.locked] === true, "구역에서 잠근다", "right");
  assert.equal(foes(s.state).length, 1);
  for (let i = 0; i < 300 && s.state.vars[V.locked]; i++) {
    const f = foes(s.state)[0], h = hero(s.state);
    const toward = f && f.pos.x < h.pos.x ? "left" : "right";
    s.hold(f && Math.abs(f.pos.x - h.pos.x) > 90 ? toward : i % 2 ? "attack" : toward, 1).wait(4);
  }
  assert.equal(s.state.vars[V.locked], false, "고블린을 쓰러뜨리면 풀린다");
  assert.equal(s.state.vars[V.go], "GO ▶");
});

test("적은 동시에 두 명까지만 공격한다", () => {
  const four = [{ prefab: "goblin", x: 370 }, { prefab: "goblin", x: 230, facing: 1 }, { prefab: "goblin", x: 380, y: 470 }, { prefab: "goblin", x: 220, y: 430, facing: 1 }];
  const most = (d: GameDef) => {
    const s = start(d);
    let n = 0;
    for (let i = 0; i < 400; i++) n = Math.max(n, foes(s.wait(1).state).filter((f) => ["windup", "strike"].includes(st(f))).length);
    return n;
  };
  assert.equal(most(arena(four)), 2, "둘까지");
  assert.ok(most(tuned(arena(four), (w) => ({ ...w, maxAttackers: 4 }))) > 2, "제한을 풀면 더 많이 덤빈다 (대조군)");
});

test("체력이 0 이 되면 목숨을 하나 써서 일어나고, 목숨이 없으면 게임 오버다", () => {
  const weak = (lives: number): GameDef => {
    const d = arena([{ prefab: "brute", x: 380 }]);
    return { ...d, vars: { ...d.vars, lives }, prefabs: { ...d.prefabs, hero: { ...d.prefabs.hero, components: { ...d.prefabs.hero.components, fighter: { hp: 1, maxHp: 100, kind: "hero" } } } } };
  };
  const a = start(weak(2));
  a.within(600, (state) => state.vars[V.lives] === 1, "목숨을 하나 쓴다");
  assert.equal(hp(hero(a.state)), 100, "체력을 채운다");
  a.within(60, (state) => st(hero(state)) === "idle", "다시 일어난다");
  const b = start(weak(1));
  b.within(600, (state) => state.scene === "gameover", "게임 오버");
  assert.equal(def.scenes?.gameover?.result, "lost");
});

test("여섯 스테이지를 지나 성문의 악마 군주를 쓰러뜨리면 이긴다", () => {
  const wins = [1, 2, 4].filter((seed) => runHeadless(def, systems, { seed, maxTicks: 30000, policy: bots.brawler }).status === "won");
  assert.equal(wins.length, 3, "숙련 봇이 끝까지 깬다");
});

test("덩치를 쓰러뜨리면 붕대를 떨구고, 그 위를 지나면 체력이 찬다", () => {
  const d = arena([{ prefab: "brute", x: 370 }]);
  const pf = d.prefabs;
  const hurtHero = { ...pf.hero, components: { ...pf.hero.components, fighter: { hp: 50, maxHp: 100, kind: "hero" } } };
  const weakBrute = { ...pf.brute, components: { ...pf.brute.components, fighter: { hp: 1, maxHp: 1, kind: "brute" } } };
  const s = start({ ...d, prefabs: { ...pf, hero: hurtHero, brute: weakBrute } });
  s.hold("attack", 1).within(200, (state) => entitiesWith(state, C.pickup).length === 1, "붕대를 떨군다");
  assert.equal(hp(hero(s.state)), 50);
  s.within(200, (state) => entitiesWith(state, C.pickup).length === 0, "붕대를 줍는다", "right");
  assert.equal(hp(hero(s.state)), 85);
});

test("구역을 비우면 장갑이 놓이고, 주우면 힘이 올라 같은 주먹이 더 아프다", () => {
  const d = arena([], [{ x: 500, waves: [["goblin"]] }]);
  const zones = { stage1: [{ x: 500, waves: [["goblin"]], drop: "item_glove" }] };
  const withDrop: GameDef = { ...d, systems: (d.systems ?? []).map((x) => (x.use === "stage" ? { ...x, with: { ...x.with, zones } } : x)) };
  const t = start(withDrop);
  t.within(200, (state) => state.vars[V.locked] === true, "구역에서 잠근다", "right");
  for (let i = 0; i < 300 && t.state.vars[V.locked]; i++) {
    const f = foes(t.state)[0], h = hero(t.state);
    const toward = f && f.pos.x < h.pos.x ? "left" : "right";
    t.hold(f && Math.abs(f.pos.x - h.pos.x) > 90 ? toward : i % 2 ? "attack" : toward, 1).wait(4);
  }
  assert.equal(entitiesWith(t.state, C.pickup).length, 1, "장갑이 놓인다");
  const glove = entitiesWith(t.state, C.pickup)[0];
  for (let i = 0; i < 300 && entitiesWith(t.state, C.pickup).length; i++) {
    const h = hero(t.state);
    t.hold([...(Math.abs(glove.pos.x - h.pos.x) > 10 ? [glove.pos.x > h.pos.x ? "right" : "left"] : []), ...(Math.abs(glove.pos.y - h.pos.y) > 6 ? [glove.pos.y > h.pos.y ? "down" : "up"] : [])], 1);
  }
  assert.equal(t.state.vars[V.power], 1, "힘 1");
  // 같은 잽의 피해: 힘 0 과 힘 1
  const jab = (power: number) => {
    const a = arena([{ prefab: "brute", x: 370 }]);
    const u = start({ ...a, vars: { ...a.vars, power } });
    u.hold("attack", 1).wait(10);
    return 100 - hp(foes(u.state)[0]) * (100 / Number(foes(u.state)[0].components.fighter.maxHp));
  };
  assert.ok(jab(1) > jab(0), `힘 1 의 잽이 더 아프다 (${jab(0)} → ${jab(1)})`);
});

test("저격수는 오래 조준한 뒤 쏘고, 그동안 줄을 바꾸면 피한다", () => {
  const stay = start(arena([{ prefab: "sniper", x: 700 }]));
  stay.within(300, (state) => st(foes(state)[0]) === "windup", "저격수가 조준한다");
  const aim = stay.fork();
  aim.within(80, (state) => st(foes(state)[0]) === "shoot", "조준이 끝나면 쏜다");
  assert.ok(aim.state.tick - stay.state.tick >= 50, "조준이 길다 (피할 틈)");
  stay.wait(90);
  assert.ok(hp(hero(stay.state)) < 100, "가만히 있으면 맞는다");
  const dodge = start(arena([{ prefab: "sniper", x: 700 }]));
  dodge.within(300, (state) => st(foes(state)[0]) === "windup", "저격수가 조준한다");
  dodge.hold("up", 20).wait(70);
  assert.ok(dodge.events.some((e) => e.type === "shot"), "저격수가 쐈다");
  assert.equal(hp(hero(dodge.state)), 100, "줄을 바꾸면 피한다");
});

test("총잡이는 한 번 쏠 때 두 발을 쏜다", () => {
  const s = start(arena([{ prefab: "gunner", x: 600 }]));
  s.within(300, (state) => st(foes(state)[0]) === "shoot", "총잡이가 쏜다");
  s.wait(30);
  assert.equal(s.events.filter((e) => e.type === "shot").length, 2);
});

test("악마 군주는 세 번째 공격마다 돌진하고, 체력이 2/3 아래로 처음 내려가면 부하를 한 번 부른다", () => {
  const s = start(arena([{ prefab: "boss", x: 700 }]));
  s.within(600, (state, ev) => ev.some((e) => e.type === "charge"), "세 번째 공격은 돌진");
  const boss = () => foes(s.state).find((f) => f.components.boss);
  assert.equal(Number(boss()?.components.boss.count), 3, "돌진은 세 번째 공격");
  const d = arena([{ prefab: "boss", x: 700 }]);
  const pf = d.prefabs;
  const hurtBoss = { ...pf.boss, components: { ...pf.boss.components, fighter: { hp: 270, maxHp: 420, kind: "boss", armor: 1 } } };
  const t = start({ ...d, prefabs: { ...pf, boss: hurtBoss } }).wait(60);
  assert.equal(t.events.filter((e) => e.type === "summon").length, 1, "2/3 아래면 한 번 부른다");
  assert.ok(foes(t.state).length > 1, "부하가 나온다");
});

test("쓰러진 총잡이가 떨군 권총을 주우면 여덟 발을 공격 버튼으로 쏘고, 다 쏘면 맨손이 된다", () => {
  const d = arena([{ prefab: "gunner", x: 370 }]);
  const pf = d.prefabs;
  const weak = { ...pf.gunner, components: { ...pf.gunner.components, fighter: { hp: 1, maxHp: 1, kind: "gunner" } } };
  const sure = (d.systems ?? []).map((x) => (x.use === "rules" ? { ...x, with: { ...x.with, drops: { gunner: [{ prefab: "item_pistol", chance: 1 }] } } } : x));
  const s = start({ ...d, systems: sure, prefabs: { ...pf, gunner: weak } });
  s.hold("attack", 1).within(200, (state) => entitiesWith(state, C.pickup).length === 1, "권총을 떨군다");
  s.within(200, (state) => String(fieldOf(hero(state)?.components ?? {}, F.hero.weapon)) === "pistol", "권총을 줍는다", "right");
  assert.equal(Number(fieldOf(hero(s.state).components, F.hero.ammo)), 8);
  assert.equal(s.state.vars[V.weaponText], "권총 ×8");
  const id = hero(s.state).id;
  const from = s.events.length;
  for (let i = 0; i < 8; i++) s.hold("attack", 1).wait(25);
  assert.equal(s.events.slice(from).filter((e) => e.type === "shot" && e.a === id).length, 8, "여덟 발");
  assert.equal(String(fieldOf(hero(s.state).components, F.hero.weapon)), "", "다 쏘면 맨손");
  s.hold("attack", 1).wait(25);
  assert.equal(s.events.slice(from).filter((e) => e.type === "shot" && e.a === id).length, 8, "맨손이면 쏘지 않는다");
});

test("주인공이 쏜 총알은 주먹이 닿지 않는 먼 적을 맞힌다", () => {
  const far = arena([{ prefab: "goblin", x: 800 }]);
  const armed = { ...far.prefabs.hero, components: { ...far.prefabs.hero.components, hero: { weapon: "pistol", ammo: 2 } } };
  const t = start({ ...far, prefabs: { ...far.prefabs, hero: armed } });
  const goblin = foes(t.state)[0].id;
  t.hold("attack", 1).wait(40);
  assert.ok(t.events.some((e) => e.type === "hit" && e.b === goblin), "총알이 고블린을 맞힌다");
});

test("마지막 발을 쏘다 맞아도 빈 총이 손에 남지 않는다", () => {
  const d = arena([{ prefab: "goblin", x: 360 }]);
  const armed = { ...d.prefabs.hero, components: { ...d.prefabs.hero.components, hero: { weapon: "pistol", ammo: 1 } } };
  const s = start({ ...d, prefabs: { ...d.prefabs, hero: armed } });
  s.hold("attack", 1).wait(1);
  assert.equal(st(hero(s.state)), "fire_pistol", "마지막 발을 쏜다");
  assert.equal(String(fieldOf(hero(s.state).components, F.hero.weapon)), "", "쏘는 순간 총을 버린다");
});

test("무기를 든 채 쓰러지면 남은 총알과 함께 무기를 떨군다", () => {
  const d = arena([{ prefab: "brute", x: 380 }]);
  const armed = { ...d.prefabs.hero, components: { ...d.prefabs.hero.components, hero: { weapon: "rifle", ammo: 3 } } };
  const s = start({ ...d, prefabs: { ...d.prefabs, hero: armed } });
  s.within(400, (state) => st(hero(state)) === "down", "덩치에게 쓰러진다");
  assert.equal(String(fieldOf(hero(s.state).components, F.hero.weapon)), "");
  const item = entitiesWith(s.state, C.pickup)[0];
  assert.equal(String(fieldOf(item.components, F.pickup.weapon)), "rifle");
  assert.equal(Number(fieldOf(item.components, F.pickup.ammo)), 3);
});

test("빨간 덩치(엘리트)는 슈퍼 아머라 점프킥·어퍼를 맞아도 넘어지지 않고 내려찍기를 이어 가며, 체력이 0 일 때만 쓰러진다", () => {
  const d = arena([{ prefab: "brute", x: 380 }]);
  // 대조군: 슈퍼 아머 전의 덩치 (armor 만, 움찔하지는 않지만 킥·어퍼에 넘어진다)
  const old = { ...d.prefabs.brute, components: { ...d.prefabs.brute.components, fighter: { hp: 90, maxHp: 90, kind: "brute", armor: 1 } } };
  const kick = (def: GameDef) => start(def).hold("kick", 1).wait(30);
  const upper = (def: GameDef) => {
    const s = start(def);
    for (let i = 0; i < 40; i++) s.hold(i % 6 === 0 ? "attack" : [], 1);
    return s;
  };
  for (const [name, hit] of [["킥", kick], ["어퍼", upper]] as const) {
    const s = hit(d);
    assert.ok(s.events.some((e) => e.type === "hit"), `${name}이 맞는다`);
    assert.ok(!s.events.some((e) => e.type === "smash"), `${name}에 넘어지지 않는다`);
    assert.ok(hit({ ...d, prefabs: { ...d.prefabs, brute: old } }).events.some((e) => e.type === "smash"), `옛 덩치는 ${name}에 넘어진다 (대조군)`);
  }
  // 예비동작 중에 킥을 맞아도 내려찍기를 이어 간다
  const u = start(d);
  u.within(300, (state) => st(foes(state)[0]) === "windup", "덩치가 예비동작을 한다");
  const from = u.events.length;
  u.hold("kick", 1);
  u.within(60, (state) => st(foes(state)[0]) === "strike", "맞아도 내려찍는다");
  assert.ok(u.events.slice(from).some((e) => e.type === "hit"), "예비동작 중에 킥이 맞았다");
  // 체력이 0 이 되면 쓰러진다
  const weak = { ...d.prefabs.brute, components: { ...d.prefabs.brute.components, fighter: { hp: 1, maxHp: 90, kind: "brute", superArmor: 1 } } };
  start({ ...d, prefabs: { ...d.prefabs, brute: weak } }).hold("attack", 1).within(30, (state) => st(foes(state)[0]) === "down", "체력이 0 이면 쓰러진다");
});

test("목숨을 써서 일어날 때의 폭발은 주변 적을 쓰러뜨리지만 엘리트 덩치는 버틴다", () => {
  const d = arena([{ prefab: "brute", x: 400 }, { prefab: "goblin", x: 230, facing: 1 }]);
  const pf = d.prefabs;
  const weakHero = { ...pf.hero, components: { ...pf.hero.components, fighter: { hp: 1, maxHp: 100, kind: "hero" } } };
  const s = start({ ...d, vars: { ...d.vars, lives: 2 }, prefabs: { ...pf, hero: weakHero } });
  s.within(600, (state, ev) => ev.some((e) => e.type === "revive"), "목숨을 써서 일어난다");
  s.wait(1);
  const kinds = (k: string) => foes(s.state).filter((f) => String(fieldOf(f.components, F.fighter.kind)) === k).map(st);
  assert.deepEqual(kinds("goblin"), ["down"], "고블린은 쓰러진다");
  assert.ok(!kinds("brute").includes("down"), `덩치는 버틴다 (${kinds("brute")})`);
});

test("임프를 쓰러뜨리면 늘 산탄총을 떨군다", () => {
  const d = arena([{ prefab: "imp", x: 370 }]);
  const weak = { ...d.prefabs.imp, components: { ...d.prefabs.imp.components, fighter: { hp: 1, maxHp: 1, kind: "imp" } } };
  for (const seed of [1, 2, 3]) {
    const s = scenario({ def: { ...d, prefabs: { ...d.prefabs, imp: weak } }, systems }, { seed }).wait(2);
    s.hold("attack", 1).within(200, (state) => entitiesWith(state, C.pickup).some((e) => String(fieldOf(e.components, F.pickup.weapon)) === "shotgun"), `산탄총을 떨군다 (시드 ${seed})`);
  }
});

test("초록 깡패는 잽에 움찔하지 않고 두 번 휘두르지만 점프킥에는 쓰러진다", () => {
  const d = arena([{ prefab: "thug", x: 370 }]);
  const jab = start(d).hold("attack", 1).wait(12);
  assert.ok(jab.events.some((e) => e.type === "hit"), "잽이 맞는다");
  assert.notEqual(st(foes(jab.state)[0]), "hurt", "잽에 움찔하지 않는다");
  assert.ok(start(d).hold("kick", 1).wait(30).events.some((e) => e.type === "smash"), "점프킥에 쓰러진다");
  // 한 번 휘두르는 동안 주인공을 두 번 친다
  const s = start(arena([{ prefab: "thug", x: 385 }]));
  s.within(300, (state) => st(foes(state)[0]) === "strike", "깡패가 휘두른다");
  const from = s.events.length;
  s.wait(45);
  assert.equal(s.events.slice(from).filter((e) => e.type === "ouch").length, 2, "가만히 있으면 두 번 맞는다");
});

test("빨간 돌진꾼은 멀리서 예비동작 뒤 달려와 주인공을 들이받아 쓰러뜨린다", () => {
  const s = start(arena([{ prefab: "ram", x: 760 }]));
  s.within(400, (state) => st(foes(state)[0]) === "rush", "돌진한다");
  const x0 = foes(s.state)[0].pos.x;
  s.within(60, (state) => st(hero(state)) === "down", "들이받혀 쓰러진다");
  assert.ok(x0 - foes(s.state)[0].pos.x > 100, `달려왔다 (${x0} → ${foes(s.state)[0].pos.x})`);
});

test("보라 날쌘돌이는 고블린보다 빨리 다가와 먼저 친다", () => {
  const first = (prefab: string) => {
    const s = start(arena([{ prefab, x: 700 }]));
    s.within(400, (state, ev) => ev.some((e) => e.type === "ouch"), `${prefab} 가 친다`);
    return s.state.tick;
  };
  assert.ok(first("skulk") < first("goblin"), "날쌘돌이가 더 빨리 친다");
});

/** 방향·버튼을 한 틱씩 차례로 누른다 (사이에 한 틱 쉰다) */
function keys(s: ReturnType<typeof start>, seq: string[]) {
  for (const k of seq) s.hold(k, 1).wait(1);
  return s;
}
/** n 틱 동안 주인공이 거친 상태들 */
function states(s: ReturnType<typeof start>, n: number) {
  const seen: string[] = [];
  for (let i = 0; i < n; i++) {
    s.wait(1);
    const now = st(hero(s.state));
    if (seen[seen.length - 1] !== now) seen.push(now);
  }
  return seen;
}

test("↓→ + 펀치는 기공파를 쏴 주먹이 닿지 않는 먼 적을 맞히고 기술 이름을 띄운다", () => {
  const s = start(arena([{ prefab: "goblin", x: 760 }]));
  keys(s, ["down", "right", "attack"]);
  assert.equal(st(hero(s.state)), "wave");
  assert.equal(s.state.vars[V.moveText], "기공파!");
  const goblin = foes(s.state)[0].id;
  s.within(60, (_, ev) => ev.some((e) => e.type === "hit" && e.b === goblin), "기공파가 먼 고블린을 맞힌다");
});

test("→→ + 펀치는 앞으로 달려 나가 치는 돌진 펀치, ↓↑ + 펀치는 쓰러뜨리는 승천 어퍼", () => {
  const dash = start(arena([{ prefab: "goblin", x: 560 }]));
  const x0 = hero(dash.state).pos.x;
  keys(dash, ["right", "right", "attack"]);
  assert.equal(st(hero(dash.state)), "dash");
  dash.wait(20);
  assert.ok(hero(dash.state).pos.x - x0 > 100, `달려 나간다 (${x0} → ${hero(dash.state).pos.x})`);
  assert.ok(dash.events.some((e) => e.type === "smash"), "돌진 펀치로 쓰러뜨림");
  const rise = start(arena([{ prefab: "goblin", x: 370 }]));
  keys(rise, ["down", "up", "attack"]);
  assert.equal(st(hero(rise.state)), "rising");
  rise.wait(20);
  assert.ok(rise.events.some((e) => e.type === "smash"), "승천 어퍼로 쓰러뜨림");
});

test("펀치가 방향보다 먼저면 커맨드가 아니다 (잽 중 펀치 뒤 ← 로 물러나도 백너클이 나가지 않는다)", () => {
  const s = start(arena([{ prefab: "goblin", x: 380 }]));
  s.hold("attack", 1).wait(5);
  keys(s, ["attack", "left"]);
  const seen = states(s, 30);
  assert.ok(!seen.includes("backfist"), `백너클이 아니다 (${seen})`);
  // 대조: ← 를 먼저 누르고 펀치면 백너클
  const b = start(arena([{ prefab: "goblin", x: 380 }]));
  b.hold("attack", 1).wait(5);
  keys(b, ["left", "attack"]);
  assert.equal(st(hero(b.state)), "backfist");
});

test("승천 어퍼는 체력을 쓰지 않는다", () => {
  const s = start(arena([]));
  const hp0 = hp(hero(s.state));
  keys(s, ["down", "up", "attack"]);
  assert.equal(st(hero(s.state)), "rising");
  assert.equal(hp(hero(s.state)), hp0);
});

const z = (e: Entity | undefined) => Number(e ? fieldOf(e.components, "height.z") : NaN);
/** 승천 어퍼로 고블린(체력 넉넉히)을 띄운 시나리오 */
function launched(change: (w: Record<string, unknown>) => Record<string, unknown> = (w) => w) {
  const d = tuned(arena([{ prefab: "goblin", x: 370 }]), change);
  const tough = { ...d.prefabs.goblin, components: { ...d.prefabs.goblin.components, fighter: { hp: 999, maxHp: 999, kind: "goblin" } } };
  const s = start({ ...d, prefabs: { ...d.prefabs, goblin: tough } });
  keys(s, ["down", "up", "attack"]);
  s.within(20, (state) => st(foes(state)[0]) === "air", "승천 어퍼에 뜬다");
  return s;
}

test("승천 어퍼에 맞은 적은 공중에 떠올랐다가 떨어져 땅에 닿으면 누운 자세로 쓰러졌다가 일어난다", () => {
  const s = launched();
  let top = 0;
  s.within(120, (state) => {
    top = Math.max(top, z(foes(state)[0]));
    return st(foes(state)[0]) === "land";
  }, "떨어져 쓰러진다");
  assert.ok(top > 80, `높이 뜬다 (${top})`);
  s.wait(1);
  const f = foes(s.state)[0];
  assert.equal(z(f), 0, "바닥에 눕는다");
  assert.equal(f.sprite, "goblin_land", "처음부터 누운 자세 그림 (서 있다 넘어지는 down 그림이 아니다)");
  s.within(200, (state) => st(foes(state)[0]) === "getup", "일어난다");
});

test("공중에서 쓰러뜨린 적은 누운 채로 사라진다 (dead 그림도 누운 자세)", () => {
  const d = arena([{ prefab: "goblin", x: 370 }]);
  const weak = { ...d.prefabs.goblin, components: { ...d.prefabs.goblin.components, fighter: { hp: 10, maxHp: 10, kind: "goblin" } } };
  const s = start({ ...d, prefabs: { ...d.prefabs, goblin: weak } });
  keys(s, ["down", "up", "attack"]);
  s.within(200, (state) => st(foes(state)[0]) === "dead", "쓰러진다");
  assert.equal(foes(s.state)[0].sprite, "goblin_land");
});

test("떠 있는 적을 치면 다시 떠오르고 (저글링), 맞을수록 빨리 떨어지며 몇 번 뒤로는 맞지 않는다", () => {
  const s = launched();
  const airHits = () => s.events.filter((e) => e.type === "hit").length;
  let hits = 0, lifts = 0, wasVz = 0, landed = false;
  for (let i = 0; i < 400 && !landed; i++) {
    s.hold(i % 5 === 0 ? "attack" : [], 1);
    const f = foes(s.state)[0], vz = Number(fieldOf(f.components, "height.vz"));
    if (st(f) === "air" && vz > 0 && wasVz <= 0) lifts += 1;
    wasVz = vz;
    if (st(f) === "air") hits = airHits();
    landed = st(f) === "land";
  }
  assert.ok(landed, "결국 떨어진다 (무한 저글링이 아니다)");
  assert.ok(lifts >= 2, `떠 있는 동안 맞아 다시 뜬다 (${lifts} 번)`);
  assert.ok(hits <= 1 + 5, `공중 타수는 한도까지만 (${hits})`);
});

test("떠 있는 적은 맞을수록 무겁게 떨어진다 (heavier 가 0 이면 같은 연타에 더 오래 뜬다)", () => {
  const airtime = (change: (w: Record<string, unknown>) => Record<string, unknown>) => {
    const s = launched(change);
    let n = 0;
    for (; n < 400 && st(foes(s.state)[0]) === "air"; n++) s.hold(n % 5 === 0 ? "attack" : [], 1);
    return n;
  };
  const air = (w: Record<string, unknown>) => w.air as Record<string, unknown>;
  assert.ok(airtime((w) => w) < airtime((w) => ({ ...w, air: { ...air(w), heavier: 0 } })), "맞은 수만큼 무거워진다");
});

test("방향 사이에 펀치를 끼우면 커맨드가 아니다 (→ 펀치 → 펀치는 잽 두 번)", () => {
  const s = start(arena([{ prefab: "goblin", x: 380 }]));
  keys(s, ["right", "attack", "right", "attack"]);
  const seen = states(s, 30);
  assert.ok(!seen.includes("dash") && !st(hero(s.state)).includes("dash"), `돌진하지 않는다 (${seen})`);
});

test("잽이 맞은 뒤 커맨드를 넣으면 캔슬로 이어지고, 치는 중 ← + 펀치는 돌아서서 등 뒤의 적을 친다", () => {
  const s = start(arena([{ prefab: "goblin", x: 380 }]));
  s.hold("attack", 1).wait(5); // 잽1 의 첫 타격 뒤
  keys(s, ["down", "right", "attack"]);
  assert.equal(st(hero(s.state)), "wave", "잽에서 기공파로 캔슬");
  // 등 뒤 (왼쪽) 적: 오른쪽으로 잽을 치다가 ← + 펀치
  const b = start(arena([{ prefab: "goblin", x: 230, facing: 1 }]));
  b.hold("attack", 1).wait(5);
  keys(b, ["left", "attack"]);
  assert.equal(st(hero(b.state)), "backfist");
  assert.equal(hero(b.state).facing, -1, "돌아선다");
  const goblin = foes(b.state)[0].id;
  b.within(20, (_, ev) => ev.some((e) => e.type === "hit" && e.b === goblin), "등 뒤 고블린을 친다");
});

test("점프킥 중 ↓ + 펀치는 낙하 찍기로 내려찍는다", () => {
  // 슈퍼 아머 덩치라 킥에 쓰러지지 않고 그대로 서 있어 낙하 찍기도 맞는다
  const s = start(arena([{ prefab: "brute", x: 420 }]));
  s.hold("kick", 1).wait(13);
  keys(s, ["down", "attack"]);
  s.within(20, (state) => st(hero(state)) === "dive", "킥의 타격 정지가 끝나면 낙하 찍기");
  const from = s.events.length;
  s.wait(20);
  assert.ok(s.events.slice(from).some((e) => e.type === "hit"), "낙하 찍기가 맞는다");
});

test("일시정지 키를 누르면 기술표 화면이 올라와 싸움이 멈추고, 다시 누르면 이어진다", () => {
  const s = start(arena([{ prefab: "goblin", x: 600 }]));
  s.hold("pause", 1).wait(1);
  assert.equal(s.state.scene, "pause");
  const before = JSON.stringify(foes(s.state).map((f) => f.pos));
  s.wait(30);
  assert.equal(JSON.stringify(foes(s.state).map((f) => f.pos)), before, "멈춰 있다");
  s.hold("pause", 1).wait(2);
  assert.equal(s.state.scene, "stage1");
});
