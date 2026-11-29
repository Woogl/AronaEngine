import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gameContract } from "../../engine/test/contract.ts";
import { scenario } from "../../engine/test/scenario.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import { core, entities } from "../../engine/sim/ecs.ts";
import { emits, system } from "../../engine/sim/params.ts";
import type { Entity, FrameAnimDef, State } from "../../engine/sim/types.ts";
import * as game from "./index.ts";
import { vars } from "./components.gen.ts";

const { bots, def, systems } = game;
const STAGES = ["level1", "level2", "level3", "level4", "level5", "level6", "boss"];
const MAX = 60 * 700; // 타이틀 + 스테이지 6개 (각 90초) + 보스 (120초) + 재시작 여유

gameContract(game, { bot: "jumper" });

test("레벨: 세 월드의 일곱 스테이지(마지막은 보스)를 지나 클리어 화면에 도착할 수 있다 (밟기·코인·최고 기록·진행 저장)", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.jumper });
  assert.equal(r.status, "won", `상태 ${r.status}, ${r.ticks}틱, 씬 ${r.final.scene}`);
  assert.equal(r.final.scene, "clear");
  assert.ok(vars(r).coins > 0, "코인을 모은다");
  assert.equal(vars(r).best, vars(r).coins, "최고 기록 갱신");
  assert.ok(r.events.some((e) => e.type === "stomp"), "적을 밟는다");
  assert.equal(r.events.filter((e) => e.type === "goal").length, 7, "깃발 일곱 번");
  assert.equal(r.events.filter((e) => e.type === "kingdown").length, 1, "그림자 소녀를 쓰러뜨린다");
  assert.equal(vars(r).progress, 7, "깬 스테이지 수가 남는다");
});

test("레벨: 점프 없이 달리기만 하면 목숨 3개를 모두 잃고 게임 오버", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.runner });
  assert.equal(r.status, "lost");
  assert.equal(r.final.scene, "gameover");
  assert.equal(vars(r).lives, 0);
  assert.equal(r.events.filter((e) => e.type === "respawn").length, 3, "사망 연출 3번");
});

test("레벨: 가만히 있으면 다가오는 적에게 당해 게임 오버", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.idle });
  assert.equal(r.status, "lost");
  assert.equal(r.final.scene, "gameover");
  assert.equal(r.events.filter((e) => e.type === "hurt").length, 3);
});

test("타이틀: 시작을 누르지 않으면 게임이 시작되지 않는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 600, policy: () => [] });
  assert.equal(r.status, "playing");
  assert.equal(r.final.scene, "title");
});

test("저장: 이전 최고 기록보다 낮으면 유지된다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.jumper, saved: { best: 99 } });
  assert.equal(vars(r).best, 99);
});

const find = (s: State, prefab: string): Entity | undefined => entities(s).find((e) => e.prefab === prefab);
const onTitle = (s: State) => s.scene === "title";

test("1스테이지 언덕: 오른쪽만 눌러도 경사를 오르내려 언덕을 넘고, 꼭대기 코인을 모은다", () => {
  let top = Infinity;
  let crossed = false;
  const r = runHeadless(def, systems, {
    seed: 1,
    maxTicks: 300,
    policy: (s) => {
      if (onTitle(s)) return ["jump"];
      if (crossed) return []; // 언덕을 넘은 뒤(적 등)는 이 테스트 밖
      const p = find(s, "player");
      assert.ok(p, `틱 ${s.tick}: 살아 있다`);
      if (p.pos.x > 11 * 32) return (crossed = true), [];
      if (p.pos.x > 4 * 32 && p.pos.x < 10 * 32) assert.equal(p.onGround, true, `틱 ${s.tick}: 언덕 위에서 땅에 붙어 있다 (x ${p.pos.x})`);
      top = Math.min(top, p.pos.y + p.collider.h / 2);
      return ["right"];
    },
  });
  assert.ok(crossed, "언덕을 넘었다");
  assert.equal(top, 7 * 32, "언덕 꼭대기에 올랐다");
  assert.ok(vars(r).coins >= 4, `꼭대기 코인 (${vars(r).coins})`);
});

