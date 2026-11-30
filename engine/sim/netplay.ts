// 넷플레이 세션 (락스텝·롤백): 기기마다 한 플레이어가 조종하고 서로의 입력이 늦게 도착하는 판을, 모든 기기가 같은 State 로 돌린다. 순수 계산이라 시계와 전송(WebRTC)은 브라우저 층이 맡는다.
// 내 입력은 delay 틱 뒤에 적용해 그사이 상대에게 보내고, 상대 입력이 아직 없는 틱은 마지막 입력이 이어진다고 보고 앞서 돌린다 (예측).
// 진짜 입력이 예측과 다르면 그 틱으로 되감아 다시 돌린다 (롤백: step 이 받은 State 를 고치지 않으므로 지난 State 를 그대로 들고 있다). rollback 이 0 이면 예측 없이 모든 입력을 기다린다 (락스텝).
import { asPlayer, hashState, step } from "./world.ts";
import type { GameDef, GameEvent, State, SystemRegistry } from "./types.ts";
import { clamp } from "./math.ts";

export interface NetConfig {
  players: number; // 함께 하는 인원 (기기마다 한 명, game.json players.count 이하)
  local: number; // 이 기기의 플레이어 번호 (1부터)
  delay: number; // 내 입력을 몇 틱 뒤에 적용할지 (그사이에 상대에게 간다)
  rollback: number; // 상대 입력 없이 앞서 돌릴 수 있는 틱 수 (넘으면 기다린다). 0 이면 락스텝
}

/** 기본값: 60틱/초에서 입력 지연 약 33ms, 왕복 약 250ms 까지는 멈추지 않고 돈다 */
export const NET_DEFAULTS = { delay: 2, rollback: 10 } as const;

/** 상대에게 보내는 메시지 하나. 잃어버리거나 순서가 바뀌거나 두 번 와도 된다: 상대가 받았다고 알려 준 틱부터의 입력을 매번 다시 싣는다 */
export interface NetPacket {
  from: number; // 보낸 플레이어 번호
  start: number; // inputs[0] 의 틱
  inputs: string[][]; // 보낸 플레이어의 틱별 입력 (플레이어 번호를 붙이기 전의 토큰)
  ack: number; // 받는 쪽의 입력을 이 틱 앞까지 받았다
  lead: number; // 보낸 쪽이 본, 자기가 받는 쪽보다 앞선 틱 수 (서로의 값을 견줘 앞선 쪽이 기다린다)
  hash?: [number, string]; // 모든 입력이 확정된 틱과 그 State 해시 (어긋남 감지)
}

export interface NetSession {
  def: GameDef;
  systems: SystemRegistry;
  config: NetConfig;
  /** states[i] = (base + i) 틱의 State. states[0] 은 모든 플레이어의 진짜 입력으로 만든 확정 State, 마지막이 지금 화면 */
  states: State[];
  base: number;
  /** inputs[p][i] = (p + 1)번 플레이어의 (base + i) 틱 입력. have[p] 틱 앞까지만 있다 */
  inputs: string[][][];
  have: number[];
  /** 플레이어마다 마지막으로 받은 입력 (없는 틱의 예측값) */
  last: string[][];
  /** used[i][p] = states[i + 1] 을 만들 때 (p + 1)번의 입력으로 쓴 것 (예측 포함) */
  used: string[][][];
  /** 기다리느라 못 넣은 내 입력 (다음에 나아갈 때 함께 넣는다: 그사이 짧게 누른 것이 사라지지 않게) */
  carry: string[];
  /** 예측이 틀린 가장 이른 틱 (여기부터 다시 돌린다). 없으면 Infinity */
  dirty: number;
  /** acked[p] = (p + 1)번이 내 입력을 이 틱 앞까지 받았다 */
  acked: number[];
  /** 상대에게 보낼 내 입력: unsent[i] = (sentBase + i) 틱. 모든 상대가 받았다고 알려 준 틱까지만 버린다 (확정된 뒤에도 못 받은 상대에게 다시 보내야 하므로) */
  unsent: string[][];
  sentBase: number;
  /** skew[p] = 내가 (p + 1)번보다 앞서 도는 틱 수의 어림 (서로가 본 lead 차이의 반을 여러 메시지에 걸쳐 고르게 한 값: 지연이 흔들려도 튀지 않는다) */
  skew: number[];
  /** 틱 → 이벤트 종류 → 이미 화면·소리로 낸 수. 다시 돌린 틱의 같은 이벤트를 또 내지 않는다 */
  shown: Map<number, Map<string, number>>;
  /** 확정된 틱의 해시: 내 것과 상대가 알려 준 것 (HASH_EVERY 틱마다) */
  hashes: Map<number, string>;
  theirs: Map<number, string>;
  /** 상대와 State 가 어긋난 것을 처음 본 틱 (없으면 undefined). 결정론이 깨졌거나 서로 다른 빌드다 */
  desync?: number;
}

