// 게임 계약 테스트: 공통 계약 + 1인칭 레일 슈터 한 판 (숙련 봇이 네 방을 되찾고 보스를 쓰러뜨린다, 가만히 있으면 첫 방 문이 안 열린다, 마우스로 본다, 길은 저절로 간다, 쓰러지면 그 방 처음부터).
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "../../engine/sim/ecs.ts";
import { runHeadless, type Policy } from "../../engine/sim/headless.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { angleOf } from "../../engine/sim/math.ts";
import type { State } from "../../engine/sim/types.ts";
import { C, V, vars } from "./components.gen.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;
const MAX = 60 * 150; // 2분 반
const START = 30; // 타이틀에서 시작을 누르고 플레이 씬이 뜰 때까지 넉넉히
const look = def.scenes?.play.systems?.find((x) => x.use === "lookAround")?.with ?? {};
const sens = Number(look.sens);

const player = (s: State) => entities(s).find((e) => e.components[C.player] !== undefined);
/** 시작을 누른 뒤 inputs 를 차례로 넣는다 */
const play = (inputs: string[][], seed = 1) => runHeadless(def, systems, { seed, maxTicks: START + inputs.length, inputs: [...Array(START).fill(["start"]), ...inputs] });

gameContract(game, { bot: "clearer" });

for (const seed of [1, 2]) {
  test(`숙련 봇 (seed ${seed}): 과녁을 쏴 문을 열고, 레일을 따라가며 무기를 줍고, 적 탄을 쏴 떨구며 웨이브를 막고, 레이저 방의 보스를 쓰러뜨려 기지를 되찾는다`, () => {
    const r = runHeadless(def, systems, { seed, maxTicks: MAX, policy: bots.clearer });
    assert.equal(r.status, "won", `결과 ${r.status}, 방 ${vars(r.final)[V.room]}`);
    const types = new Set(r.events.map((e) => e.type));
    for (const t of ["kill", "opened", "wave", "pickup", "lasers", "bossup", "shoot", "rapid", "blast", "pop"]) assert.ok(types.has(t), `${t} 이벤트 없음`);
  });
}

test("가만히: 첫 방의 과녁을 쏘지 않으면 문이 열리지 않아 끝나지 않는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 20, policy: bots.idle });
  assert.equal(r.status, "playing");
  assert.equal(vars(r.final)[V.room], 0);
  assert.ok(entities(r.final).some((e) => e.components[C.bar] !== undefined), "문 빗장이 사라졌다");
});

test("과녁: 그림의 아래쪽·가장자리를 겨눠 쏴도 맞고, 셋을 다 맞히면 첫 방 문이 열린다 (사람은 가운데만 노리지 않는다)", () => {
  const eye = Number(def.scenes?.play.systems?.find((x) => x.use === "weapons")?.with?.eye);
  // 남은 과녁마다 그림(발 height.z 위로 tall)의 아래 1/4·옆 1/3 자리를 마우스로 겨눠 쏜다
  const policy: Policy = (s) => {
    if (s.scene !== "play") return ["start"];
    const me = player(s);
    const t = entities(s).find((e) => e.components[C.target] !== undefined);
    if (!me || !t) return [];
    const h = t.components.height as { z: number; tall: number };
    const side = (t.collider?.w ?? 0) / 3;
    const at = { x: t.pos.x + side, y: t.pos.y, z: h.z + h.tall / 4 };
    const dist = Math.sqrt((at.x - me.pos.x) * (at.x - me.pos.x) + (at.y - me.pos.y) * (at.y - me.pos.y));
    const v = vars(s);
    const dy = (((angleOf(at.x - me.pos.x, at.y - me.pos.y) - v[V.yaw]) % 360) + 540) % 360 - 180;
    const dp = angleOf(dist, eye - at.z) - v[V.pitch];
    const out = [`^${Math.trunc(dy / sens)},${Math.trunc(dp / sens)}`];
    if (Math.abs(dy) < 0.5 && Math.abs(dp) < 0.5) out.push("fire");
    return out;
  };
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 10, policy });
  assert.equal(entities(r.final).filter((e) => e.components[C.target] !== undefined).length, 0, "과녁이 남았다");
  assert.equal(vars(r.final)[V.room], 1);
  const door = (def.scenes?.play.systems?.find((x) => x.use === "rooms")?.with?.rooms as { dx: number; dy: number }[])[0];
  assert.ok(!entities(r.final).some((e) => e.components[C.bar] !== undefined && Math.abs(e.pos.x - door.dx) + Math.abs(e.pos.y - door.dy) < 1), "첫 방 문 빗장이 남았다");
});