test("1스테이지 발판: 벽돌 끝에서 기다렸다 타면 발판과 함께 가시 위를 지나 코인을 모은다", () => {
  let rode = 0;
  const r = runHeadless(def, systems, {
    seed: 1,
    maxTicks: 900,
    policy: (s) => {
      if (onTitle(s)) return ["jump"];
      const p = find(s, "player"), lift = find(s, "lift");
      assert.ok(p && lift, `틱 ${s.tick}: 플레이어와 발판이 있다`);
      const onLift = p.onGround && Math.abs(p.pos.y + p.collider.h / 2 - (lift.pos.y - lift.collider.h / 2)) < 0.01;
      if (onLift) return rode++, []; // 발판 위: 가만히
      if (p.onGround && p.pos.y < 170 && p.pos.x > 500 && lift.pos.x > 600) return []; // 벽돌 끝: 발판이 올 때까지 기다린다
      if (p.pos.y > 200 && p.pos.x < 335) return ["right"];
      if (p.pos.y > 200 && p.onGround) return ["right", "jump"]; // 벽돌로 뛰어오른다
      return p.vel.y < 0 ? ["right", "jump"] : ["right"];
    },
  });
  assert.ok(rode > 200, `발판 위에 ${rode}틱`);
  assert.equal(vars(r).lives, 3, "죽지 않았다");
  assert.ok(vars(r).coins >= 9, `발판 길 위 코인 (${vars(r).coins})`);
});

test("체크포인트: 깃발 앞에 서 있어도 닿은 이벤트는 한 번, 켜지는 것도 한 번, 그 뒤 죽으면 그 깃발 자리에서 다시 시작한다", () => {
  // 점퍼 봇으로 체크포인트까지 간 뒤 30틱 서 있다가 왼쪽만 눌러 지나온 가시에 찔린다
  const policyFrom = () => {
    let reached = -1;
    return {
      at: () => reached,
      policy: (s: State, d: typeof def) => {
        if (reached < 0 && vars(s).checkX > 0) reached = s.tick;
        return reached < 0 ? bots.jumper(s, d) : s.tick - reached < 30 ? [] : ["left"];
      },
    };
  };
  const first = policyFrom();
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 40, policy: first.policy });
  const reached = first.at();
  assert.ok(reached > 0, "체크포인트에 닿았다");
  const scenes = r.events.filter((e) => e.type === "scene" && e.tick > reached);
  assert.ok(scenes.length >= 1, "체크포인트 뒤에 죽어 씬이 다시 시작했다");
  const before = r.events.filter((e) => e.tick < scenes[0].tick);
  assert.equal(before.filter((e) => e.type === "reach").length, 1, "깃발에 30틱 닿아 있어도 reach(enterEvent)는 한 번");
  assert.equal(r.events.filter((e) => e.type === "checkpoint").length, 1, "켜지는 것은 한 번 (다시 시작해 그 자리에 서도 다시 켜지지 않는다)");
  // 다시 시작한 첫 틱 뒤: 플레이어가 깃발 자리, 깃발은 켜진 그림, 화면도 그 자리
  const again = runHeadless(def, systems, { seed: 1, maxTicks: scenes[0].tick + 2, policy: policyFrom().policy });
  const player = entities(again.final).find((e) => "player" in e.components);
  assert.ok(player, "플레이어가 있다");
  assert.ok(Math.abs(player.pos.x - vars(again).checkX) < 8, `깃발 자리에서 시작 (x ${player.pos.x}, 깃발 ${vars(again).checkX})`);
  assert.ok(entities(again.final).some((e) => "checkpoint" in e.components && e.sprite === "checkpoint_on" && e.pos.x === vars(again).checkX), "켜진 깃발");
  const view = def.view ?? def.world;
  assert.ok(again.final.camera.x > 0 && Math.abs(again.final.camera.x + view.width / 2 - player.pos.x) < view.width / 4, `화면이 깃발 쪽 (camera ${again.final.camera.x})`);
});

test("3~5스테이지: 경사·원웨이 판자·움직이는 발판이 있고, 3스테이지는 Tiled 맵(maps/stage3.json)에서 조립된다", () => {
  const sc = def.scenes!;
  assert.deepEqual(["level1", "level2", "level3", "level4", "level5", "level6", "boss"].map((n) => sc[n].onWin), ["level2", "level3", "level4", "level5", "level6", "boss", "clear"]);
  const legend = (n: string) => Object.values(sc[n].tilemap!.legend);
  const level3 = legend("level3");
  assert.ok(level3.some((t) => t.slope) && level3.some((t) => t.platform), "3: 경사와 원웨이");
  for (const n of ["level4", "level5"]) assert.ok(legend(n).some((t) => t.prefab === "ferry"), `${n}: 움직이는 발판`);
  assert.ok(legend("level5").some((t) => t.slope) && legend("level5").some((t) => t.platform), "5: 경사와 원웨이");
  const raw = JSON.parse(readFileSync("games/platformer/scenes/level3.json", "utf8")) as { tilemap: unknown };
  assert.deepEqual(raw.tilemap, { tiled: "stage3" }, "원본은 Tiled 맵 (조립 결과만 rows)");
  assert.equal(sc.level3.tilemap!.rows.length * sc.level3.tilemap!.tileSize, sc.level3.world?.height ?? def.world.height);
});

