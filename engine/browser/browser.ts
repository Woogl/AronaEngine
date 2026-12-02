// 브라우저 런타임: 고정 타임스텝 루프 + 입력 + 오디오/파티클 + 저장 + window.__engine 디버그 API.
// __engine 은 AI가 브라우저 자동화(Playwright/Chrome)로 게임을 조작·관찰하기 위한 공식 인터페이스다.
import { createAdapt } from "./adapt.ts";
import { dumpState } from "../sim/ecs.ts";
import { createAudio } from "./audio.ts";
import { createFeel } from "./feel.ts";
import { createFx } from "./fx.ts";
import { createGhosts } from "./ghost.ts";
import { createInput } from "./input.ts";
import { createInspector } from "./inspector.ts";
import { createKeymap, openKeySettings } from "./keys.ts";
import { openLobby } from "./lobby.ts";
import type { Link } from "./net.ts";
import { createOnline, type Online } from "./online.ts";
import { orbitView, screenFrame, seenBy, viewSize } from "../sim/camera.ts";
import { buildFrame, cursorCmds, type Frame, type GameView } from "../sim/draw.ts";
import { createRenderer, type Renderer } from "./renderer.ts";
import { FONT_FAMILY, fontReady } from "./text-layer.ts";
import { blockPageZoom, createTouchPad, shouldShowTouch } from "./touch.ts";
import { trackInputDevice } from "./device.ts";
import { applySaves, saveInfo, type SaveStore } from "../sim/save.ts";
import { createState, hashState, musicClock, sceneDef, step } from "../sim/world.ts";
import { createRecords } from "./records.ts";
import { createShareUi, decodeShared, encodeShared, SHARE_HASH, type SharedRound } from "./share.ts";
import { framed, gameSaveKeys, store } from "./store.ts";
import { migrateSaves } from "./save-from.ts";
import { addRound, asPlayLog, packInputs, PLAY_LOG_PREFIX, unpackRuns, type PlayLog, type PlayRound } from "../sim/playlog.ts";
import type { GameDef, Scalar, State, SystemRegistry, Vars } from "../sim/types.ts";
import { clampTick, createTimeline, record, stateAt, truncate, withField, withVar } from "../sim/timeline.ts";
import { clamp } from "../sim/math.ts";
import { numVar } from "../sim/vars.ts";

