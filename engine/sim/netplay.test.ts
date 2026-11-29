// 넷플레이 세션: 지연·흔들림·손실이 있는 가짜 네트워크에서 기기들이 같은 State 에 이르는지 (락스텝·롤백), 다시 돌린 틱의 이벤트를 또 내지 않는지, 어긋남·잘못된 메시지를 잡는지.
import assert from "node:assert/strict";
import { test } from "node:test";
import { system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import type { GameDef, GameEvent, State } from "./types.ts";
import { createNet, HASH_EVERY, netAdvance, netConfirmed, netPacket, netReceive, netState, netTick, type NetPacket, type NetSession } from "./netplay.ts";
import { createState, hashState, step } from "./world.ts";

const systems = {
  ...builtinSystems,
  // 플레이어마다 left/right 로 자기 x 를 옮기고, fire 를 새로 누르면 shot 이벤트와 난수 하나를 쓴다. 매 틱 beat 이벤트
  play: system({}, "테스트: 플레이어별 이동·사격", (ctx) => {
    ctx.game.players.forEach((p, i) => {
      const me = ctx.player(i + 1);
      p.vars.x = Number(p.vars.x) + (me.input.has("right") ? 1 : 0) - (me.input.has("left") ? 1 : 0);
      if (me.pressed.has("fire")) (p.vars.shots = Number(p.vars.shots) + ctx.rng.int(1, 9)), ctx.emit("shot");
    });
    ctx.emit("beat");
  }),
};
const def: GameDef = {
  id: "t",
  title: "t",
  description: "t",
  tickRate: 60,
  world: { width: 100, height: 100, background: "#000" },
  actions: { left: { keys: [] }, right: { keys: [] }, fire: { keys: [] } },
  vars: {},
  players: { count: 3, vars: { x: 0, shots: 0 } },
  prefabs: {},
  initial: [],
  systems: [{ use: "play" }],
};

/** 테스트용 난수 (가짜 네트워크와 가짜 사람) */
function dice(seed: number) {
  let a = seed;
  return () => ((a = (Math.imul(a, 1103515245) + 12345) | 0), ((a >>> 8) & 0xffff) / 0x10000);
}

interface Net {
  latency: number; // 한쪽으로 가는 데 걸리는 프레임 수
  jitter: number; // 그 위에 더 늦는 프레임 수 (0 ~ jitter, 순서가 바뀐다)
  loss: number; // 잃어버리는 비율
}

/** 기기 n 대가 frames 프레임 동안 한 판을 한다. 프레임마다 받은 메시지를 넣고, 한 틱 나아가고, 모두에게 메시지를 보낸다. 사람은 가끔 입력을 바꾼다 (hold 면 처음 고른 입력을 계속 누른다) */
function play(n: number, frames: number, net: Net, opts: { rollback: number; delay?: number; hold?: boolean; seed?: number }) {
  const start = createState(def, 7);
  const peers = Array.from({ length: n }, (_, i) => createNet(def, systems, start, { players: n, local: i + 1, delay: opts.delay ?? 2, rollback: opts.rollback }));
  const roll = dice(opts.seed ?? 1);
  const wire: { at: number; to: number; packet: NetPacket }[] = [];
  const held: string[][] = peers.map(() => []);
  const shown: GameEvent[][] = peers.map(() => []);
  const stalls = peers.map(() => 0);
  let resims = 0;
  for (let f = 0; f < frames; f++) {
    for (let i = wire.length - 1; i >= 0; i--) if (wire[i].at <= f) netReceive(peers[wire[i].to], wire.splice(i, 1)[0].packet);
    peers.forEach((s, i) => {
      if (f === 0 || (!opts.hold && roll() < 0.1)) held[i] = ["left", "right", "fire"].filter(() => roll() < 0.4);
      if (s.dirty < netTick(s)) resims++;
      const r = netAdvance(s, held[i]);
      shown[i].push(...r.events);
      if (r.stalled) stalls[i]++;
      for (let to = 1; to <= n; to++) if (to !== i + 1 && roll() >= net.loss) wire.push({ at: f + net.latency + Math.floor(roll() * (net.jitter + 1)), to: to - 1, packet: structuredClone(netPacket(s, to)) });
    });
  }
  return { peers, shown, stalls, resims };
}

/** 모두가 확정한 가장 늦은 틱까지 돌린 State 의 해시 (기기마다 확정 틱이 달라 같은 틱에서 견준다): 기기가 가진 State 목록에서 그 틱을 찾는다 */
const stateAt = (s: NetSession, tick: number): State => s.states[tick - s.base];
const common = (peers: NetSession[]) => Math.min(...peers.map((s) => netConfirmed(s).tick));
const hashesAt = (peers: NetSession[]) => {
  const tick = Math.max(...peers.map((s) => s.base)); // 모두가 아직 들고 있는 가장 이른 틱 가운데, 확정된 것
  return peers.map((s) => (tick <= netTick(s) ? hashState(stateAt(s, tick)) : "없음"));
};

test("락스텝 (rollback 0): 모든 입력이 올 때까지 기다리므로 되감지 않고, 지연만큼 느려져도 같은 State 다", () => {
  const { peers, resims, stalls } = play(2, 400, { latency: 3, jitter: 0, loss: 0 }, { rollback: 0, delay: 4 });
  assert.equal(resims, 0, "예측이 없으니 되감기도 없다");
  assert.ok(netTick(peers[0]) > 300, `지연(3) 이 입력 지연(4) 안이면 거의 멈추지 않는다 (틱 ${netTick(peers[0])}, 멈춤 ${stalls})`);
  assert.deepEqual(netConfirmed(peers[0]).tick, netTick(peers[0]), "화면이 곧 확정된 State");
  const tick = common(peers);
  assert.equal(hashState(stateAt(peers[0], Math.max(tick, peers[0].base))), hashState(stateAt(peers[1], Math.max(tick, peers[0].base))));
  const slow = play(2, 400, { latency: 12, jitter: 0, loss: 0 }, { rollback: 0, delay: 2 });
  assert.ok(slow.stalls[0] > 100, "지연이 입력 지연보다 길면 기다리는 프레임이 생긴다");
  assert.equal(new Set(hashesAt(slow.peers)).size, 1);
});

test("롤백: 지연·흔들림·손실이 있어도 멈추지 않고 나아가며, 확정된 State 는 모든 기기가 같다", () => {
  for (const [n, net] of [[2, { latency: 4, jitter: 3, loss: 0.2 }], [3, { latency: 2, jitter: 2, loss: 0.1 }]] as [number, Net][]) {
    const { peers, resims, stalls } = play(n, 900, net, { rollback: 10 });
    assert.ok(resims > 5, `늦게 온 입력이 예측과 다르면 되감는다 (${resims}번)`);
    assert.ok(peers.every((s) => netTick(s) > 800), `멈추지 않는다 (틱 ${peers.map(netTick)}, 멈춤 ${stalls})`);
    assert.ok(peers.every((s) => netConfirmed(s).tick > 700 && s.desync === undefined), `확정이 따라온다 (${peers.map((s) => netConfirmed(s).tick)})`);
    assert.equal(new Set(hashesAt(peers)).size, 1, `기기 ${n}대의 같은 틱 해시`);
    assert.ok(peers.every((s) => s.states.length <= 10 + 2 + 2 && s.hashes.size <= 4), "지난 State·해시를 쌓아 두지 않는다");
  }
});

test("롤백: 확정된 State 는 모든 플레이어의 입력을 한 기기에서 그대로 돌린 것과 같다", () => {
  const { peers } = play(2, 300, { latency: 3, jitter: 2, loss: 0.1 }, { rollback: 10 });
  // 기기 1 이 아직 들고 있는 확정 뒤 입력으로는 처음부터 다시 만들 수 없으니, 입력을 버리기 전에 따로 적으며 다시 한다
  const again = play(2, 300, { latency: 3, jitter: 2, loss: 0.1 }, { rollback: 10 });
  assert.equal(hashState(netConfirmed(again.peers[0])), hashState(netConfirmed(peers[0])), "같은 네트워크·같은 입력이면 같은 판 (세션은 결정론적)");
  // 지연 0·손실 0 (모든 입력이 제때 오는 판) 에서는 예측이 필요 없다: 직접 step 한 것과 같다
  const s0 = createState(def, 7);
  const a = createNet(def, systems, s0, { players: 2, local: 1, delay: 0, rollback: 0 });
  const b = createNet(def, systems, s0, { players: 2, local: 2, delay: 0, rollback: 0 });
  let direct = s0;
  for (let f = 0; f < 50; f++) {
    const ia = f % 7 < 3 ? ["right", "fire"] : [], ib = f % 5 < 2 ? ["left"] : ["fire"];
    // 락스텝·지연 0: 서로의 이번 틱 입력을 받은 뒤에야 나아간다
    assert.equal(netAdvance(a, ia).stalled, true);
    assert.equal(netAdvance(b, ib).stalled, true);
    netReceive(a, netPacket(b, 1));
    netReceive(b, netPacket(a, 2));
    assert.equal(netAdvance(a, ia).stalled, false);
    assert.equal(netAdvance(b, ib).stalled, false);
    direct = step(def, systems, direct, [...ia, ...ib.map((t) => `2:${t}`)]);
    assert.equal(hashState(netState(a)), hashState(direct));
    assert.equal(hashState(netState(b)), hashState(direct));
  }
});

test("이벤트: 되감아 다시 돌린 틱의 같은 이벤트는 다시 내지 않는다 (소리·파티클이 두 번 나지 않게)", () => {
  const { peers, shown, resims } = play(2, 600, { latency: 4, jitter: 2, loss: 0.1 }, { rollback: 10 });
  assert.ok(resims > 20);
  peers.forEach((s, i) => {
    const beats = shown[i].filter((e) => e.type === "beat");
    assert.equal(beats.length, netTick(s) - 0, "매 틱 나는 이벤트는 틱마다 한 번만");
    assert.equal(new Set(beats.map((e) => e.tick)).size, beats.length);
  });
  // 누른 채로 있으면 예측이 맞아 되감지 않고, 낸 이벤트가 확정된 판의 이벤트와 같다
  const calm = play(2, 300, { latency: 4, jitter: 0, loss: 0 }, { rollback: 10, hold: true, seed: 5 });
  const shots = (list: GameEvent[]) => list.filter((e) => e.type === "shot").length;
  const fired = netConfirmed(calm.peers[0]).players.filter((p) => Number(p.vars.shots) > 0).length;
  assert.equal(shots(calm.shown[0]), shots(calm.shown[1]));
  assert.ok(shots(calm.shown[0]) >= fired && shots(calm.shown[0]) <= fired + 1, "처음 누른 틱의 예측만 한 번 틀릴 수 있다");
});

test("기다리기: 상대 입력이 rollback 틱 넘게 안 오면 멈추고, 오면 이어 간다. 앞선 쪽은 뒤처진 쪽을 기다린다", () => {
  const s0 = createState(def, 7);
  const a = createNet(def, systems, s0, { players: 2, local: 1, delay: 2, rollback: 5 });
  const b = createNet(def, systems, s0, { players: 2, local: 2, delay: 2, rollback: 5 });
  let moved = 0;
  for (let f = 0; f < 30; f++) moved += netAdvance(a, ["right"]).stalled ? 0 : 1;
  assert.equal(moved, 5, "예측으로는 rollback 틱까지만");
  for (let f = 0; f < 5; f++) netAdvance(b, []);
  netReceive(a, netPacket(b, 1));
  assert.equal(netAdvance(a, ["right"]).stalled, false, "입력이 오면 이어 간다");
  // b 는 a 보다 뒤처져 있다 (a 가 30프레임 먼저 돌았다). 서로 소식을 주고받으면 앞선 a 가 기다린다
  for (let f = 0; f < 3; f++) netAdvance(a, []);
  const gap = netTick(a) - netTick(b);
  assert.ok(gap > 2);
  let waited = [0, 0];
  for (let f = 0; f < 120; f++) {
    netReceive(b, netPacket(a, 2));
    netReceive(a, netPacket(b, 1));
    waited = [waited[0] + Number(netAdvance(a, []).stalled), waited[1] + Number(netAdvance(b, []).stalled)];
  }
  assert.deepEqual([waited[0] >= gap - 1 && waited[0] <= gap + 1, waited[1]], [true, 0], `앞선 쪽만 앞선 만큼 쉰다 (${waited}, 차이 ${gap})`);
  assert.ok(Math.abs(netTick(a) - netTick(b)) <= 1);
});

test("끝난 판: 승패가 난 뒤에는 마지막 틱의 이벤트를 다시 내지 않는다", () => {
  const over = { ...systems, play: system({}, "테스트: 5틱에 끝난다", (ctx) => void (ctx.game.tick === 5 && (ctx.emit("boom"), (ctx.game.status = "lost")))) };
  const s = createNet(def, over, createState(def, 7), { players: 1, local: 1, delay: 0, rollback: 0 });
  const events: GameEvent[] = [];
  for (let f = 0; f < 40; f++) events.push(...netAdvance(s, []).events);
  assert.equal(netState(s).status, "lost");
  assert.equal(events.filter((e) => e.type === "boom").length, 1);
});

test("기다리는 동안 짧게 누른 입력은 사라지지 않고 다음 틱에 들어간다", () => {
  const s0 = createState(def, 7);
  const a = createNet(def, systems, s0, { players: 2, local: 1, delay: 1, rollback: 2 });
  const b = createNet(def, systems, s0, { players: 2, local: 2, delay: 1, rollback: 2 });
  while (!netAdvance(a, []).stalled);
  assert.equal(netAdvance(a, ["fire"]).stalled, true, "기다리는 틱에 눌렀다 뗐다");
  assert.equal(netAdvance(a, []).stalled, true);
  for (let f = 0; f < 20; f++) {
    netReceive(a, netPacket(b, 1));
    netReceive(b, netPacket(a, 2));
    netAdvance(a, []);
    netAdvance(b, []);
  }
  assert.ok(Number(netConfirmed(b).players[0].vars.shots) > 0, "상대 화면에서도 쏘았다");
});

test("어긋남: 같은 틱의 확정 해시가 상대와 다르면 desync 에 그 틱을 적는다", () => {
  const { peers } = play(2, 200, { latency: 1, jitter: 0, loss: 0 }, { rollback: 10 });
  assert.equal(peers[0].desync, undefined);
  const tick = Math.floor(peers[0].base / HASH_EVERY) * HASH_EVERY;
  assert.ok(tick >= HASH_EVERY && peers[0].hashes.has(tick));
  netReceive(peers[0], { ...netPacket(peers[1], 1), hash: [tick, "deadbeef"] });
  netAdvance(peers[0], []);
  assert.equal(peers[0].desync, tick);
});

test("받은 메시지: 꼴이 틀리면 버리고, 다른 플레이어의 것으로 읽힐 토큰은 지운다", () => {
  const s0 = createState(def, 7);
  const a = createNet(def, systems, s0, { players: 2, local: 1, delay: 0, rollback: 8 });
  const ok: NetPacket = { from: 2, start: 0, inputs: [["right", "1:left", "3:fire", "x".repeat(99)]], ack: 0, lead: 0 };
  for (const bad of [null, 3, {}, { ...ok, from: 1 }, { ...ok, from: 9 }, { ...ok, start: -1 }, { ...ok, inputs: "x" }, { ...ok, inputs: [[1]] }, { ...ok, lead: Number.NaN }, { ...ok, ack: 0.5 }]) assert.equal(netReceive(a, bad), false);
  assert.equal(netReceive(a, ok), true);
  assert.deepEqual(a.inputs[1][0], ["right"]);
  assert.equal(netReceive(a, { ...ok, start: 5, inputs: [["left"]] }), true, "사이가 빈 메시지는 받되 입력은 넣지 않는다");
  assert.equal(a.have[1], 1);
  assert.equal(netReceive(a, { ...ok, inputs: [["left"], ["fire"]] }), true);
  assert.deepEqual([a.have[1], a.inputs[1][0], a.inputs[1][1]], [2, ["right"], ["fire"]], "이미 받은 틱은 바꾸지 않는다");
  // 터무니없는 lead·먼 미래의 입력·해시로 받는 쪽을 멈추거나 메모리를 채우지 못한다
  for (let i = 0; i < 5; i++) netReceive(a, { ...ok, start: a.have[1], inputs: Array.from({ length: 600 }, () => []), lead: -1e300, hash: [6e6, "x"] });
  assert.ok(a.have[1] <= 600 && a.theirs.size === 0 && Math.abs(a.skew[1]) < 600, `${a.have[1]} ${a.skew[1]}`);
  assert.equal(netAdvance(a, []).stalled, false);
  assert.throws(() => createNet(def, systems, s0, { players: 4, local: 1, delay: 0, rollback: 0 }), /players 4 는 1~3/);
  assert.throws(() => createNet(def, systems, s0, { players: 2, local: 3, delay: 0, rollback: 0 }), /local 3/);
});