test("4스테이지: 가시밭은 뛰어서 못 건널 만큼 넓고, 점퍼 봇은 움직이는 발판을 타고 건넌다", () => {
  const rows = def.scenes!.level4.tilemap!.rows;
  const spikes = rows.map((r) => r.match(/\^+/g)?.reduce((m, x) => Math.max(m, x.length), 0) ?? 0);
  assert.ok(Math.max(...spikes) >= 8, `가시가 8칸 넘게 이어진다 (${Math.max(...spikes)})`);
  let rode = 0;
  const policy = (s: State, d: typeof def) => {
    if (s.scene === "level4") {
      const p = find(s, "player"), f = find(s, "ferry");
      if (p && f && p.onGround && Math.abs(p.pos.y + p.collider.h / 2 - (f.pos.y - f.collider.h / 2)) < 0.01) rode++;
    }
    return bots.jumper(s, d);
  };
  const r = runHeadless({ ...def, startScene: "level4" }, systems, { seed: 1, maxTicks: 60 * 90, policy });
  assert.ok(r.events.some((e) => e.type === "goal"), "4스테이지 골");
  assert.ok(rode > 60, `발판 위에 ${rode}틱`);
});

test("원웨이 판자는 사람이 오를 수 있다: 세 칸 안의 디딜 곳(땅·언덕·다른 판자)에서 점프 높이(약 119px) 안", () => {
  const rise = 112; // 끝까지 누른 점프는 발이 약 119px 오른다 (틱 단위 계산), 약간 여유
  for (const [name, sc] of Object.entries(def.scenes!)) {
    const tm = sc.tilemap;
    if (!tm) continue;
    const at = (tx: number, ty: number) => tm.legend[tm.rows[ty]?.[tx] ?? " "] ?? {};
    const top = (tx: number, ty: number) => {
      const t = at(tx, ty);
      const free = !at(tx, ty - 1).solid && !at(tx, ty - 1).platform;
      return (t.solid || t.platform) && free ? ty * tm.tileSize : t.slope ? ty * tm.tileSize : undefined; // 경사는 칸 윗면을 가장 높은 곳으로
    };
    // 판자 한 줄(이어진 칸)마다: 그 줄 양옆 세 칸까지 아래쪽 디딜 곳 중 하나가 점프 높이 안이면 오를 수 있다
    tm.rows.forEach((row, ty) => {
      for (const m of row.matchAll(/./g)) {
        const tx = m.index;
        if (!at(tx, ty).platform || at(tx - 1, ty).platform) continue; // 줄의 왼쪽 끝에서만
        let end = tx;
        while (at(end + 1, ty).platform) end++;
        const plank = ty * tm.tileSize;
        let ok = false;
        for (let x = tx - 3; x <= end + 3 && !ok; x++)
          for (let y = ty + 1; y < tm.rows.length && !ok; y++) {
            const t = top(x, y);
            if (t !== undefined && t > plank && t - plank <= rise) ok = true;
          }
        assert.ok(ok, `${name}: 판자 줄 (${tx}~${end}, ${ty}) 는 디딜 곳에서 ${rise}px 넘게 높다`);
      }
    });
  }
});

test("일시정지: pause 로 멈추면 스테이지가 그대로 남고, 다시 누르면 멈춘 자리에서 이어 간다", () => {
  const at = 200, wait = 90;
  const paused = (t: number) => (t === at || t === at + wait ? ["pause"] : []);
  const play = (s: State) => (onTitle(s) ? ["jump"] : ["right"]);
  const plain = runHeadless(def, systems, { seed: 1, maxTicks: at + 30, policy: play });
  let frozen: Entity | undefined;
  const r = runHeadless(def, systems, {
    seed: 1,
    maxTicks: at + wait + 30,
    policy: (s) => {
      if (s.scene === "pause") {
        assert.deepEqual(s.below.map((b) => b.scene), ["level1"]);
        frozen ??= entities({ ecs: s.below[0].ecs }).find((e) => e.prefab === "player");
        assert.deepEqual(entities({ ecs: s.below[0].ecs }).find((e) => e.prefab === "player"), frozen, "멈춘 동안 플레이어는 그대로");
        return paused(s.tick);
      }
      return [...play(s), ...paused(s.tick)];
    },
  });
  assert.ok(frozen, "일시정지 화면에 들어갔다");
  assert.equal(r.final.scene, "level1");
  assert.deepEqual(r.final.below, []);
  assert.equal(vars(r).time, vars(plain).time, "멈춘 동안 시간이 줄지 않는다");
  assert.deepEqual(find(r.final, "player")!.pos, find(plain.final, "player")!.pos, "멈추지 않은 판과 같은 자리");
});

