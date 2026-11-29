// 브라우저 런타임: 고정 타임스텝 루프 + 입력 + 오디오/파티클 + 저장 + window.__engine 디버그 API.
// __engine 은 AI가 브라우저 자동화(Playwright/Chrome)로 게임을 조작·관찰하기 위한 공식 인터페이스다.
import { dumpState } from "../sim/ecs.ts";
import { createAudio } from "./audio.ts";
import { createFx } from "./fx.ts";
import { createInput } from "./input.ts";
import { createInspector } from "./inspector.ts";
import { createKeymap, openKeySettings } from "./keys.ts";
import { onlineText, openLobby } from "./lobby.ts";
import type { Link } from "./net.ts";
import { createNet, NET_DEFAULTS, netAdvance, netConfirmed, netPacket, netReceive, netTick, type NetSession } from "../sim/netplay.ts";
import { viewSize } from "../sim/camera.ts";
import { buildFrame, type Frame } from "../sim/draw.ts";
import { createRenderer, type Renderer } from "./renderer.ts";
import { FONT_FAMILY, fontReady } from "./text-layer.ts";
import { blockPageZoom, createTouchPad, shouldShowTouch } from "./touch.ts";
import { createState, hashState, sceneBgm, step } from "../sim/world.ts";
import { createRecords } from "./records.ts";
import { addRound, asPlayLog, packInputs, PLAY_LOG_PREFIX, type PlayLog, type PlayRound } from "../sim/playlog.ts";
import type { GameDef, Scalar, State, SystemRegistry, Vars } from "../sim/types.ts";
import { clampTick, createTimeline, record, stateAt, truncate, withField, withVar } from "../sim/timeline.ts";
import { numVar } from "../sim/vars.ts";

/** def.save.vars 를 localStorage 에 보관. 시뮬레이션은 시작할 때 값만 받는다 (리플레이에도 기록) */
function createSave(def: GameDef) {
  const key = `arona:${def.id}`;
  const keys = def.save?.vars ?? [];
  const pick = (vars: Vars) => Object.fromEntries(keys.filter((k) => k in vars).map((k) => [k, vars[k]]));
  let last = "";
  const load = (): Vars => {
    if (!keys.length) return {};
    try {
      return pick(JSON.parse(localStorage.getItem(key) ?? "{}"));
    } catch {
      return {};
    }
  };
  return {
    load,
    pick,
    write(vars: Vars) {
      if (!keys.length) return;
      const s = JSON.stringify(pick(vars));
      if (s === last) return;
      last = s;
      try {
        localStorage.setItem(key, s);
      } catch {
        /* 저장 불가 환경 (file://, 사생활 보호 모드) 은 무시 */
      }
    },
    clear() {
      try {
        localStorage.removeItem(key);
      } catch {}
    },
  };
}

/** 이 번들을 만든 빌드(커밋). 빌드 도구가 esbuild define 으로 넣는다 (없으면 개발 서버) */
declare const ARONA_BUILD: string | undefined;
const BUILD = typeof ARONA_BUILD === "string" ? ARONA_BUILD : "dev";
/** 사람 플레이 기록 수집 서버 주소. 빌드 도구가 환경 변수 ARONA_RECORDS_URL 을 넣는다 (없으면 수집하지 않는다, engine/browser/records.ts) */
declare const ARONA_RECORDS: string | undefined;
const RECORDS_URL = typeof ARONA_RECORDS === "string" ? ARONA_RECORDS : "";
/** 게임 하나의 플레이 기록 글자 수 상한 (넘으면 오래된 판부터 버린다). localStorage 는 사이트 전체가 약 500만 자를 게임 저장과 함께 쓴다 */
const MAX_PLAY_LOG_CHARS = 300_000;

