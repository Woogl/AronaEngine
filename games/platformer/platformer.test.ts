import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gameContract } from "../../engine/test/contract.ts";
import { scenario } from "../../engine/test/scenario.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import { entities } from "../../engine/sim/ecs.ts";
import type { Entity, FrameAnimDef, State } from "../../engine/sim/types.ts";
import * as game from "./index.ts";
import { vars } from "./components.gen.ts";

const { bots, def, systems } = game;
const MAX = 60 * 570; // 타이틀 + 스테이지 6개 (각 90초) + 재시작 여유

gameContract(game, { bot: "jumper" });

test("레벨: 여섯 스테이지를 지나 클리어 화면에 도착할 수 있다 (밟기·코인·최고 기록)", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.jumper });
  assert.equal(r.status, "won", `상태 ${r.status}, ${r.ticks}틱, 씬 ${r.final.scene}`);
  assert.equal(r.final.scene, "clear");
  assert.ok(vars(r).coins > 0, "코인을 모은다");
  assert.equal(vars(r).best, vars(r).coins, "최고 기록 갱신");
  assert.ok(r.events.some((e) => e.type === "stomp"), "슬라임을 밟는다");
});

test("레벨: 점프 없이 달리기만 하면 목숨 3개를 모두 잃고 게임 오버", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.runner });
  assert.equal(r.status, "lost");
  assert.equal(r.final.scene, "gameover");
  assert.equal(vars(r).lives, 0);
  assert.equal(r.events.filter((e) => e.type === "respawn").length, 3, "사망 연출 3번");
});

test("레벨: 가만히 있으면 다가오는 슬라임에게 당해 게임 오버", () => {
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
      if (crossed) return []; // 언덕을 넘은 뒤(슬라임 등)는 이 테스트 밖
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
  assert.deepEqual(["level1", "level2", "level3", "level4", "level5", "level6"].map((n) => sc[n].onWin), ["level2", "level3", "level4", "level5", "level6", "clear"]);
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

test("그림: 주인공은 Aseprite 에서 가져온 애니메이션, 사막 먼 배경은 가져온 PNG 다", () => {
  assert.deepEqual((def.animations?.hero_run as FrameAnimDef | undefined)?.frames, ["hero_2", "hero_3", "hero_4", "hero_5"]);
  assert.deepEqual((def.animations?.hero_idle as FrameAnimDef | undefined)?.frameMs, [1500, 250]);
  assert.deepEqual(def.sprites?.hero_0, { image: "hero", frame: [0, 0, 32, 32] });
  assert.deepEqual(def.sprites?.mesa, { image: "mesa", frame: [0, 0, 256, 96] });
  assert.deepEqual(Object.keys(def.images ?? {}).sort(), ["dunes", "hero", "mesa"]);
  assert.equal(def.scenes?.level6.transition?.kind, "wipe");
});