/** 확정된 State 의 해시를 견주는 간격 (틱) */
export const HASH_EVERY = 60;
/** skew 어림에 새 메시지 하나가 차지하는 몫, 그리고 기다리기 시작하는 앞선 틱 수 */
const SKEW_BLEND = 0.1;
const SKEW_WAIT = 1;
/** 받는 메시지의 상한: 한 메시지의 틱 수, 한 틱의 토큰 수, 토큰 길이 (네트워크에서 온 값은 믿지 않는다) */
const MAX_PACKET_TICKS = 600;
/** 상대가 알려 주는 lead 의 크기, 지금보다 앞선 틱의 입력·해시를 받아 두는 상한 (틱) */
const MAX_AHEAD = 600;
const MAX_TOKENS = 32;
const MAX_TOKEN_CHARS = 32;

/** start 에서 시작하는 세션. 모든 기기가 같은 def·같은 start(시드·저장값)로 만들어야 한다 */
export function createNet(def: GameDef, systems: SystemRegistry, start: State, config: NetConfig): NetSession {
  const { players, local, delay, rollback } = config;
  const whole = (n: number) => Number.isInteger(n) && n >= 0;
  if (!whole(players) || players < 1 || players > (def.players?.count ?? 1)) throw new Error(`넷플레이: players ${players} 는 1~${def.players?.count ?? 1} (game.json players.count)`);
  if (!whole(local) || local < 1 || local > players) throw new Error(`넷플레이: local ${local} 는 1~${players}`);
  if (!whole(delay) || !whole(rollback)) throw new Error(`넷플레이: delay·rollback 은 0 이상의 정수 (${delay}, ${rollback})`);
  const each = <T>(make: () => T): T[] => Array.from({ length: players }, make);
  return {
    def, systems, config,
    states: [start],
    base: start.tick,
    inputs: each(() => []),
    have: each(() => start.tick),
    last: each(() => []),
    used: [],
    carry: [],
    dirty: Infinity,
    acked: each(() => start.tick),
    unsent: [],
    sentBase: start.tick,
    skew: each(() => 0),
    shown: new Map(),
    hashes: new Map(),
    theirs: new Map(),
  };
}

/** 지금 화면의 틱 (마지막으로 돌린 State) */
export const netTick = (s: NetSession): number => s.base + s.states.length - 1;
/** 지금 화면의 State (예측 포함) */
export const netState = (s: NetSession): State => s.states[s.states.length - 1];
/** 모든 플레이어의 진짜 입력으로 만든 마지막 State (저장·기록은 이것으로) */
export const netConfirmed = (s: NetSession): State => s.states[0];

/** 다른 플레이어의 것으로 읽힐 토큰("2:fire")과 너무 긴 값을 버린다 */
const clean = (tokens: readonly string[]): string[] => tokens.filter((t) => typeof t === "string" && t.length <= MAX_TOKEN_CHARS && !/^\d:/.test(t)).slice(0, MAX_TOKENS);
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** tick 틱에 (p + 1)번이 넣은 입력: 받은 것이 있으면 그것, 없으면 마지막으로 받은 입력이 이어진다고 본다 */
const inputAt = (s: NetSession, p: number, tick: number): string[] => (tick < s.have[p] ? s.inputs[p][tick - s.base] : s.last[p]);

