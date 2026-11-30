// 온라인 판 (game.json online): 이어진 상대와 같은 판을 넷플레이 세션(engine/sim/netplay.ts)으로 돌린다. 기기마다 한 플레이어 (방을 만든 쪽이 1번), 내 장치는 모두 내 것이다.
// 판은 방을 만든 쪽이 연다: 시드와 저장값을 보내 둘이 같은 State 에서 시작한다 (저장은 방을 만든 쪽만 쓴다). 되감기·값 고치기·플레이 기록은 혼자 하는 판에서만 된다.
import { createNet, NET_DEFAULTS, netAdvance, netConfirmed, netPacket, netReceive, netTick, type NetSession } from "../sim/netplay.ts";
import type { GameDef, GameEvent, State, SystemRegistry, Vars } from "../sim/types.ts";
import { onlineText } from "./lobby.ts";
import type { Link } from "./net.ts";
import { FONT_FAMILY } from "./text-layer.ts";

/** 상대 소식이 이만큼(ms) 없으면 끊긴 것으로 본다 */
const SILENCE_MS = 8000;
/** 화면이 멈춘 탭에서도 이 간격(ms)으로 소식을 보낸다 (상대가 끊긴 것으로 보지 않게) */
const BEAT_MS = 500;
/** 이만큼(틱) 이어서 못 나아가면 "상대를 기다리는 중" 을 띄운다 */
const WAIT_TICKS = 30;
/** 알림이 떠 있는 시간(ms) */
const NOTE_MS = 6000;

/** 온라인 판이 브라우저 런타임(browser.ts)에 시키는 일 */
export interface OnlineHost {
  def: GameDef;
  systems: SystemRegistry;
  /** 이 번들의 빌드: 상대와 같아야 같은 판을 돌 수 있다 */
  build: string;
  /** 이 기기의 이번 틱 입력 (모든 장치가 한 플레이어의 것) */
  readInput(): string[];
  padPressed(): boolean;
  /** 지금 시각 (ms): 상대 소식이 끊겼는지 재는 데만 쓴다 */
  now(): number;
  loadSave(): Vars;
  pickSave(vars: Vars): Vars;
  writeSave(vars: Vars): void;
  /** 새 판을 연다 (하던 판은 끝난다). 시작 State 를 돌려준다 */
  begin(seed: number, saved: Vars): State;
  /** 한 틱 나아간(또는 기다린) 뒤의 화면 State 와 새로 난 이벤트 */
  show(state: State, events: GameEvent[]): void;
  /** 온라인 판이 끝났다 (끊김·어긋남·버전 다름): 혼자 하는 판으로 돌아간다 */
  left(): void;
}

export interface Online {
  /** 다시 시작: 방을 만든 쪽이 새 판을 열어 둘이 함께 다시 시작한다 */
  again(): void;
  /** 한 틱: 내 입력을 넣어 나아간다 (상대를 기다리느라 못 나아갈 수도 있다) */
  tick(): void;
  /** 프레임마다: 상대에게 소식을 보내고, 소식이 끊겼는지 본다 */
  frame(now: number): void;
  /** __engine.online() 이 주는 값 */
  info(): { local: number; round: number; tick: number; stalls: number; rollbacks: number; hashes: Record<string, string> };
}

/** 화면 위쪽의 한 줄 알림 (기다리는 중·끊김) */
let note: HTMLParagraphElement | undefined;
let noteTimer = 0;
function say(text: string, ms = 0) {
  note ??= document.createElement("p"); // 처음 쓸 때 만든다 (온라인 판이 없는 빌드에서 이 파일이 통째로 빠지게)
  note.id = "arona-online-note";
  note.style.cssText = `position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:15;margin:0;padding:6px 14px;border-radius:8px;background:rgba(2,6,23,.85);color:#ffd166;font:bold 14px ${FONT_FAMILY};pointer-events:none`;
  clearTimeout(noteTimer);
  note.textContent = text;
  if (text) document.body.append(note);
  else note.remove();
  if (ms) noteTimer = window.setTimeout(() => say(""), ms);
}