test("일시정지 메뉴: 계속 버튼(처음 포커스)을 고르면 이어 가고, 오른쪽으로 옮겨 타이틀 버튼을 고르면 타이틀로, 버튼을 누른 자리로도 고른다", () => {
  const at = 200;
  const menu = (inPause: (t: number) => string[]) =>
    runHeadless(def, systems, {
      seed: 1,
      maxTicks: at + 60,
      policy: (s) => (s.scene === "pause" ? inPause(s.tick) : onTitle(s) ? (s.tick < at ? ["jump"] : []) : s.tick === at ? ["right", "pause"] : ["right"]),
    }).final;
  const resumed = menu((t) => (t === at + 10 ? ["jump"] : []));
  assert.equal(resumed.scene, "level1");
  assert.deepEqual(resumed.below, []);
  const quit = menu((t) => (t === at + 10 ? ["right"] : t === at + 12 ? ["jump"] : []));
  assert.equal(quit.scene, "title");
  assert.deepEqual(quit.below, [], "타이틀로 가면 깔린 스테이지도 버린다");
  const tapped = menu((t) => (t === at + 10 ? ["tap", "@325,200"] : []));
  assert.equal(tapped.scene, "title");
  const missed = menu((t) => (t === at + 10 ? ["tap", "@240,60"] : []));
  assert.equal(missed.scene, "pause", "버튼 밖을 누르면 그대로");
});

test("6스테이지(사막 질주): 저절로 달리고, 점퍼 봇이 깃발까지 가며 진행 막대(dist)가 goal 에 닿는다", () => {
  const sc = { ...def, startScene: "level6" };
  const r = runHeadless(sc, systems, { seed: 1, maxTicks: 60 * 90, policy: bots.jumper });
  assert.equal(r.status, "won", `상태 ${r.status}, ${r.ticks}틱, dist ${vars(r).dist}/${vars(r).goal}`);
  assert.equal(vars(r).dist, vars(r).goal, "진행 막대가 끝까지 찬다");
  assert.ok(vars(r).coins >= 20, `코인 ${vars(r).coins}`);
  // 아무것도 누르지 않아도 앞으로 달려 첫 구덩이에 빠져 진다 (멈춰 설 수 없다)
  const idle = runHeadless(sc, systems, { seed: 1, maxTicks: 60 * 90, policy: () => [] });
  assert.equal(idle.status, "lost");
  assert.equal(idle.final.scene, "gameover");
  assert.ok(idle.events.some((e) => e.type === "fell"));
});

test("6스테이지: 첫 구덩이만 넘고 더 뛰지 않으면 가시덤불에 찔린다", () => {
  let landed = false;
  const r = runHeadless({ ...def, startScene: "level6" }, systems, {
    seed: 1,
    maxTicks: 60 * 10,
    policy: (s, d) => {
      if (s.events.some((e) => e.type === "land")) landed = true;
      return landed ? [] : bots.jumper(s, d);
    },
  });
  assert.ok(r.events.some((e) => e.type === "spiked"), `이벤트 ${[...new Set(r.events.map((e) => e.type))].join(",")}`);
});

test("6스테이지 카메라 줌: 땅에서는 가깝게, 뛰어오르면 넓게 본다", () => {
  const sc = { ...def, startScene: "level6" };
  const ground = scenario({ def: sc, systems }).wait(40).state;
  assert.equal(vars(ground).camZoom, 1.15);
  const air = scenario({ def: sc, systems }).wait(40).hold("jump", 14).state;
  assert.equal(vars(air).camZoom, 1);
  assert.ok(air.camera.zoom < ground.camera.zoom, "카메라가 따라 넓어진다");
});

test("그림: 주인공은 Aseprite 에서 가져온 애니메이션, 사막 먼 배경·보스·적은 가져온 PNG 다", () => {
  assert.deepEqual((def.animations?.hero_run as FrameAnimDef | undefined)?.frames, ["hero_2", "hero_3", "hero_4", "hero_5"]);
  assert.deepEqual((def.animations?.hero_idle as FrameAnimDef | undefined)?.frameMs, [1500, 250]);
  assert.deepEqual(def.sprites?.hero_0, { image: "hero", frame: [0, 0, 32, 32] });
  assert.deepEqual(def.sprites?.mesa, { image: "mesa", frame: [0, 0, 256, 96] });
  assert.deepEqual(def.sprites?.foe_c2, { image: "foes", frame: [32, 64, 32, 32] });
  assert.deepEqual(def.sprites?.foe_c4, { image: "foes", frame: [96, 64, 32, 32] });
  assert.deepEqual(def.sprites?.king_cry2, { image: "boss", frame: [64, 64, 64, 64] });
  assert.deepEqual(Object.keys(def.images ?? {}).sort(), ["boss", "dunes", "foes", "hero", "mesa"]);
  assert.equal(def.scenes?.level6.transition?.kind, "wipe");
});