/** tick 틱을 돌려 다음 State 를 만든다 (쓴 입력을 적어 둔다). 처음 나는 이벤트만 돌려준다 */
function run(s: NetSession, tick: number): GameEvent[] {
  const i = tick - s.base;
  const used = s.inputs.map((_, p) => inputAt(s, p, tick));
  s.used[i] = used;
  // 끝난 판(won·lost)은 step 이 그대로 돌려준다: 마지막 틱의 이벤트를 틱마다 또 내지 않는다
  if (s.states[i].status !== "playing") {
    s.states[i + 1] = s.states[i];
    return [];
  }
  const next = step(s.def, s.systems, s.states[i], used.flatMap((tokens, p) => asPlayer(p + 1, tokens)));
  s.states[i + 1] = next;
  // 같은 틱을 다시 돌려 난 이벤트는 종류별로 이미 낸 수를 넘는 것만 낸다 (엔티티 번호는 예측에 따라 달라질 수 있어 종류로만 센다)
  const seen = s.shown.get(tick) ?? new Map<string, number>();
  s.shown.set(tick, seen);
  const count = new Map<string, number>();
  return next.events.filter((e) => {
    const n = (count.get(e.type) ?? 0) + 1;
    count.set(e.type, n);
    if (n <= (seen.get(e.type) ?? 0)) return false;
    seen.set(e.type, n);
    return true;
  });
}

/** 모든 플레이어의 입력이 다 온 틱까지 확정한다: 지난 State·입력을 버리고, HASH_EVERY 틱마다 해시를 상대 것과 견준다 */
function confirm(s: NetSession) {
  const done = Math.min(...s.have, s.dirty, netTick(s));
  while (s.base < done) {
    s.states.shift();
    s.used.shift();
    for (const list of s.inputs) list.shift();
    s.shown.delete(s.base);
    s.base++;
    if (s.base % HASH_EVERY === 0) {
      s.hashes.set(s.base, hashState(s.states[0]));
      s.hashes.delete(s.base - HASH_EVERY * 4);
    }
  }
  for (const [tick, hash] of s.theirs) {
    const mine = s.hashes.get(tick);
    if (mine !== undefined && mine !== hash) s.desync ??= tick;
    if (mine !== undefined || tick < s.base - HASH_EVERY * 4) s.theirs.delete(tick);
  }
}

/** 내가 (p + 1)번보다 앞선 틱 수 (그 플레이어가 보낸 마지막 입력으로 본 것) */
const leadOver = (s: NetSession, p: number): number => netTick(s) - (s.have[p] - s.config.delay);

/** 한 틱 진행: tokens = 이 기기의 이번 틱 입력 (플레이어 번호 없이). 틀린 예측이 있으면 먼저 되감아 다시 돌린다.
 *  stalled 면 이번에는 나아가지 못했다 (상대 입력을 rollback 틱 넘게 못 받았거나, 내가 상대보다 앞서 있어 기다린다). events 는 화면·소리로 낼 이벤트 (다시 돌린 틱에서 새로 난 것 포함) */
export function netAdvance(s: NetSession, tokens: readonly string[]): { state: State; events: GameEvent[]; stalled: boolean } {
  const { local, delay, rollback } = s.config;
  const me = local - 1;
  const events: GameEvent[] = [];
  // 1) 되감기: 예측이 틀린 틱부터 지금까지 다시 돌린다
  const now = netTick(s);
  for (let t = s.dirty; t < now; t++) events.push(...run(s, t));
  s.dirty = Infinity;
  confirm(s);
  // 2) 내 입력은 delay 틱 뒤의 것이다 (처음 delay 틱은 빈 입력). 기다리느라 못 나아간 틱의 입력은 이미 보냈으므로 그대로 두고, 그사이 누른 것은 다음 틱 입력에 합친다
  const mine = (list: string[]) => {
    if (s.config.players > 1) s.unsent.push(list);
    s.inputs[me][s.have[me]++ - s.base] = list;
  };
  while (s.have[me] < now + delay) mine([]);
  const fresh = clean(tokens);
  if (s.have[me] === now + delay) mine((s.last[me] = [...new Set([...s.carry, ...fresh])])), (s.carry = []);
  else s.carry = [...new Set([...s.carry, ...fresh.filter((t) => !/^[@~^]/.test(t) && !s.last[me].includes(t))])]; // 이미 보낸 입력에 없던, 새로 누른 액션만 (자리 토큰은 그때의 것을 쓴다)
  // 3) 나아갈 수 있는가: 입력이 가장 늦은 플레이어보다 rollback 틱까지만 앞서고, 상대보다 한 틱 넘게 앞서 돌고 있으면 한 틱 쉰다
  const predicted = now + 1 - Math.min(...s.have);
  if (predicted > rollback) return { state: netState(s), events, stalled: true };
  if (s.skew.some((ahead, p) => p !== me && ahead >= SKEW_WAIT)) {
    s.skew = s.skew.map((ahead) => ahead - 1); // 한 틱 쉬었으니 그만큼 덜 앞선다
    return { state: netState(s), events, stalled: true };
  }
  events.push(...run(s, now));
  confirm(s);
  return { state: netState(s), events, stalled: false };
}