/** 플레이 기록: 끝난 판(다시 시작·페이지를 떠남)을 localStorage 에 PlayLog 로 쌓는다. 게임 목록 페이지의 "리플레이 내보내기" 가 그대로 내려받는다 */
function createPlays(game: string) {
  const key = PLAY_LOG_PREFIX + game;
  let kept: PlayLog = { game, rounds: [] }; // 저장소를 못 쓰는 환경에서 이 페이지가 기억하는 끝난 판들
  let open: string | undefined; // 저장소 마지막 판이 아직 안 끝난 지금 판이면 그 해시 (다시 쓸 때 덮어쓴다)
  // 끝난 판들 (지금 판은 뺀 것). 쓸 때마다 저장소를 다시 읽는다: 다른 탭이 쌓은 판을 지우지 않게
  const done = (): PlayLog => {
    let log = kept;
    try {
      log = asPlayLog(JSON.parse(localStorage.getItem(key) ?? "null")) ?? kept;
    } catch {
      /* 저장 불가 환경 */
    }
    return open !== undefined && log.rounds.at(-1)?.hash === open ? { game, rounds: log.rounds.slice(0, -1) } : log;
  };
  return {
    /** 끝난 판들 + 지금 판 */
    with: (round: PlayRound): PlayLog => addRound(done(), round, MAX_PLAY_LOG_CHARS),
    /** 지금 판까지 저장한다. ended 면 판이 끝난 것이라 다음 저장부터는 새 판으로 쌓는다 (아니면 같은 판을 덮어쓴다: 페이지를 숨겼다 돌아온 경우) */
    write(round: PlayRound, ended: boolean) {
      let log = addRound(done(), round, MAX_PLAY_LOG_CHARS);
      open = ended ? undefined : round.hash;
      if (ended) kept = log;
      // 저장소가 꽉 찼으면 오래된 판을 절반씩 버리며 다시 쓴다 (새 판은 남긴다)
      for (;;) {
        try {
          localStorage.setItem(key, JSON.stringify(log));
          return;
        } catch {
          if (log.rounds.length <= 1) return;
          log = { game, rounds: log.rounds.slice(Math.ceil(log.rounds.length / 2)) };
        }
      }
    },
  };
}

/** 온라인: 상대 소식이 이만큼(ms) 없으면 끊긴 것으로 본다 */
const ONLINE_SILENCE_MS = 8000;
/** 온라인: 화면이 멈춘 탭에서도 이 간격(ms)으로 소식을 보낸다 (상대가 끊긴 것으로 보지 않게) */
const ONLINE_BEAT_MS = 500;
/** 온라인: 이만큼(틱) 이어서 못 나아가면 "상대를 기다리는 중" 을 띄운다 */
const ONLINE_WAIT_TICKS = 30;
/** 온라인 알림이 떠 있는 시간(ms) */
const ONLINE_NOTE_MS = 6000;

/** __engine.shown() 이 기다리는 프레임 수 상한 (넘으면 그리기가 실패하는 것으로 보고 거부한다) */
const SHOWN_MAX_FRAMES = 600;
/** 캔버스 픽셀 수 상한 (2560×1440) */
const MAX_CANVAS_PIXELS = 2560 * 1440;

