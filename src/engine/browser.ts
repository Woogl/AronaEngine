// 브라우저 런타임: 고정 타임스텝 루프 + 키보드 입력 + window.__engine 디버그 API.
// __engine 은 AI가 브라우저 자동화(Playwright/Chrome)로 게임을 조작·관찰하기 위한 공식 인터페이스다.
import { createAudio } from "./audio.ts";
import { render, viewSize } from "./render-canvas.ts";
import { createTouchPad, shouldShowTouch } from "./touch.ts";
import { createState, hashState, step } from "./world.ts";
import type { Replay } from "./headless.ts";
import type { GameDef, State, SystemRegistry } from "./types.ts";

export function boot(def: GameDef, systems: SystemRegistry, opts: { seed?: number } = {}) {
  const canvas = document.createElement("canvas");
  const view = viewSize(def);
  canvas.width = view.width;
  canvas.height = view.height;
  canvas.style.cssText = "max-width:100%;max-height:100vh;image-rendering:pixelated;outline:none";
  canvas.tabIndex = 0;
  document.body.append(canvas);
  canvas.focus();
  const g = canvas.getContext("2d")!;

  const urlSeed = Number(new URLSearchParams(location.search).get("seed"));
  let seed = opts.seed ?? (Number.isFinite(urlSeed) && urlSeed ? urlSeed : (Date.now() % 1e9) | 0);
  let state: State = createState(def, seed);
  let inputs: string[][] = [];
  let paused = false;
  const audio = createAudio(def);
  const held = new Set<string>();
  const keyToAction = new Map<string, string>();
  for (const [name, a] of Object.entries(def.actions)) for (const k of a.keys) keyToAction.set(k, name);

  const reset = (s = seed) => {
    seed = s;
    state = createState(def, seed);
    inputs = [];
  };
  addEventListener("keydown", (e) => {
    audio.unlock(); // 브라우저 자동재생 정책: 사용자 입력 후에만 소리
    if (e.key === "r" || e.key === "R") return reset((seed + 1) | 0);
    const a = keyToAction.get(e.key);
    if (a) (held.add(a), e.preventDefault());
  });
  addEventListener("keyup", (e) => {
    const a = keyToAction.get(e.key);
    if (a) held.delete(a);
  });
  addEventListener("blur", () => held.clear());
  // 터치: 가상 패드 + 게임 종료 화면에서 캔버스를 탭하면 재시작
  if (shouldShowTouch()) {
    createTouchPad(def, held, () => audio.unlock());
    canvas.addEventListener("pointerdown", () => {
      audio.unlock();
      if (state.status !== "playing") reset((seed + 1) | 0);
    });
  }

  const tick = (input: string[]) => {
    inputs.push(input);
    state = step(def, systems, state, input);
    if (!paused) audio.onEvents(state.events);
  };
  const dtMs = 1000 / def.tickRate;
  let acc = 0;
  let last = performance.now();
  const frame = (now: number) => {
    acc += Math.min(250, now - last);
    last = now;
    while (!paused && acc >= dtMs) {
      if (state.status === "playing") tick([...held]);
      acc -= dtMs;
    }
    if (paused) acc = 0;
    render(g, def, state);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  const api = {
    def,
    getState: () => structuredClone(state),
    hash: () => hashState(state),
    pause: () => void (paused = true),
    resume: () => void (paused = false),
    reset: (s?: number) => reset(s),
    /** 일시정지 상태에서 n틱 진행 (AI가 결정론적으로 조작할 때) */
    step: (n = 1, actions: string[] = []) => {
      for (let i = 0; i < n && state.status === "playing"; i++) tick(actions);
      render(g, def, state);
      return api.getState();
    },
    /** 사람이 플레이한 판을 리플레이로 저장 → `npm run sim -- <game> --replay file.json` 으로 재현 */
    mute: (m = true) => audio.setMuted(m),
    exportReplay: (): Replay => ({ game: def.id, seed, inputs: structuredClone(inputs) }),
  };
  (window as any).__engine = api;
  return api;
}