/** to 번 플레이어에게 보낼 메시지: 그쪽이 아직 못 받은 내 입력 전부 + 내가 받은 데까지(ack) */
export function netPacket(s: NetSession, to: number): NetPacket {
  const me = s.config.local - 1, p = to - 1;
  const start = Math.max(s.acked[p], s.sentBase);
  const hashAt = Math.floor(s.base / HASH_EVERY) * HASH_EVERY;
  const hash = s.hashes.get(hashAt);
  return {
    from: s.config.local,
    start,
    inputs: s.unsent.slice(start - s.sentBase),
    ack: s.have[p],
    lead: leadOver(s, p),
    ...(hash === undefined ? {} : { hash: [hashAt, hash] as [number, string] }),
  };
}

/** 받은 메시지를 세션에 넣는다. 꼴이 틀리면 버리고 false. 예측과 다른 입력이면 다음 netAdvance 가 그 틱부터 다시 돌린다 */
export function netReceive(s: NetSession, raw: unknown): boolean {
  const m = raw as Partial<NetPacket> | null;
  const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;
  if (typeof m !== "object" || m === null || !whole(m.from) || !whole(m.start) || !whole(m.ack) || typeof m.lead !== "number" || !Number.isFinite(m.lead)) return false;
  if (m.from < 1 || m.from > s.config.players || m.from === s.config.local) return false;
  if (!Array.isArray(m.inputs) || m.inputs.length > MAX_PACKET_TICKS || !m.inputs.every((t) => Array.isArray(t) && t.every((x) => typeof x === "string"))) return false;
  const p = m.from - 1, me = s.config.local - 1;
  s.acked[p] = Math.max(s.acked[p], Math.min(m.ack, s.have[me]));
  const got = Math.min(...s.acked.filter((_, q) => q !== me));
  s.unsent.splice(0, got - s.sentBase);
  s.sentBase = Math.max(s.sentBase, got);
  // 이어지는 틱만 받는다 (이미 받은 틱은 건너뛰고, 사이가 빈 메시지는 다음 것이 다시 싣고 온다)
  for (let i = Math.max(0, s.have[p] - m.start); m.start <= s.have[p] && i < m.inputs.length && s.have[p] < netTick(s) + MAX_AHEAD; i++) {
    const tick = s.have[p];
    const tokens = clean(m.inputs[i]);
    if (tick < netTick(s) && !same(s.used[tick - s.base][p], tokens)) s.dirty = Math.min(s.dirty, tick);
    s.inputs[p][tick - s.base] = tokens;
    s.last[p] = tokens;
    s.have[p]++;
  }
  const lead = clamp(m.lead, -MAX_AHEAD, MAX_AHEAD);
  s.skew[p] += ((leadOver(s, p) - lead) / 2 - s.skew[p]) * SKEW_BLEND;
  if (Array.isArray(m.hash) && whole(m.hash[0]) && typeof m.hash[1] === "string" && m.hash[1].length <= MAX_TOKEN_CHARS && m.hash[0] % HASH_EVERY === 0 && m.hash[0] <= netTick(s) + MAX_AHEAD) s.theirs.set(m.hash[0], m.hash[1]);
  return true;
}