/** 저장을 localStorage 에 보관: def.save.vars 변수(키 arona:<id>)와 진행 저장 슬롯(키 arona:<id>:slot<n>). 시뮬레이션은 시작할 때 값만 받는다 (리플레이에도 기록) */
function createSave(def: GameDef) {
  const { vars: key, slot: slotKey } = gameSaveKeys(def.id);
  const keys = def.save?.vars ?? [];
  const pick = (vars: Vars) => Object.fromEntries(keys.filter((k) => k in vars).map((k) => [k, vars[k]]));
  let last = "";
  const load = (): Vars => {
    if (!keys.length) return {};
    try {
      return pick(JSON.parse(store.get(key) ?? "{}"));
    } catch {
      return {};
    }
  };
  /** 진행 저장 슬롯 (applySaves 가 쓴다). 못 읽거나 못 쓰는 환경에서는 빈 슬롯처럼 군다 */
  const slots: SaveStore = {
    read(slot) {
      try {
        return JSON.parse(store.get(slotKey(slot)) ?? "null");
      } catch {
        return undefined;
      }
    },
    write(slot, data) {
      try {
        store.set(slotKey(slot), JSON.stringify(data));
      } catch {
        /* 저장 불가 환경·용량 초과는 무시 (슬롯 요약은 다음 판 시작 때 실제 저장소로 다시 맞춰진다) */
      }
    },
  };
  return {
    load,
    pick,
    slots,
    /** 슬롯 요약 (createState 의 slots): 지금 읽을 수 있는 저장만 */
    slotInfo: (): (Vars | null)[] => Array.from({ length: def.save?.slots ?? 0 }, (_, i) => saveInfo(def, slots.read(i + 1))),
    write(vars: Vars) {
      if (!keys.length) return;
      const s = JSON.stringify(pick(vars));
      if (s === last) return;
      last = s;
      try {
        store.set(key, s);
      } catch {
        /* 저장 불가 환경 (file://, 사생활 보호 모드) 은 무시 */
      }
    },
    clear() {
      try {
        store.remove(key);
        for (let slot = 1; slot <= (def.save?.slots ?? 0); slot++) store.remove(slotKey(slot));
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
/** 온라인 판 코드를 싣는가. 빌드가 game.json online 이 없으면 false 를 넣는다 (engine/browser/parts.ts) */
declare const ARONA_ONLINE: boolean | undefined;
/** 게임 하나의 플레이 기록 글자 수 상한 (넘으면 오래된 판부터 버린다). localStorage 는 사이트 전체가 약 500만 자를 게임 저장과 함께 쓴다 */
const MAX_PLAY_LOG_CHARS = 300_000;

/** 플레이 기록: 끝난 판(다시 시작·페이지를 떠남)을 localStorage 에 PlayLog 로 쌓는다. __engine.exportReplay() 가 여기에 지금 판을 더해 돌려준다 */
function createPlays(game: string) {
  const key = PLAY_LOG_PREFIX + game;
  let kept: PlayLog = { game, rounds: [] }; // 저장소를 못 쓰는 환경에서 이 페이지가 기억하는 끝난 판들
  let open: string | undefined; // 저장소 마지막 판이 아직 안 끝난 지금 판이면 그 해시 (다시 쓸 때 덮어쓴다)
  // 끝난 판들 (지금 판은 뺀 것). 쓸 때마다 저장소를 다시 읽는다: 다른 탭이 쌓은 판을 지우지 않게
  const done = (): PlayLog => {
    let log = kept;
    try {
      log = asPlayLog(JSON.parse(store.get(key) ?? "null")) ?? kept;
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
          store.set(key, JSON.stringify(log));
          return;
        } catch {
          if (log.rounds.length <= 1) return;
          log = { game, rounds: log.rounds.slice(Math.ceil(log.rounds.length / 2)) };
        }
      }
    },
  };
}

/** __engine.shown() 이 기다리는 시간 상한 ms (넘으면 그리기가 실패하는 것으로 보고 거부한다).
 *  프레임 수로 세지 않는다: 소프트웨어 GPU(CI)는 큰 3D 화면 한 장에 몇 초가 걸려, 느릴 뿐인 그리기를 실패로 잘못 본다 */
const SHOWN_MAX_MS = 60_000;
/** 캔버스 픽셀 수 상한 (2560×1440) */
const MAX_CANVAS_PIXELS = 2560 * 1440;

/** view: 게임이 직접 그리는 것 (games/<분류>/<id>/view.ts 의 view, 없으면 엔진 그림만) */
export function boot(def: GameDef, systems: SystemRegistry, opts: { seed?: number; view?: GameView } = {}) {
  const opened = performance.now();
  try {
    migrateSaves(def, store); // id 를 바꾼 게임: 새 id 에 아직 없는 저장을 옛 id 에서 옮겨 온다 (저장·키 설정을 읽기 전에, 이미 있으면 아무것도 안 한다)
  } catch {
    /* 저장소를 못 쓰는 환경 (사생활 보호 모드·용량 초과) 은 무시 */
  }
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
  // 적응 해상도 (adapt.ts): GPU 가 프레임을 그리기 벅차면 픽셀 수를 줄인다. 자동화 브라우저(스모크·썸네일·벤치)는 스크린샷·측정이 흔들리지 않게 늘 1
  const adapt = navigator.webdriver ? undefined : createAdapt();
  let renderScale = 1;
  // view.expand 면 창을 꽉 채우고 view 둘레를 더 그린다 (aspect: 그리는 화면의 가로/세로)
  let aspect: number | undefined;
  const fit = () => {
    const vv = window.visualViewport;
    const w = vv?.width ?? innerWidth, h = vv?.height ?? innerHeight;
    const s = Math.min(w / view.width, h / view.height);
    const cssW = Math.max(1, Math.floor(def.view?.expand ? w : view.width * s)), cssH = Math.max(1, Math.floor(def.view?.expand ? h : view.height * s));
    aspect = def.view?.expand ? cssW / cssH : undefined;
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    // 너무 큰 화면(4K·고배율)은 픽셀 수를 MAX_CANVAS_PIXELS 로 묶는다 (그리기·글자 올리기 비용)
    const k = Math.min(devicePixelRatio || 1, Math.sqrt(MAX_CANVAS_PIXELS / (cssW * cssH))) * renderScale;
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
  const params = new URLSearchParams(location.search);
  const urlSeed = Number(params.get("seed"));
  let seed = opts.seed ?? (Number.isFinite(urlSeed) && urlSeed ? urlSeed : (Date.now() % 1e9) | 0);
  const save = createSave(def);
  let saved = save.load();
  let slots = save.slotInfo();
  /** 새 판: 저장된 변수와 지금 슬롯 요약으로 시작한다 */
  const fresh = (): State => createState(def, seed, saved, (slots = save.slotInfo()));
  let state: State = createState(def, seed, saved, slots);
  // 이번 판의 기록 (시작 상태·틱별 입력). at = 지금 state 까지 돌린 틱 수: 되감으면(seek) 기록보다 작고, 거기서 다시 돌리면 그 뒤 기록을 버린다
  let timeline = createTimeline(state);
  let at = 0;
  let edited = false; // 값을 고친 판: 시작 상태(timeline.start)를 리플레이에 함께 남긴다
  const ghosts = createGhosts(def); // 최고 기록 고스트 (game.json ghost)
  const feel = createFeel(def); // 히트스톱·진동 (game.json hitStop·vibrate)
  // 공유된 판 보기 (주소 #replay=…, game.json share): 입력 대신 그 판의 입력을 틱마다 넣는다. 보는 동안은 저장·기록·고스트를 남기지 않는다
  let watch: { shared: SharedRound; inputs: string[][]; differs: boolean } | undefined;
  let rewound = false; // 이번 판을 되감은 적이 있다 (값을 고친 판·불러온 판과 함께 고스트 기록으로 남기지 않는다)
  const newRound = (s: State, isEdited: boolean) => ((state = s), (timeline = createTimeline(s)), (at = 0), (edited = isEdited), (rewound = false), ghosts?.clear(), feel?.clear());
  let paused = false;
  const audio = createAudio(def);
  const fx = createFx(def);
  let shown: Frame | undefined; // 마지막으로 만든 프레임 (화면 전환이 지난 씬의 마지막 화면으로 쓴다)
  let me = 1; // 이 기기의 플레이어 (온라인이면 방에서 받은 번호): 그 플레이어의 카메라·값으로 그린다
  const ownView = !!def.camera?.perPlayer || Object.values(def.scenes ?? {}).some((sc) => !!sc?.camera?.perPlayer); // camera.perPlayer: 기기마다 제 플레이어 화면

  const plays = createPlays(def.id);
  const round = (): PlayRound => ({ build: BUILD, seed, ...(Object.keys(saved).length ? { saved } : {}), ...(slots.some((v) => v) ? { slots } : {}), ...(edited ? { start: timeline.start } : {}), runs: packInputs(timeline.inputs.slice(0, at)), hash: hashState(state) });
  // 사람이 그만둔 판도 남긴다: 페이지를 숨기거나 떠날 때 지금 판을 저장한다
  // 자동화 브라우저(스모크·썸네일·봇)는 사람이 아니라 묻지도 보내지도 않는다
  const records = createRecords(def.id, navigator.webdriver ? "" : RECORDS_URL);
  const keepRound = (done: boolean) => {
    if (!at || watch) return;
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
    newRound(fresh(), false);
    fx.clear();
    shown = undefined; // 지난 판의 화면이 새 판의 화면 전환에 쓰이지 않게
  };
  const keymap = createKeymap(def);
  const input = createInput(def, canvas, keymap.actionOf, () => audio.unlock(), () => sceneDef(def, state.scene), () => (def.lookSpeed ? clamp(numVar(state.vars, def.lookSpeed), 10, 400) : 100)); // 브라우저 자동재생 정책: 사용자 입력 후에만 소리. 마우스 쓰는 법은 지금 씬의 것
  // 다시 시작 (R, 끝난 화면의 탭·패드 버튼). 온라인 판은 방을 만든 쪽이 새 판을 열어 둘이 함께 다시 시작한다
  const again = () => (online ? online.again() : watch ? startWatch(watch.shared) : reset((seed + 1) | 0));
  addEventListener("keydown", (e) => {
    if (e.key === "r" || e.key === "R") again();
  });
  // 게임 종료 화면에서 캔버스를 탭/클릭하면 재시작
  canvas.addEventListener("pointerdown", () => {
    if (state.status !== "playing") again();
  });
  const touchPad = shouldShowTouch() ? createTouchPad(def, input.touch, () => audio.unlock()) : undefined;
  const device = trackInputDevice(touchPad ? "touch" : "keys"); // 조작 안내 글을 고르는 마지막 입력 장치 (State 밖)

  const tick = (actions: string[]) => {
    truncate(timeline, at); // 되감은 자리에서 다시 돌리면 그 뒤 기록은 버린다
    const depth = state.below.length;
    state = step(def, systems, state, actions);
    record(timeline, actions, state);
    at = timeline.inputs.length;
    ghosts?.tick(state, !watch && !edited && !rewound); // 고스트는 처음부터 그대로 한 판만 남긴다
    audio.onEvents(state.events); // step() 으로 진행해도 소리를 낸다 (녹화). 조용히 돌릴 도구는 mute() 한다
    fx.onEvents(state.events, state, shown);
    if (state.below.length !== depth) fx.clearWorld(); // 씬을 올리거나 내리면 카메라가 바뀐다: 지난 씬 자리의 파티클·파문(이번 틱 것도)이 엉뚱한 곳에 그려지지 않게
    if (watch) {
      // 공유된 판: 입력을 다 넣은 State 가 공유한 쪽의 끝 State 와 같은지 본다 (게임이 바뀌었으면 다르게 흘러간다). 그 전에 판이 끝나도 다르다
      if (at === watch.inputs.length) watch.differs ||= hashState(state) !== watch.shared.round.hash;
      else if (state.status !== "playing" && at < watch.inputs.length) watch.differs = true;
      return; // 보는 사람의 저장·진행 슬롯은 건드리지 않는다
    }
    save.write(state.vars);
    // 진행 저장: 저장은 슬롯에 담고, 불러오면 지금까지를 한 판으로 남기고 불러온 State 를 시작으로 새 판을 연다 (값 고치기와 같다: 이 판의 입력만으로는 재현되지 않는다)
    const loaded = applySaves(def, state, save.slots);
    if (loaded !== state) {
      keepRound(true);
      newRound(loaded, true);
      fx.clear();
      shown = undefined;
    }
  };
  const draw = () => {
    if (def.volume) audio.setVolume("master", numVar(state.vars, def.volume));
    if (def.musicVolume) audio.setVolume("music", numVar(state.vars, def.musicVolume));
    if (def.sfxVolume) audio.setVolume("sfx", numVar(state.vars, def.sfxVolume));
    audio.setMusic(musicClock(def, state));
    touchPad?.update(state);
    shareUi?.update(state, { watch: watch && { done: at >= watch.inputs.length || state.status !== "playing", differs: watch.differs }, canShare: canShare() });
    if (!renderer) return;
    try {
      // game.json cursor 가 있는 씬은 브라우저 화살표를 숨기고 그 그림을 그린다
      const custom = !!sceneDef(def, state.scene).cursor;
      const cursor = custom ? input.cursorAt() : undefined;
      const css = custom ? "none" : "";
      if (canvas.style.cursor !== css) canvas.style.cursor = css;
      const eye = seenBy(state, me); // 이 기기의 플레이어 카메라 (camera.perPlayer)
      shown = buildFrame(def, ghosts && !watch ? ghosts.view(state) : state, { aspect, shake: fx.shakeOffset(), world: fx.cmds(orbitView(sceneDef(def, state.scene), eye.camera, eye.vars)), overlay: inspector.worldCmds(), view: opts.view && ((l) => opts.view!(l, { seconds: (performance.now() - opened) / 1000 })), measure: renderer.measure, device: device.current(), player: me });
      const frame = fx.withScreenFx(shown); // 커서는 전환 연출 위에, 지금 자리에
      renderer.draw(cursor ? { ...frame, cmds: frame.cmds.concat(cursorCmds(def, state, cursor, aspect)) } : frame);
    } catch (e) {
      console.error("그리기 실패 (게임은 계속 돈다):", e); // 렌더 오류가 시뮬레이션 루프를 멈추지 않게
    }
  };
  // 되감기: 이번 판의 n틱째 상태를 보여 준다 (멈춘다). 다시 돌리면 거기서 이어 간다
  const seek = (n: number) => {
    if (online) return; // 온라인 판은 둘이 같은 틱을 돌아야 한다: 되감기·값 고치기는 혼자 하는 판에서만
    at = clampTick(timeline, n);
    rewound = true;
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
      const mine = input.read(ownView ? 1 : undefined);
      tick(watch ? (watch.inputs[at] ?? []) : mine);
      fx.emit(state, 1 / def.tickRate);
      fx.update(1 / def.tickRate, state);
      draw();
    },
  });
  // 온라인 판 (game.json online, engine/browser/online.ts): 이어지면 틱을 넷플레이 세션이 돌린다. 되감기·값 고치기·플레이 기록은 혼자 하는 판에서만 된다
  let online: Online | undefined;
  const connect = (link: Link, local: number) => {
    me = local;
    if (typeof ARONA_ONLINE === "undefined" || ARONA_ONLINE)
      online = createOnline(
      {
        def,
        systems,
        build: BUILD,
        readInput: () => input.read(1),
        padPressed: () => input.anyPadButton(),
        now: () => performance.now(),
        loadSave: save.load,
        pickSave: save.pick,
        writeSave: save.write,
        begin: (s, sv) => {
          keepRound(true); // 혼자 하던 판은 여기서 끝난다 (온라인 판은 기록하지 않는다)
          seed = s;
          saved = sv;
          slots = [];
          newRound(createState(def, seed, saved), false); // 온라인 판은 진행 저장을 하지 않는다 (슬롯은 모두 빈 것으로 시작하고 담지도 않는다)
          fx.clear();
          shown = undefined;
          return state;
        },
        show: (next, events) => {
          const depth = state.below.length;
          state = next;
          audio.onEvents(events);
          fx.onEvents(events, seenBy(state, me), shown);
          feel?.onEvents(events, performance.now(), { stop: false, buzz: true });
          if (state.below.length !== depth) fx.clearWorld();
        },
        left: () => {
          online = undefined;
          me = 1;
          saved = save.load(); // 참가한 쪽은 상대의 저장값으로 하던 판이었다: 내 저장값으로 돌아간다
          newRound(fresh(), false);
          fx.clear();
          shown = undefined;
        },
      },
      link,
      local,
      (Date.now() % 1e9) | 0,
    );
  };
  // 기록 공유: 지금 판(끝난 판)을 담은 주소. 값을 고친 판·불러온 판(시작 State 가 크다)·온라인 판·남의 판은 공유하지 않는다
  // 격리 틀 안 커뮤니티 게임은 공유하지 않는다: 틀 안 주소(play/<id>.html)는 밖에서 열면 틀로 돌아가며 #replay 를 잃는다
  const canShare = () => !!def.share && !framed && !edited && !online && !watch && at > 0;
  const shareLink = async (): Promise<string | undefined> => {
    if (!canShare()) return undefined;
    const shared: SharedRound = { game: def.id, round: round() };
    return location.href.split(/[?#]/)[0] + SHARE_HASH + (await encodeShared(shared));
  };
  const startWatch = (shared: SharedRound) => {
    keepRound(true);
    const r = shared.round;
    watch = { shared, inputs: unpackRuns(r.runs), differs: false };
    seed = r.seed;
    newRound(createState(def, r.seed, r.saved ?? {}, r.slots ?? []), false);
    fx.clear();
    shown = undefined;
  };
  const shareUi = def.share ? createShareUi(def, {
    link: shareLink,
    again: () => watch && startWatch(watch.shared),
    play: () => {
      // 직접 하기: 주소에서 공유한 판을 지우고 내 저장값으로 새 판
      history.replaceState(null, "", location.href.split("#")[0]);
      watch = undefined;
      saved = save.load();
      seed = (Date.now() % 1e9) | 0;
      newRound(fresh(), false);
      fx.clear();
      shown = undefined;
    },
  }) : undefined;
  // 주소에 공유된 판이 있으면 (처음 열 때, 같은 탭에 공유 주소를 붙여 넣었을 때) 풀어서 본다. 온라인 판 중에는 보지 않는다
  let decoding = 0;
  const watchFromHash = () => {
    if (!def.share || online || !location.hash.startsWith(SHARE_HASH)) return;
    const my = ++decoding; // 판을 풀 때까지 시뮬레이션을 세운다 (paused 와 따로: 그 사이 다른 화면·도구가 멈춘 것을 풀지 않게)
    void decodeShared(location.hash.slice(SHARE_HASH.length)).then((r) => {
      if (my !== decoding) return;
      decoding = 0;
      if (r && r.game === def.id && !online) startWatch(r);
    });
  };
  watchFromHash();
  addEventListener("hashchange", watchFromHash);
  const dtMs = 1000 / def.tickRate;
  let acc = 0;
  let last = performance.now();
  const frame = (now: number) => {
    const elapsed = Math.min(250, now - last);
    acc += elapsed;
    const scale = renderer ? (adapt?.frame(now - last, renderer.gpuMs()) ?? 1) : renderScale;
    if (adapt && renderer) fx.budget(now - last, renderer.gpuMs()); // 파티클 상한도 같은 GPU 시간으로 맞춘다 (자동화 브라우저는 그대로)
    if (scale !== renderScale) (renderScale = scale), fit();
    last = now;
    if (loading || feel?.frozen(now)) acc = 0; // 히트스톱 동안 흐른 시간은 따라잡지 않는다 (멈췄다가 그대로 이어 간다)
    while (!paused && !decoding && acc >= dtMs && !feel?.frozen(now)) {
      if (online) online.tick();
      else if (state.status === "playing") {
        const mine = input.read(ownView ? 1 : undefined); // 공유된 판을 보는 동안에도 읽어 둔다 (누른 순간이 쌓이지 않게). 기기마다 제 화면인 게임은 혼자 할 때 한 명뿐이다 (둘째 패드가 안 보이는 2번이 되지 않게)
        tick(watch ? (watch.inputs[at] ?? []) : mine);
        feel?.onEvents(state.events, now, { stop: true, buzz: !watch });
        // 온라인 방 화면: game.json online 이벤트가 나면 연다 (키 설정 화면과 같은 규칙). 이어지면 온라인 판이 시작된다
        if ((typeof ARONA_ONLINE === "undefined" || ARONA_ONLINE) && !watch && def.online && state.events.some((e) => e.type === def.online)) {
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
        if (!watch && def.keySettings && state.events.some((e) => e.type === def.keySettings)) {
          paused = true;
          input.clear();
          touchPad?.reset();
          openKeySettings(def, keymap, state, () => (input.clear(), (paused = false))); // 열린 동안 __engine.pause() 를 불렀어도 닫으면 이어 간다 (사람이 연 화면이다)
        }
      } else if (input.anyPadButton() && state.tick > 0) again();
      acc -= dtMs;
    }
    online?.frame(now);
    if (paused || decoding) acc = 0;
    else {
      const eye = seenBy(state, me);
      fx.emit(eye, elapsed / 1000);
      fx.update(elapsed / 1000, eye);
    }
    draw();
    inspector.update(now, rendererState);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  /** 판을 혼자 되감거나 고치는 디버그 API 는 온라인 판에서 오류다 (둘이 같은 틱을 돌아야 한다) */
  const soloOnly = (name: string) => {
    if (online) throw new Error(`${name}: 온라인 판에서는 쓸 수 없다 (혼자 하는 판에서만)`);
  };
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
    /** 적응 해상도의 지금 한 변 배율 (1 = 줄이지 않음. GPU 가 벅차면 0.5 까지 내려가고, 확인하느라 잠깐 0.41 까지 간다. 자동화 브라우저에서는 늘 1) */
    renderScale: () => renderScale,
    /** GPU 가 한 프레임을 그리는 데 쓴 시간 ms (가장 최근에 읽힌 값. 이 기기가 GPU 시각을 못 재거나 아직 없으면 0) */
    gpuMs: () => renderer?.gpuMs() ?? 0,
    /** 인스펙터(히트박스·상태 패널) 켜기/끄기. 인자 없으면 현재 상태 */
    inspect: (on?: boolean) => (on === undefined ? inspector.enabled : (inspector.enabled = on)),
    pause: () => void (paused = true),
    resume: () => void (paused = false),
    /** 다시 시작 (온라인 판은 방을 만든 쪽이 새 판을 열어 둘이 함께: 시드는 그쪽이 정한다) */
    reset: (s?: number) => (online ? online.again() : reset(s)),
    /** 일시정지 상태에서 n틱 진행 (AI가 결정론적으로 조작할 때). 포인터는 "@x,y" 액션으로 (화면 좌표) */
    step: (n = 1, actions: string[] = []) => {
      soloOnly("step");
      for (let i = 0; i < n && state.status === "playing"; i++) {
        tick(actions);
        fx.emit(state, 1 / def.tickRate);
        fx.update(1 / def.tickRate, state);
      }
      draw();
      return api.getState();
    },
    /** 되감기: 이번 판의 n틱째(0 ~ 지금까지 돌린 틱 수) 상태로 가서 멈춘다. 거기서 step·resume 하면 그 뒤 기록을 버리고 이어 간다 */
    seek: (n: number) => (soloOnly("seek"), seek(n), api.getState()),
    /** 변수 값을 고친다 (같은 타입만). 고친 State 가 새 리플레이의 시작이 된다 (exportReplay 의 그 판에 start 로 남는다) */
    setVar: (name: string, value: Scalar) => (soloOnly("setVar"), edit(withVar(state, name, value)), api.getState()),
    /** 엔티티 값을 고친다: path 는 pos.x·vel.y 같은 코어 값이나 "컴포넌트.필드". 고친 State 가 새 리플레이의 시작이 된다 */
    setField: (id: number, path: string, value: Scalar) => (soloOnly("setField"), edit(withField(state, id, path, value)), api.getState()),
    /** 지금 상태를 그린 프레임이 화면에 오르면 끝나는 Promise (일시정지 중에 스크린샷을 찍기 전에 기다린다. 화면 출력은 한두 프레임 늦고 readback 출력은 더 늦다) */
    shown: () =>
      new Promise<void>((done, fail) => {
        // 지금 오르는 중인 프레임은 이전 상태일 수 있다: 그 뒤에 그린 프레임까지 두 장이 오른 다음 프레임에 끝낸다
        let on = renderer, until = (on?.presented() ?? 0) + 2;
        const since = performance.now();
        const wait = () => {
          if (!renderer) return done(); // 화면을 못 그리는 상태 (안내를 띄웠거나 장치를 다시 만드는 중)
          if (renderer !== on) (on = renderer), (until = on.presented() + 2); // 렌더러를 다시 만들었다: 새 렌더러의 프레임으로 다시 센다
          if (on.presented() >= until) return void requestAnimationFrame(() => done());
          if (performance.now() - since > SHOWN_MAX_MS) return fail(new Error(`shown: ${SHOWN_MAX_MS / 1000}초를 기다려도 화면에 오르지 않았다 (그리기가 실패하고 있다: 콘솔 오류를 본다)`));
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
    /** 지금 보이는 터치 조작 배치 { move, stick, buttons, leftButtons } (터치 화면이 아니면 undefined, ?touch=1 로 켠다) */
    touch: () => touchPad?.layout(),
    /** 사람이 마지막으로 쓴 입력 장치 "keys"(키보드·마우스)·"touch"·"pad": 화면의 조작 안내 글(locale.strings 의 장치별 글)이 이것을 따른다 */
    device: () => device.current(),
    /** 화면에 떠 있는 파티클 수 */
    particles: () => fx.count,
    /** 저장 데이터 삭제 (save.vars 변수와 진행 저장 슬롯 모두. 바로 기본값으로 새 판) */
    clearSave: () => {
      soloOnly("clearSave");
      keepRound(true);
      save.clear();
      saved = {};
      newRound(fresh(), false);
      fx.clear();
      shown = undefined;
    },
    /** 온라인 판의 상태 (혼자 하는 판이면 undefined): 내 플레이어 번호, 판 번호, 세션 틱, 기다린·되감은 횟수, 확정된 틱의 해시들 (두 기기의 같은 틱 해시가 같아야 한다) */
    online: () => online?.info(),
    /** 플레이 기록: 이 브라우저에 쌓인 지난 판들 + 지금 판(마지막). 파일로 저장 → `npm run sim -- <game> --replay file.json` 으로 재현 */
    exportReplay: (): PlayLog => plays.with(round()),
    /** 기록 공유 주소: 지금 판을 담은 주소 (game.json share 가 있는 게임, 값을 고친 판·온라인 판은 undefined). 열면 그 판을 그대로 다시 보여 준다 */
    shareLink,
    /** 공유된 판을 보는 중이면 { 다 본 틱, 판의 틱 수, 다르게 재생됐나 } */
    watching: () => watch && { at, total: watch.inputs.length, differs: watch.differs },
  };
  (window as Window & { __engine?: typeof api }).__engine = api;
  return api;
}