export function boot(def: GameDef, systems: SystemRegistry, opts: { seed?: number } = {}) {
  const canvas = document.createElement("canvas");
  const view = viewSize(def);
  canvas.width = view.width;
  canvas.height = view.height;
  canvas.id = "arona-canvas";
  canvas.style.cssText = "display:block;outline:none";
  canvas.tabIndex = 0;
  document.body.append(canvas);
  blockPageZoom();
  // 화면 맞춤: 비율을 지키며 창(모바일은 보이는 영역)에 꽉 차게 키운다. 창 크기·방향이 바뀌면 다시 맞춘다.
  // 캔버스 픽셀 수는 화면에 보이는 크기 × 기기 픽셀 비율 (글자·도형이 선명하게). 게임 좌표는 그대로 view 크기다 (렌더러가 비율을 맞춘다)
  const fit = () => {
    const vv = window.visualViewport;
    const w = vv?.width ?? innerWidth, h = vv?.height ?? innerHeight;
    const s = Math.min(w / view.width, h / view.height);
    const cssW = Math.max(1, Math.floor(view.width * s)), cssH = Math.max(1, Math.floor(view.height * s));
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    // 너무 큰 화면(4K·고배율)은 픽셀 수를 MAX_CANVAS_PIXELS 로 묶는다 (그리기·글자 올리기 비용)
    const k = Math.min(devicePixelRatio || 1, Math.sqrt(MAX_CANVAS_PIXELS / (cssW * cssH)));
    const pw = Math.max(1, Math.round(cssW * k)), ph = Math.max(1, Math.round(cssH * k));
    if (canvas.width !== pw || canvas.height !== ph) (canvas.width = pw), (canvas.height = ph);
  };
  fit();
  addEventListener("resize", fit);
  window.visualViewport?.addEventListener("resize", fit);
  canvas.focus();
  // 렌더러(WebGPU)는 비동기로 만든다 (가져온 PNG 도 이때 푼다). 처음 준비될 때까지 게임은 시작하지 않는다 (loading). 이 브라우저가 WebGPU 를 못 쓰면 안내를 띄운다
  let renderer: Renderer | undefined;
  let rendererState: "pending" | "webgpu" | "unsupported" | "lost" = "pending";
  let loading = true; // 첫 렌더러 결과(성공·미지원)가 나올 때까지. 그동안 틱은 __engine.step 으로만 진행한다
  // 로딩 화면: 풀 이미지가 있는 게임만 띄운다 (없으면 준비가 바로 끝나 깜빡이기만 한다)
  const loadingNote = Object.keys(def.images ?? {}).length ? document.createElement("p") : undefined;
  if (loadingNote) {
    loadingNote.id = "arona-loading";
    loadingNote.style.cssText = `position:fixed;inset:0;margin:0;display:flex;align-items:center;justify-content:center;color:#e2e8f0;font:bold 16px ${FONT_FAMILY};pointer-events:none`;
    loadingNote.textContent = "불러오는 중…";
    document.body.append(loadingNote);
  }
  // 화면을 못 그리면 안내를 띄우고 소리·터치 패드를 끈다 (시뮬레이션과 __engine 은 계속: 테스트·디버깅용)
  const showNotice = (state: "unsupported" | "lost", reason: string, text: string) => {
    rendererState = state;
    renderer = undefined;
    console.error(reason);
    audio.setMuted(true);
    document.querySelectorAll("[data-touchpad]").forEach((el) => el.remove());
    const note = document.createElement("p");
    note.id = "arona-unsupported";
    note.style.cssText = `color:#e2e8f0;font:bold 16px/1.6 ${FONT_FAMILY};text-align:center;max-width:420px;padding:24px`;
    note.textContent = text;
    canvas.replaceWith(note);
  };
  // 장치를 잃으면(드라이버 재시작 등) 같은 캔버스에 다시 만들어 본다. 세 번 실패하면 안내
  let retries = 0;
  let attempt = 0; // 시도 번호: 이전 시도의 늦은 결과·분실 알림은 무시한다
  const start = (): void => {
    const my = ++attempt;
    void Promise.all([createRenderer(canvas, def, (reason) => {
      if (my !== attempt) return;
      renderer = undefined;
      rendererState = "pending";
      console.warn(reason);
      if (++retries <= 3) start();
      else showNotice("lost", reason, "그래픽 장치 연결이 끊겼습니다. 페이지를 새로고침해 주세요.");
    }), fontReady()]).then(([r]) => {
      if (my !== attempt) return; // 그 사이 장치를 잃어 새 시도가 시작됐다
      loading = false;
      loadingNote?.remove();
      if (r.renderer) {
        renderer = r.renderer;
        rendererState = "webgpu";
        draw();
      } else showNotice("unsupported", r.reason, r.cause === "images" ? "게임 그림을 불러오지 못해 게임을 표시할 수 없습니다." : "이 브라우저는 WebGPU 를 지원하지 않아 게임을 표시할 수 없습니다. 최신 Chrome·Edge·Safari 로 열어 주세요.");
    });
  };
  start();
  const urlSeed = Number(new URLSearchParams(location.search).get("seed"));
  let seed = opts.seed ?? (Number.isFinite(urlSeed) && urlSeed ? urlSeed : (Date.now() % 1e9) | 0);
  const save = createSave(def);
  let saved = save.load();
  let state: State = createState(def, seed, saved);
  // 이번 판의 기록 (시작 상태·틱별 입력). at = 지금 state 까지 돌린 틱 수: 되감으면(seek) 기록보다 작고, 거기서 다시 돌리면 그 뒤 기록을 버린다
  let timeline = createTimeline(state);
  let at = 0;
  let edited = false; // 값을 고친 판: 시작 상태(timeline.start)를 리플레이에 함께 남긴다
  const newRound = (s: State, isEdited: boolean) => ((state = s), (timeline = createTimeline(s)), (at = 0), (edited = isEdited));
  let paused = false;
  const audio = createAudio(def);
  const fx = createFx(def);
  let shown: Frame | undefined; // 마지막으로 만든 프레임 (화면 전환이 지난 씬의 마지막 화면으로 쓴다)

  const plays = createPlays(def.id);
  const round = (): PlayRound => ({ build: BUILD, seed, ...(Object.keys(saved).length ? { saved } : {}), ...(edited ? { start: timeline.start } : {}), runs: packInputs(timeline.inputs.slice(0, at)), hash: hashState(state) });
  // 사람이 그만둔 판도 남긴다: 페이지를 숨기거나 떠날 때 지금 판을 저장한다
  // 자동화 브라우저(스모크·썸네일·봇)는 사람이 아니라 묻지도 보내지도 않는다
  const records = createRecords(def.id, navigator.webdriver ? "" : RECORDS_URL);
  const keepRound = (done: boolean) => {
    if (!at) return;
    const r = round();
    plays.write(r, done);
    records.send(r, done);
  };
  addEventListener("pagehide", () => keepRound(false));
  document.addEventListener("visibilitychange", () => document.hidden && keepRound(false));
  const reset = (s = seed) => {
    keepRound(true);
    seed = s;
    saved = save.pick(state.vars); // 이번 판에서 갱신된 저장값으로 다음 판 시작
    newRound(createState(def, seed, saved), false);
    fx.clear();
    shown = undefined; // 지난 판의 화면이 새 판의 화면 전환에 쓰이지 않게
  };
  const keymap = createKeymap(def);
  const input = createInput(def, canvas, keymap.actionOf, () => audio.unlock()); // 브라우저 자동재생 정책: 사용자 입력 후에만 소리
  // 다시 시작 (R, 끝난 화면의 탭·패드 버튼). 온라인 판은 방을 만든 쪽이 새 판을 열어 둘이 함께 다시 시작한다
  const again = () => (online ? online.again() : reset((seed + 1) | 0));
  addEventListener("keydown", (e) => {
    if (e.key === "r" || e.key === "R") again();
  });
  // 게임 종료 화면에서 캔버스를 탭/클릭하면 재시작
  canvas.addEventListener("pointerdown", () => {
    if (state.status !== "playing") again();
  });
  const touchPad = shouldShowTouch() ? createTouchPad(def, input.touch, () => audio.unlock()) : undefined;

  const tick = (actions: string[]) => {
    truncate(timeline, at); // 되감은 자리에서 다시 돌리면 그 뒤 기록은 버린다
    const depth = state.below.length;
    state = step(def, systems, state, actions);
    record(timeline, actions, state);
    at = timeline.inputs.length;
    audio.onEvents(state.events); // step() 으로 진행해도 소리를 낸다 (녹화). 조용히 돌릴 도구는 mute() 한다
    fx.onEvents(state.events, state.scene, shown);
    if (state.below.length !== depth) fx.clearWorld(); // 씬을 올리거나 내리면 카메라가 바뀐다: 지난 씬 자리의 파티클·파문(이번 틱 것도)이 엉뚱한 곳에 그려지지 않게
    save.write(state.vars);
  };
  const draw = () => {
    audio.setMusic(sceneBgm(def, state));
    if (def.volume) audio.setVolume(numVar(state.vars, def.volume));
    touchPad?.update(state);
    if (!renderer) return;
    try {
      shown = buildFrame(def, state, { shake: fx.shakeOffset(), world: fx.cmds().concat(inspector.worldCmds()), measure: renderer.measure });
      renderer.draw(fx.withTransition(shown));
    } catch (e) {
      console.error("그리기 실패 (게임은 계속 돈다):", e); // 렌더 오류가 시뮬레이션 루프를 멈추지 않게
    }
  };
  // 되감기: 이번 판의 n틱째 상태를 보여 준다 (멈춘다). 다시 돌리면 거기서 이어 간다
  const seek = (n: number) => {
    if (online) return; // 온라인 판은 둘이 같은 틱을 돌아야 한다: 되감기·값 고치기는 혼자 하는 판에서만
    at = clampTick(timeline, n);
    paused = true;
    state = stateAt(timeline, def, systems, at);
    fx.clear();
    shown = undefined;
    draw();
  };
  // 값 고치기: 고치면 지금까지의 리플레이가 재현되지 않으므로, 지금까지를 한 판으로 남기고 고친 State 를 시작으로 새 판을 연다
  const edit = (next: State) => {
    if (online) return;
    keepRound(true);
    newRound(next, true);
    draw();
  };
  const inspector = createInspector({
    def,
    canvas,
    state: () => state,
    paused: () => paused,
    ticks: () => ({ at, total: timeline.inputs.length }),
    seek,
    setVar: (name, value) => edit(withVar(state, name, value)),
    setField: (id, path, value) => edit(withField(state, id, path, value)),
    setPaused: (p) => void (paused = p),
    stepOnce: () => {
      if (state.status !== "playing" || online) return;
      tick(input.read());
      fx.update(1 / def.tickRate);
      draw();
    },
  });
  // 온라인 판 (game.json online): 이어진 상대와 같은 판을 넷플레이 세션(engine/sim/netplay.ts)으로 돌린다. 기기마다 한 플레이어 (방을 만든 쪽이 1번), 내 장치는 모두 내 것이다.
  // 판은 방을 만든 쪽이 연다: 시드와 저장값을 보내 둘이 같은 State 에서 시작한다 (저장은 방을 만든 쪽만 쓴다). 되감기·값 고치기·플레이 기록은 혼자 하는 판에서만.
  const note = document.createElement("p");
  note.id = "arona-online-note";
  note.style.cssText = `position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:15;margin:0;padding:6px 14px;border-radius:8px;background:rgba(2,6,23,.85);color:#ffd166;font:bold 14px ${FONT_FAMILY};pointer-events:none`;
  let noteTimer = 0;
  const say = (text: string, ms = 0) => {
    clearTimeout(noteTimer);
    note.textContent = text;
    if (text) document.body.append(note);
    else note.remove();
    if (ms) noteTimer = window.setTimeout(() => say(""), ms);
  };
  const connect = (link: Link, local: number) => {
    const text = onlineText(def, state);
    let session: NetSession | undefined;
    let roundNo = 0;
    let heard = performance.now();
    let waited = 0; // 이어서 못 나아간 틱 수
    let stalls = 0, rollbacks = 0;
    const other = local === 1 ? 2 : 1;
    const begin = (no: number, s: number, sv: Vars) => {
      keepRound(true); // 혼자 하던 판은 여기서 끝난다
      roundNo = no;
      seed = s;
      saved = sv;
      newRound(createState(def, seed, saved), false);
      fx.clear();
      shown = undefined;
      waited = 0;
      session = createNet(def, systems, state, { players: 2, local, ...NET_DEFAULTS });
    };
    const open = (s: number) => {
      const sv = session ? save.pick(netConfirmed(session).vars) : save.load();
      link.send("ctl", { t: "start", round: roundNo + 1, seed: s, saved: sv, build: BUILD, game: def.id });
      begin(roundNo + 1, s, sv);
    };
    const leave = (why: string) => {
      if (online !== me) return;
      online = undefined;
      clearInterval(beat);
      link.close();
      say(why, ONLINE_NOTE_MS);
      saved = save.load(); // 참가한 쪽은 상대의 저장값으로 하던 판이었다: 내 저장값으로 돌아간다
      newRound(createState(def, seed, saved), false);
      fx.clear();
      shown = undefined;
    };
    const send = () => session && link.send("in", { r: roundNo, p: netPacket(session, other) });
    const beat = setInterval(send, ONLINE_BEAT_MS);
    link.onClose = () => leave(text("lost"));
    link.onMessage = (kind, raw) => {
      heard = performance.now();
      const m = (typeof raw === "object" && raw !== null ? raw : {}) as { t?: unknown; r?: unknown; p?: unknown; round?: unknown; seed?: unknown; saved?: unknown; build?: unknown; game?: unknown };
      if (kind === "in") return void (session && m.r === roundNo && netReceive(session, m.p));
      if (m.t === "again" && local === 1) return open((seed + 1) | 0);
      if (m.t !== "start" || local === 1 || typeof m.round !== "number" || m.round <= roundNo || typeof m.seed !== "number" || !Number.isInteger(m.seed)) return;
      if (m.build !== BUILD || m.game !== def.id) return leave(text("version"));
      const sv = typeof m.saved === "object" && m.saved !== null ? (m.saved as Vars) : {};
      begin(m.round, m.seed, Object.fromEntries(Object.entries(save.pick(sv)).filter(([, v]) => ["number", "string", "boolean"].includes(typeof v))));
    };
    const me = {
      local,
      again: () => (local === 1 ? open((seed + 1) | 0) : link.send("ctl", { t: "again" })),
      /** 한 틱: 내 입력을 넣어 나아간다 (상대를 기다리느라 못 나아갈 수도 있다) */
      tick: () => {
        if (!session) return;
        const before = session.dirty;
        const depth = state.below.length;
        const r = netAdvance(session, input.read(1));
        if (before < Infinity) rollbacks++;
        state = r.state;
        audio.onEvents(r.events);
        fx.onEvents(r.events, state.scene, shown);
        if (state.below.length !== depth) fx.clearWorld();
        if (local === 1) save.write(netConfirmed(session).vars);
        waited = r.stalled ? waited + 1 : 0;
        if (r.stalled) stalls++;
        if (waited === ONLINE_WAIT_TICKS) say(text("waiting"));
        else if (!waited && note.textContent === text("waiting")) say("");
        if (session.desync !== undefined) leave(text("desync"));
        else if (state.status !== "playing" && input.anyPadButton()) me.again();
      },
      /** 프레임마다: 상대에게 소식을 보내고, 소식이 끊겼는지 본다 */
      frame: (now: number) => {
        send();
        if (now - heard > ONLINE_SILENCE_MS) leave(text("lost"));
      },
      info: () => ({ local, round: roundNo, tick: session ? netTick(session) : 0, stalls, rollbacks, hashes: Object.fromEntries(session?.hashes ?? []) }),
    };
    online = me;
    if (local === 1) open((Date.now() % 1e9) | 0);
  };
  let online: { local: number; again(): void; tick(): void; frame(now: number): void; info(): { local: number; round: number; tick: number; stalls: number; rollbacks: number; hashes: Record<string, string> } } | undefined;
  const dtMs = 1000 / def.tickRate;
  let acc = 0;
  let last = performance.now();
  const frame = (now: number) => {
    const elapsed = Math.min(250, now - last);
    acc += elapsed;
    last = now;
    if (loading) acc = 0;
    while (!paused && acc >= dtMs) {
      if (online) online.tick();
      else if (state.status === "playing") {
        tick(input.read());
        // 온라인 방 화면: game.json online 이벤트가 나면 연다 (키 설정 화면과 같은 규칙). 이어지면 온라인 판이 시작된다
        if (def.online && state.events.some((e) => e.type === def.online)) {
          paused = true;
          input.clear();
          touchPad?.reset();
          openLobby(def, state, (link, local) => {
            input.clear();
            paused = false;
            if (link && local) connect(link, local);
          });
        }
        // 키 설정 화면: game.json keySettings 이벤트가 나면 연다. 열려 있는 동안 시뮬레이션은 멈춘다 (사람이 실시간으로 할 때만: step() 으로 돌리는 도구·봇에는 뜨지 않는다)
        if (def.keySettings && state.events.some((e) => e.type === def.keySettings)) {
          paused = true;
          input.clear();
          touchPad?.reset();
          openKeySettings(def, keymap, state, () => (input.clear(), (paused = false))); // 열린 동안 __engine.pause() 를 불렀어도 닫으면 이어 간다 (사람이 연 화면이다)
        }
      } else if (input.anyPadButton() && state.tick > 0) reset((seed + 1) | 0);
      acc -= dtMs;
    }
    online?.frame(now);
    if (paused) acc = 0;
    else fx.update(elapsed / 1000);
    draw();
    inspector.update(now, rendererState);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  const api = {
    def,
    getState: () => structuredClone(state),
    /** AI 디버깅용: 저장소(열 배열) 대신 엔티티별로 읽기 쉬운 JSON. id 를 주면 그 엔티티만 */
    dump: (id?: number) => {
      const d = dumpState(state, def);
      return id === undefined ? d : d.entities.find((e) => e.id === id);
    },
    hash: () => hashState(state),
    /** 렌더러 상태: "webgpu" | "pending"(만드는 중) | "unsupported"(이 브라우저에 WebGPU 없음) | "lost"(장치를 잃음) */
    renderer: () => rendererState,
    /** 인스펙터(히트박스·상태 패널) 켜기/끄기. 인자 없으면 현재 상태 */
    inspect: (on?: boolean) => (on === undefined ? inspector.enabled : (inspector.enabled = on)),
    pause: () => void (paused = true),
    resume: () => void (paused = false),
    reset: (s?: number) => (online ? online.again() : reset(s)),
    /** 일시정지 상태에서 n틱 진행 (AI가 결정론적으로 조작할 때). 포인터는 "@x,y" 액션으로 (화면 좌표) */
    step: (n = 1, actions: string[] = []) => {
      for (let i = 0; i < n && state.status === "playing" && !online; i++) {
        tick(actions);
        fx.update(1 / def.tickRate);
      }
      draw();
      return api.getState();
    },
    /** 되감기: 이번 판의 n틱째(0 ~ 지금까지 돌린 틱 수) 상태로 가서 멈춘다. 거기서 step·resume 하면 그 뒤 기록을 버리고 이어 간다 */
    seek: (n: number) => (seek(n), api.getState()),
    /** 변수 값을 고친다 (같은 타입만). 고친 State 가 새 리플레이의 시작이 된다 (exportReplay 의 그 판에 start 로 남는다) */
    setVar: (name: string, value: Scalar) => (edit(withVar(state, name, value)), api.getState()),
    /** 엔티티 값을 고친다: path 는 pos.x·vel.y 같은 코어 값이나 "컴포넌트.필드". 고친 State 가 새 리플레이의 시작이 된다 */
    setField: (id: number, path: string, value: Scalar) => (edit(withField(state, id, path, value)), api.getState()),
    /** 지금 상태를 그린 프레임이 화면에 오르면 끝나는 Promise (일시정지 중에 스크린샷을 찍기 전에 기다린다. 화면 출력은 한두 프레임 늦고 readback 출력은 더 늦다) */
    shown: () =>
      new Promise<void>((done, fail) => {
        // 지금 오르는 중인 프레임은 이전 상태일 수 있다: 그 뒤에 그린 프레임까지 두 장이 오른 다음 프레임에 끝낸다
        let on = renderer, until = (on?.presented() ?? 0) + 2, frames = 0;
        const wait = () => {
          if (!renderer) return done(); // 화면을 못 그리는 상태 (안내를 띄웠거나 장치를 다시 만드는 중)
          if (renderer !== on) (on = renderer), (until = on.presented() + 2); // 렌더러를 다시 만들었다: 새 렌더러의 프레임으로 다시 센다
          if (on.presented() >= until) return void requestAnimationFrame(() => done());
          if (++frames > SHOWN_MAX_FRAMES) return fail(new Error(`shown: ${SHOWN_MAX_FRAMES}프레임을 기다려도 화면에 오르지 않았다 (그리기가 실패하고 있다: 콘솔 오류를 본다)`));
          requestAnimationFrame(wait);
        };
        wait();
      }),
    mute: (m = true) => audio.setMuted(m),
    /** 게임 소리(효과음+음악)를 MediaStream 으로 (npm run record 가 화면과 함께 녹화) */
    audioStream: () => audio.stream(),
    /** 지금 재생 중인 배경음악 이름 (오디오가 잠겨 있으면 undefined) */
    music: () => audio.music,
    /** 지금 나가는 소리 크기 0~1 */
    volume: () => audio.level,
    /** 지금 키 표 (액션 → 키들). 키 설정에서 바꾼 값이 반영된다 */
    keys: () => keymap.all(),
    /** 액션의 키를 바꾼다 (키 설정 화면과 같은 동작, 이 브라우저에 저장) */
    rebind: (action: string, key: string) => keymap.set(action, key),
    /** 바꾼 키를 지우고 기본 키(game.json)로 */
    resetKeys: () => keymap.reset(),
    /** 지금 보이는 터치 조작 배치 { move, buttons } (터치 화면이 아니면 undefined, ?touch=1 로 켠다) */
    touch: () => touchPad?.layout(),
    /** 화면에 떠 있는 파티클 수 */
    particles: () => fx.count,
    /** 저장 데이터 삭제 (다음 reset 부터 기본값) */
    clearSave: () => {
      if (online) return;
      keepRound(true);
      save.clear();
      saved = {};
      newRound(createState(def, seed, {}), false);
      fx.clear();
      shown = undefined;
    },
    /** 온라인 판의 상태 (혼자 하는 판이면 undefined): 내 플레이어 번호, 판 번호, 세션 틱, 기다린·되감은 횟수, 확정된 틱의 해시들 (두 기기의 같은 틱 해시가 같아야 한다) */
    online: () => online?.info(),
    /** 플레이 기록: 이 브라우저에 쌓인 지난 판들 + 지금 판(마지막). 파일로 저장 → `npm run sim -- <game> --replay file.json` 으로 재현 */
    exportReplay: (): PlayLog => plays.with(round()),
  };
  (window as Window & { __engine?: typeof api }).__engine = api;
  return api;
}