// ── 메뉴와 진행 저장 ──

test("타이틀 시작: 처음에는 1스테이지로, 저장된 진행이 있으면 아직 깨지 않은 첫 스테이지로, 다 깼으면 스테이지 선택으로 간다", () => {
  const start = (progress: number) => scenario(game, { saved: { progress } }).wait(2).tap("jump").wait(2).state;
  assert.equal(start(0).scene, "level1");
  assert.equal(start(3).scene, "level4");
  assert.equal(start(6).scene, "boss");
  assert.equal(start(7).scene, "stages");
  const s = start(3);
  assert.deepEqual([vars(s).lives, vars(s).coins, vars(s).stage, vars(s).stageName], [3, 0, 4, "2-2"]);
});

test("타이틀 메뉴: 오른쪽으로 옮겨 스테이지 버튼을 고르면 스테이지 선택으로, 언어 버튼은 글을 영어로 바꾸고 저장 대상이다", () => {
  assert.equal(scenario(game).wait(2).tap("right").tap("jump").wait(2).state.scene, "stages");
  const lang = scenario(game).wait(2).tap("right").tap("right").tap("jump").wait(2).state;
  assert.equal(lang.scene, "title");
  assert.equal(vars(lang).lang, "en");
  assert.deepEqual(def.save?.vars, ["best", "progress", "lang"]);
  assert.equal(vars(scenario(game, { saved: { lang: "en" } }).wait(2).state).lang, "en", "저장된 언어로 다시 연다");
});