/** 이어진 상대(link)와 온라인 판을 시작한다. local = 내 플레이어 번호 (1 = 방을 만든 쪽) */
export function createOnline(host: OnlineHost, link: Link, local: number, firstSeed: number): Online {
  const { def } = host;
  let text = onlineText(def, { vars: def.vars });
  let session: NetSession | undefined;
  let round = 0;
  let seed = firstSeed;
  let live = true;
  let heard = host.now();
  let waited = 0; // 이어서 못 나아간 틱 수
  let stalls = 0, rollbacks = 0;
  const other = local === 1 ? 2 : 1;
  const begin = (no: number, s: number, saved: Vars) => {
    round = no;
    seed = s;
    waited = 0;
    const start = host.begin(seed, saved);
    text = onlineText(def, start);
    session = createNet(def, host.systems, start, { players: 2, local, ...NET_DEFAULTS });
  };
  /** 방을 만든 쪽: 새 판을 열고 상대에게 알린다. 저장값은 확정된 State 의 것 */
  const open = (s: number) => {
    const saved = session ? host.pickSave(netConfirmed(session).vars) : host.loadSave();
    link.send("ctl", { t: "start", round: round + 1, seed: s, saved, build: host.build, game: def.id });
    begin(round + 1, s, saved);
  };
  const leave = (why: string) => {
    if (!live) return;
    live = false;
    clearInterval(beat);
    link.close();
    say(why, NOTE_MS);
    host.left();
  };
  const send = () => session && link.send("in", { r: round, p: netPacket(session, other) });
  const beat = setInterval(send, BEAT_MS);
  const again = () => (local === 1 ? open((seed + 1) | 0) : link.send("ctl", { t: "again", round }));
  link.listen(
    (kind, raw) => {
      if (!live) return;
      heard = host.now();
      const m: Record<string, unknown> = typeof raw === "object" && raw !== null ? { ...raw } : {};
      if (kind === "in") return void (session && m.r === round && netReceive(session, m.p));
      // 다시 시작 요청은 지금 판의 것만 듣는다 (누르고 있는 동안 여러 번 와도 판은 한 번만 다시 열린다)
      if (m.t === "again") return void (local === 1 && m.round === round && open((seed + 1) | 0));
      if (m.t !== "start" || local === 1 || typeof m.round !== "number" || m.round <= round || typeof m.seed !== "number" || !Number.isInteger(m.seed)) return;
      if (m.build !== host.build || m.game !== def.id) return leave(text("version"));
      const saved = typeof m.saved === "object" && m.saved !== null ? Object.entries(m.saved) : [];
      begin(m.round, m.seed, host.pickSave(Object.fromEntries(saved.filter(([, v]) => ["number", "string", "boolean"].includes(typeof v)))));
    },
    () => leave(text("lost")),
  );
  if (local === 1) open(seed);
  return {
    again,
    tick: () => {
      if (!session || !live) return;
      if (session.dirty < Infinity) rollbacks++;
      const r = netAdvance(session, host.readInput());
      host.show(r.state, r.events);
      if (local === 1) host.writeSave(netConfirmed(session).vars);
      waited = r.stalled ? waited + 1 : 0;
      if (r.stalled) stalls++;
      if (waited === WAIT_TICKS) say(text("waiting"));
      else if (!waited && note?.textContent === text("waiting")) say("");
      if (session.desync !== undefined) leave(text("desync"));
      else if (r.state.status !== "playing" && host.padPressed()) again();
    },
    frame: (now) => {
      if (!live) return;
      send();
      if (now - heard > SILENCE_MS) leave(text("lost"));
    },
    info: () => ({ local, round, tick: session ? netTick(session) : 0, stalls, rollbacks, hashes: Object.fromEntries(session?.hashes ?? []) }),
  };
}