test("마우스 시점: 민 화면 px 만큼 보는 방향(yaw)이 돌고, 아래로 밀면 내려다보되 pitchMax 에서 멈춘다", () => {
  const before = vars(play([]).final)[V.yaw];
  const turned = play([["^100,0"]]).final;
  assert.ok(Math.abs(vars(turned)[V.yaw] - ((before + 100 * sens) % 360)) < 1e-9, `yaw ${vars(turned)[V.yaw]}`);
  const down = play(Array(20).fill(["^0,200"])).final;
  assert.equal(vars(down)[V.pitch], Number(look.pitchMax));
});

test("레일: 걷는 키가 없고, 첫 방을 되찾으면 손을 놓아도 둘째 방 서는 자리까지 저절로 가서 그 방 쪽을 본다", () => {
  for (const a of ["up", "down", "left", "right", "jump"]) assert.equal(def.actions?.[a], undefined, `${a} 액션이 남았다`);
  const rooms = def.scenes?.play.systems?.find((x) => x.use === "rooms")?.with?.rooms as { sx: number; sy: number; face: number }[];
  // 숙련 봇으로 첫 방 과녁을 다 쏜 뒤 손을 놓는다
  let done = false;
  const policy: Policy = (s, d) => {
    if (vars(s)[V.room] >= 1) done = true;
    return done ? [] : bots.clearer(s, d);
  };
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 25, policy });
  const me = player(r.final)!.pos, v = vars(r.final);
  assert.equal(v[V.room], 1);
  assert.ok(Math.abs(me.x - rooms[1].sx) + Math.abs(me.y - rooms[1].sy) < 1e-6, `서는 자리 ${JSON.stringify(me)}`);
  assert.ok(v[V.wave] >= 0, "둘째 방 웨이브가 시작되지 않았다");
  assert.ok(Math.abs(((v[V.yaw] - rooms[1].face + 540) % 360) - 180) < 1, `보는 방향 ${v[V.yaw]}`);
  assert.ok(r.events.some((e) => e.type === "pickup"), "길 위의 소총을 줍지 않았다");
});

test("쓰러지면: 싸우던 방의 출발 자리에서 피가 다 차서 다시 하고, 그 방 로봇은 처음부터 나온다", () => {
  // 숙련 봇으로 둘째 방에 들어선 뒤 손을 놓는다 → 로봇에게 맞아 쓰러진다
  let gaveUp = false;
  let after: { hp: number; room: number; wave: number; x: number; y: number } | undefined;
  const policy: Policy = (s, d) => {
    const v = vars(s);
    if (v[V.room] === 1 && v[V.wave] >= 0) gaveUp = true;
    const me = player(s);
    if (v[V.deaths] === 1 && !after && me) after = { hp: v[V.hp], room: v[V.room], wave: v[V.wave], x: me.pos.x, y: me.pos.y };
    return gaveUp ? [] : bots.clearer(s, d);
  };
  runHeadless(def, systems, { seed: 1, maxTicks: 60 * 60, policy });
  assert.ok(after, "쓰러지지 않았다");
  const room = (def.scenes?.play.systems?.find((x) => x.use === "rooms")?.with?.rooms as { sx: number; sy: number }[])[1];
  assert.equal(after.hp, Number(def.vars?.maxHp));
  assert.deepEqual([after.room, after.wave, after.x, after.y], [1, -1, room.sx, room.sy]);
});
