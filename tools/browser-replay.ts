// 빌드된 게임(dist/<id>.html)을 실제 브라우저에서 열어 봇 입력을 틱마다 재생하는 공용 부분 (thumbnails.ts·record.ts).
//   Chromium 은 WebGPU 로 그리며 재생하고, Firefox 는 시뮬레이션만 돌린다 (브라우저 JS 엔진마다 해시가 같은지 보는 용도).
// 처음 한 번: npx playwright install chromium firefox
import { resolve } from "node:path";
import { chromium, firefox, type Browser, type Page } from "playwright";
import { enginePage } from "./game-page.ts";

interface EngineApi {
  pause(): void;
  mute(): void;
  clearSave(): void;
  reset(seed: number): void;
  step(n: number, actions: string[]): unknown;
  hash(): string;
  renderer(): string;
  audioStream(): MediaStream;
  shown(): Promise<void>;
}
export type EngineWindow = Window & { __engine?: EngineApi };

/** 렌더러는 WebGPU 하나: Windows 는 설치된 Edge, 리눅스(CI)는 Playwright Chromium 의 소프트웨어 WebGPU (browser-smoke.mjs 와 같음).
 *  "firefox" 는 WebGPU 를 꺼서 늘 시뮬레이션만 돈다 (openReplay 가 렌더러를 따지지 않는다). headless 가 false 면 창을 띄운다 (렌더 벤치: 실제 GPU·수직 동기) */
export function launchBrowser(name: "chromium" | "firefox" = "chromium", headless = true, extraArgs: string[] = []): Promise<Browser> {
  if (name === "firefox") return firefox.launch({ firefoxUserPrefs: { "dom.webgpu.enabled": false } });
  const channel = process.env.ARONA_BROWSER ?? (process.platform === "win32" ? "msedge" : undefined);
  return chromium.launch({ headless, args: ["--enable-unsafe-webgpu", "--autoplay-policy=no-user-gesture-required", ...extraArgs], ...(channel ? { channel } : {}) });
}

export interface Replay {
  page: Page;
  errors: string[]; // 페이지 오류·콘솔 오류(WebGPU 검증 오류는 콘솔에만 나온다)·WebGPU 아님 (Firefox 는 렌더러를 따지지 않는다)
  /** 틱마다 입력 하나씩 진행하고, 그린 프레임이 화면에 올라갈 때까지 기다린다 */
  play(inputs: string[][]): Promise<void>;
  /** 그린 프레임이 화면에 올라간 뒤 렌더러가 아직 WebGPU 인지 확인한다 (아니면 errors 에 넣는다) */
  shown(): Promise<void>;
  hash(): Promise<string>;
}

/** 게임을 열고 일시정지·저장 삭제 후 seed 로 리셋한 상태에서 돌려준다. sound 가 아니면 음소거.
 *  view: 창 크기 (화면을 찍지 않고 해시만 볼 때는 작게: 소프트웨어 GPU 는 픽셀 수만큼 느리다).
 *  Firefox(launchBrowser("firefox"))는 WebGPU 를 껐으니 렌더러를 따지지 않고 시뮬레이션만 돌려 해시를 본다 */
export async function openReplay(browser: Browser, id: string, seed: number, { scale = 1, sound = false, view = { width: 1600, height: 1200 } } = {}): Promise<Replay> {
  const render = browser.browserType().name() !== "firefox";
  const page = await browser.newPage({ viewport: view, deviceScaleFactor: scale });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  // 렌더러를 따지지 않을 때는 WebGPU 미지원 안내(browser.ts 의 console.error)만 오류로 치지 않는다
  page.on("console", (m) => m.type() === "error" && (render || m.text() !== "이 브라우저에 WebGPU 가 없다") && errors.push(m.text()));
  // 리눅스(CI) 헤드리스의 소프트웨어 GPU 는 WebGPU 캔버스 출력에서 장치를 잃는다 → 출력만 픽셀 읽기로 (browser-smoke.mjs 와 같음)
  const present = process.env.ARONA_PRESENT ?? (process.platform === "linux" ? "&present=readback" : "");
  await page.goto("file://" + resolve(enginePage(id)) + `?seed=${seed}` + present);
  await page.waitForFunction(() => !!(window as EngineWindow).__engine && (window as EngineWindow).__engine!.renderer() !== "pending");
  const kind = await page.evaluate(({ s, sound }) => {
    const e = (window as EngineWindow).__engine!;
    e.pause();
    if (!sound) e.mute();
    e.clearSave();
    e.reset(s);
    return e.renderer();
  }, { s: seed, sound });
  if (render && kind !== "webgpu") errors.push(`렌더러 ${kind} (WebGPU 를 쓸 수 없다)`);
  const shown = async () => {
    if (!render) return;
    // 그린 뒤에 렌더러를 본다 (마지막 프레임을 그리다 장치를 잃은 경우까지)
    const now = await page.evaluate(async () => {
      const e = (window as EngineWindow).__engine!;
      await e.shown();
      return e.renderer();
    });
    if (now !== "webgpu" && !errors.some((m) => m.startsWith("렌더러 "))) errors.push(`렌더러 ${now} (재생 중 WebGPU 를 잃었다)`);
  };
  return {
    page,
    errors,
    shown,
    async play(inputs) {
      await page.evaluate((chunk) => {
        const e = (window as EngineWindow).__engine!;
        for (const a of chunk) e.step(1, a);
      }, inputs);
      await shown();
    },
    hash: () => page.evaluate(() => (window as EngineWindow).__engine!.hash()),
  };
}