test("스테이지 선택: 월드 셋에 버튼 일곱 개, 열린 마지막 스테이지에 처음 포커스가 있고 그 뒤는 흐리다", () => {
  const s = scenario({ def: { ...def, startScene: "stages" }, systems }, { saved: { progress: 2 } }).wait(3).state;
  const buttons = entities(s).filter((e) => "stage_button" in e.components).sort((a, b) => a.pos.x - b.pos.x);
  assert.deepEqual(buttons.map((b) => b.components.label.text), ["1-1", "1-2", "2-1", "2-2", "2-3", "3-1", "3-2"]);
  assert.deepEqual(buttons.map((b) => b.components.stage_button.stage), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(buttons.map((b) => b.components.button.focused), [false, false, true, false, false, false, false]);
  assert.deepEqual(buttons.map((b) => b.components.look.alpha), [1, 1, 1, 0.35, 0.35, 0.35, 0.35]);
});

test("스테이지 선택: 열린 스테이지를 누르면 그 스테이지로 가고, 잠긴 스테이지는 locked 만 나고 그대로다, 뒤로는 타이틀로", () => {
  const at = scenario({ def: { ...def, startScene: "stages" }, systems }, { saved: { progress: 2 } }).wait(3);
  const buttons = entities(at.state).filter((e) => "stage_button" in e.components).sort((a, b) => a.pos.x - b.pos.x);
  const tap = (e: Entity) => at.fork().hold(["tap", `@${e.pos.x},${e.pos.y}`], 1).wait(2);
  STAGES.slice(0, 3).forEach((scene, i) => assert.equal(tap(buttons[i]).state.scene, scene));
  const locked = tap(buttons[3]);
  assert.equal(locked.state.scene, "stages");
  assert.ok(locked.events.some((e) => e.type === "locked"));
  assert.equal(tap(entities(at.state).find((e) => e.prefab === "back_button")!).state.scene, "title");
  // 키로도: 포커스(2-1)에서 왼쪽 한 번 → 1-2
  assert.equal(at.fork().tap("left").tap("jump").wait(2).state.scene, "level2");
});

test("게임 오버: 다시 도전은 진 스테이지를 목숨 3개로 다시 시작하고, 타이틀 버튼은 타이틀로 간다", () => {
  const over = scenario({ def: { ...def, startScene: "gameover", vars: { ...def.vars, stage: 5, lives: 0, coins: 9 } }, systems }).wait(3);
  const retry = over.fork().tap("jump").wait(2).state;
  assert.equal(retry.scene, "level5");
  assert.deepEqual([vars(retry).lives, vars(retry).coins], [3, 0]);
  assert.equal(over.fork().tap("right").tap("jump").wait(2).state.scene, "title");
});

test("진행 저장: 스테이지를 깨면 progress 가 그 번호로 오르고, 이미 더 멀리 갔으면 줄지 않는다", () => {
  const clear2 = (progress: number) => runHeadless({ ...def, startScene: "level2", scenes: { ...def.scenes, level3: { ...def.scenes!.level3, result: "won" } } }, systems, { seed: 1, maxTicks: 60 * 90, policy: bots.jumper, saved: { progress } });
  assert.equal(clear2(0).final.scene, "level3");
  assert.equal(vars(clear2(0)).progress, 2);
  assert.equal(vars(clear2(5)).progress, 5);
});

test("저장값이 이상해도(소수·음수 progress) 시작 버튼은 있는 스테이지로 간다", () => {
  const start = (progress: number) => scenario(game, { saved: { progress } }).wait(2).tap("jump").wait(2).state.scene;
  assert.equal(start(2.5), "level3");
  assert.equal(start(-2), "level1");
});

test("게임 오버의 다시 하기는 stage 가 범위를 벗어나도 있는 스테이지로 간다", () => {
  const retry = (stage: number) => scenario({ def: { ...def, startScene: "gameover", vars: { ...def.vars, stage } }, systems }).wait(2).tap("jump").wait(2).state.scene;
  assert.equal(retry(99), "boss");
  assert.equal(retry(0), "level1");
  assert.equal(retry(4), "level4");
});

test("진행 저장: 보스를 깬 판의 저장값으로 다시 열면 시작 버튼이 스테이지 선택으로 간다", () => {
  const r = runHeadless({ ...def, startScene: "boss" }, systems, { seed: 1, maxTicks: 60 * 120, policy: bots.jumper });
  const saved = Object.fromEntries(def.save!.vars.map((name) => [name, r.final.vars[name]]));
  assert.equal(saved.progress, 7);
  assert.equal(scenario(game, { saved }).wait(2).tap("jump").wait(2).state.scene, "stages");
});

// ── 보스: 그림자 소녀 ──

const bossDef = { ...def, startScene: "boss" };
const kingOf = (s: State) => entities(s).find((e) => "king" in e.components);

test("보스: 점퍼 봇이 그림자 소녀의 머리를 여섯 번 밟아 쓰러뜨리고, 나타난 깃발에 닿아 클리어한다", () => {
  const r = runHeadless(bossDef, systems, { seed: 1, maxTicks: 60 * 120, policy: bots.jumper });
  assert.equal(r.status, "won", `상태 ${r.status}, ${r.ticks}틱, 왕 체력 ${vars(r).bossHp}`);
  assert.equal(r.final.scene, "clear");
  assert.equal(r.events.filter((e) => e.type === "kinghit").length, 6);
  const down = r.events.find((e) => e.type === "kingdown")!, goal = r.events.find((e) => e.type === "goal")!;
  assert.ok(goal.tick > down.tick, "깃발은 왕이 쓰러진 뒤에 닿는다");
  assert.equal(vars(r).bossHp, 0);
  assert.equal(vars(r).progress, 7);
});

test("보스: 체력이 4 이하면 2단계, 2 이하면 3단계가 되고, 2단계부터는 뛰어올라 내려찍는다", () => {
  const r = runHeadless(bossDef, systems, { seed: 1, maxTicks: 60 * 120, policy: bots.jumper });
  const hits = r.events.filter((e) => e.type === "kinghit").map((e) => e.tick);
  assert.deepEqual(r.events.filter((e) => e.type === "fsm").map((e) => e.tick), [hits[1], hits[3]], "두 번째·네 번째로 밟힌 틱에 단계가 바뀐다");
  const lands = r.events.filter((e) => e.type === "kingland").map((e) => e.tick);
  assert.ok(lands.length >= 2, `내려찍기 ${lands.length}번`);
  assert.ok(lands.every((t) => t > hits[1]), "1단계에서는 뛰지 않는다");
});

test("보스: 기절해 깜빡이는 동안에는 다시 밟아도 체력이 줄지 않고 닿아도 다치지 않는다", () => {
  // after: 처음 밟은 뒤 플레이어가 할 일 (왕과 자기를 보고 누를 것)
  const run = (after: (k: Entity, p: Entity) => string[]) =>
    runHeadless(bossDef, systems, {
      seed: 1,
      maxTicks: 60 * 20,
      policy: (s, d) => {
        const k = kingOf(s), p = find(s, "player");
        return !k || !p || Number(k.components.king.hp) === 6 ? bots.jumper(s, d) : after(k, p);
      },
    });
  const toward = (k: Entity, p: Entity) => (p.pos.x < k.pos.x - 4 ? ["right"] : p.pos.x > k.pos.x + 4 ? ["left"] : []);
  const stunTicks = Number(def.scenes!.boss.systems!.find((s) => s.use === "king")!.with!.stunTicks);
  // 왕 위에서 계속 튕긴다: 기절이 끝나기 전의 밟기는 체력을 깎지 않는다
  const bounce = run(toward);
  const first = bounce.events.find((e) => e.type === "kinghit")!.tick;
  const awake = first + stunTicks - 1; // 기절은 밟힌 틱부터 stunTicks 틱
  const during = (r: typeof bounce, type: string) => r.events.filter((e) => e.type === type && e.tick > first && e.tick < awake).length;
  assert.ok(during(bounce, "kingstomp") >= 1, "기절한 왕을 다시 밟았다");
  assert.equal(during(bounce, "kinghit"), 0, "기절 중에는 체력이 줄지 않는다");
  // 옆으로 내려와 걸어 들어간다: 기절 중에는 닿아도 괜찮고, 깨어난 왕에게는 다친다
  const beside = (k: Entity, p: Entity) => (p.pos.x < k.pos.x + 42 ? ["right"] : p.pos.x > k.pos.x + 50 ? ["left"] : []); // 왕 바로 옆 땅을 겨눈다
  const side = run((k, p) => (p.onGround ? toward(k, p) : beside(k, p)));
  assert.ok(during(side, "kingtouch") >= 1, "기절한 왕과 옆에서 겹쳤다");
  assert.equal(during(side, "hurt"), 0, "기절 중에는 다치지 않는다");
  assert.ok(side.events.some((e) => e.type === "hurt" && e.tick >= awake), "깨어난 왕에게 닿으면 다친다");
});

test("보스: 가만히 서 있으면 걸어온 왕에게 닿아 목숨을 잃는다", () => {
  const r = scenario({ def: bossDef, systems }).within(600, (_s, ev) => ev.some((e) => e.type === "hurt"), "왕이 걸어와 닿는다");
  assert.equal(vars(r.state).lives, 2);
});

test("보스: 내려찍기의 충격파는 양쪽으로 퍼지고, 뛰어넘지 않으면 다친다", () => {
  // 걷지 않고 제자리에서 뛰기만 하는 2단계 왕 (체력 4)
  const still = {
    ...bossDef,
    prefabs: { ...def.prefabs, king: { ...def.prefabs.king, components: { ...def.prefabs.king.components, king: { hp: 4 } } } },
    scenes: { ...def.scenes, boss: { ...def.scenes!.boss, systems: def.scenes!.boss.systems!.map((s) => (s.use === "king" ? { ...s, with: { ...s.with, speed: [0, 0, 0], hopEveryTicks: [60, 60, 60] } } : s)) } },
  };
  const lands = (_s: State, ev: { type: string }[]) => ev.some((e) => e.type === "kingland");
  // 시작 자리(멀리)에서는 충격파가 닿기 전에 사라진다
  const far = scenario({ def: still, systems }).within(200, lands, "왕이 내려찍는다").wait(80);
  assert.equal(vars(far.state).lives, 3, "멀리서는 충격파가 닿지 않는다");
  // 가까이 다가가 서서 내려찍기를 기다린다
  const landed = scenario({ def: still, systems }).hold("right", 70).within(200, lands, "왕이 내려찍는다").wait(1);
  const waves = entities(landed.state).filter((e) => "wave" in e.components);
  assert.deepEqual(waves.map((w) => Math.sign(w.vel.x)).sort(), [-1, 1]);
  const hit = landed.fork().within(120, (_s, ev) => ev.some((e) => e.type === "hurt"), "서 있으면 충격파에 맞는다");
  assert.equal(vars(hit.state).lives, 2);
  // 충격파가 가까이 왔을 때 뛰면 넘는다
  let s = landed.fork();
  for (let t = 0; t < 80; t++) {
    const p = find(s.state, "player")!;
    const near = entities(s.state).some((e) => "wave" in e.components && Math.abs(e.pos.x - p.pos.x) < 56);
    s = s.hold(near || p.vel.y < 0 ? ["jump"] : [], 1);
  }
  assert.equal(vars(s.state).lives, 3, "뛰어넘으면 다치지 않는다");
  assert.ok(!entities(s.state).some((e) => waves.some((w) => w.id === e.id)), "충격파는 곧 사라진다");
});

/** 시험용 보스전: 체력 hp 인 왕에, when 이 참인 틱마다 왕을 밟은 것으로 치는 시스템 poke 를 king 앞에 넣는다.
 *  rows 를 주면 그 방에서 원래대로 걷는 왕, 안 주면 걷지 않고 제자리에서 뛰기만 하는 왕이다 */
function pokedBoss(hp: number, when: (king: { onGround: boolean; vy: number }, waves: number, tick: number) => boolean, rows?: string[]) {
  const poke = system({ event: emits() }, "시험: when 이 참이면 왕을 밟은 이벤트", (ctx, p) => {
    const k = ctx.rows("king")[0];
    if (k && when({ onGround: core(k.t).onGround[k.row] === true, vy: core(k.t).vy[k.row] }, ctx.rows("wave").length, ctx.game.sceneTick)) ctx.emit(p.event, 0, k.t.ids[k.row]);
  });
  const boss = def.scenes!.boss;
  const still = { speed: [0, 0, 0], hopEveryTicks: [60, 60, 60] };
  const sys = boss.systems!.flatMap((s) => (s.use === "king" ? [{ use: "poke", with: { event: "kingstomp" } }, { ...s, with: { ...s.with, ...(rows ? {} : still) } }] : [s]));
  return {
    def: {
      ...bossDef,
      prefabs: { ...def.prefabs, king: { ...def.prefabs.king, components: { ...def.prefabs.king.components, king: { hp } } } },
      scenes: { ...def.scenes, boss: { ...boss, systems: sys, tilemap: rows ? { ...boss.tilemap!, rows } : boss.tilemap } },
    },
    systems: { ...systems, poke },
  };
}
const GROUND_Y = 256; // 보스 방 바닥 (타일 8번째 줄 윗면)
const feet = (e: Entity) => e.pos.y + (e.collider.h ?? 0) / 2;

test("보스: 쓰러질 때 남아 있던 충격파도 함께 사라진다", () => {
  // 내려찍어 충격파가 나온 다음 틱에 마지막으로 밟힌다
  const game1 = pokedBoss(1, (_k, waves) => waves > 0);
  const downed = scenario(game1).within(300, (_s, ev) => ev.some((e) => e.type === "kingdown"), "왕이 쓰러진다");
  assert.ok(downed.events.some((e) => e.type === "kingland"), "충격파가 먼저 나왔다");
  const after = downed.wait(1).state;
  assert.ok(!entities(after).some((e) => "wave" in e.components), "충격파가 남지 않는다");
  assert.equal(kingOf(after), undefined);
  assert.equal(vars(downed.wait(120).state).lives, 3, "쓰러진 뒤에는 다치지 않는다");
});

test("보스: 공중에서 마지막으로 밟히면 내려앉은 뒤에 쓰러져, 깃발이 땅에 선다", () => {
  const game1 = pokedBoss(1, (k) => !k.onGround && k.vy < 0);
  const hit = scenario(game1).within(300, (_s, ev) => ev.some((e) => e.type === "kinghit"), "공중에서 밟힌다");
  assert.ok(kingOf(hit.state) && !hit.events.some((e) => e.type === "kingdown"), "공중에서는 아직 쓰러지지 않는다");
  assert.equal(vars(hit.wait(1).state).bossHp, 0);
  const downed = hit.within(120, (_s, ev) => ev.some((e) => e.type === "kingdown"), "내려앉아 쓰러진다").wait(1);
  assert.equal(downed.events.filter((e) => e.type === "kingland").length, 0, "쓰러지는 착지에는 충격파가 없다");
  const flag = entities(downed.state).find((e) => "goal" in e.components)!;
  assert.equal(feet(flag), GROUND_Y);
  assert.ok(!entities(downed.state).some((e) => "wave" in e.components));
});

test("보스: 기절에서 깨어나면 플레이어 쪽으로 돌아선다", () => {
  // 왕이 왼쪽, 플레이어가 오른쪽: 왼쪽 벽으로 걷던 왕이 밟혔다 깨어나면 오른쪽을 본다
  const rows = def.scenes!.boss.tilemap!.rows.map((row) => row.replace("P", "k").replace("K", "P").replace("k", "K"));
  const game1 = pokedBoss(6, (_k, _waves, tick) => tick === 3, rows);
  const hit = scenario(game1).within(10, (_s, ev) => ev.some((e) => e.type === "kinghit"), "밟힌다");
  assert.equal(kingOf(hit.state)!.facing, -1);
  const stunTicks = Number(def.scenes!.boss.systems!.find((s) => s.use === "king")!.with!.stunTicks);
  const awake = hit.wait(stunTicks + 1).state;
  assert.equal(kingOf(awake)!.facing, 1);
  assert.ok(kingOf(awake)!.vel.x > 0, "플레이어 쪽으로 걷는다");
});
