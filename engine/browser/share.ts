// 기록 공유 (game.json share): 끝난 판(시드·저장값·입력)을 주소 하나(#replay=…)에 담고, 그 주소를 연 사람은 같은 판을 그대로 다시 본다 (결정론). 오늘의 도전(?daily)의 날짜 시드도 여기서 정한다.
import { langIndex, renderText } from "../sim/locale.ts";
import type { PlayRound } from "../sim/playlog.ts";
import type { GameDef, State, Vars } from "../sim/types.ts";
import { FONT_FAMILY } from "./text-layer.ts";

/** 주소에 담는 판 (값을 고친 판·불러온 판의 시작 State 는 너무 커서 담지 않는다: 그런 판은 공유하지 않는다) */
export interface SharedRound {
  game: string;
  build: string;
  seed: number;
  saved?: Vars;
  slots?: (Vars | null)[];
  runs: PlayRound["runs"];
  /** 끝난 State 의 해시 (다시 본 끝이 같은지 확인한다) */
  hash: string;
  /** 오늘의 도전 날짜 (YYYYMMDD) */
  daily?: number;
}

/** 공유 주소의 해시 머리말 */
export const SHARE_HASH = "#replay=";

const toB64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const pipe = async (bytes: Uint8Array, stream: CompressionStream | DecompressionStream) => new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream)).arrayBuffer());

/** 판 → 주소에 넣을 글 (JSON 을 deflate 로 줄여 base64url) */
export async function encodeShared(r: SharedRound): Promise<string> {
  return toB64(await pipe(new TextEncoder().encode(JSON.stringify(r)), new CompressionStream("deflate-raw")));
}

/** 주소의 글 → 판 (꼴이 맞지 않으면 undefined) */
export async function decodeShared(text: string): Promise<SharedRound | undefined> {
  try {
    const v: unknown = JSON.parse(new TextDecoder().decode(await pipe(fromB64(text), new DecompressionStream("deflate-raw"))));
    if (typeof v !== "object" || v === null) return undefined;
    const { game, build, seed, runs, hash } = v as Record<string, unknown>;
    const ok = typeof game === "string" && typeof build === "string" && typeof seed === "number" && typeof hash === "string" && Array.isArray(runs) &&
      runs.every((u: unknown) => Array.isArray(u) && Number.isInteger(u[0]) && u[0] > 0 && u.slice(1).every((a: unknown) => typeof a === "string"));
    return ok ? (v as SharedRound) : undefined;
  } catch {
    return undefined;
  }
}

/** 오늘의 도전 날짜 (이 기기의 날짜, YYYYMMDD): 그날 모두가 같은 시드로 한다 */
export const dailyDate = (now: Date) => now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();

const TEXT = {
  share: ["기록 공유", "Share run"],
  copied: ["주소를 복사했습니다", "Link copied"],
  copyHint: ["이 주소를 복사해 보내세요", "Copy this link"],
  watching: ["공유된 기록을 보는 중", "Watching a shared run"],
  watchDone: ["공유된 기록이 끝났습니다", "Shared run finished"],
  differs: ["게임이 그 뒤로 바뀌어 기록과 다르게 재생됐습니다", "The game changed since, so this run played out differently"],
  play: ["직접 하기", "Play it yourself"],
  again: ["다시 보기", "Watch again"],
  daily: ["오늘의 도전", "Daily challenge"],
  date: ["M월 D일", "M/D"],
};

/** 엔진 글은 한국어·영어만 (lobby.ts 와 같은 규칙: 게임의 지금 언어가 ko 로 시작하면, 언어 표가 없어도 한국어) */
const textOf = (def: GameDef, state: Pick<State, "vars">) => {
  const lang = def.locale ? (def.locale.langs[langIndex(def, state.vars)].startsWith("ko") ? 0 : 1) : 0;
  return (k: keyof typeof TEXT): string => TEXT[k][lang];
};

const BTN = `font:bold 15px ${FONT_FAMILY};color:#0b1220;background:#ffd166;border:0;border-radius:999px;padding:9px 18px;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.35)`;

/** 기록 공유 화면 조각 (게임 위의 DOM): 판이 끝나면 공유 버튼, 공유된 판을 보는 동안 아래쪽 띠 (게임 HUD 는 보통 위에 있다), 오늘의 도전이면 날짜 표. 매 프레임 update 로 보이기만 맞춘다 */
export function createShareUi(def: GameDef, on: { link(): Promise<string | undefined>; play(): void; again(): void }) {
  const bar = document.createElement("div");
  bar.id = "arona-share";
  bar.style.cssText = `position:fixed;left:50%;bottom:max(18px,env(safe-area-inset-bottom));transform:translateX(-50%);z-index:15;display:none;gap:10px;align-items:center;flex-wrap:wrap;justify-content:center;max-width:94vw;font:bold 14px ${FONT_FAMILY};color:#e2e8f0`;
  const watchBar = document.createElement("div");
  watchBar.id = "arona-watch";
  watchBar.style.cssText = `position:fixed;left:50%;bottom:max(18px,env(safe-area-inset-bottom));transform:translateX(-50%);z-index:15;display:none;gap:10px;align-items:center;padding:6px 8px 6px 16px;border-radius:999px;background:rgba(2,6,23,.78);font:bold 14px ${FONT_FAMILY};color:#e2e8f0;max-width:94vw`;
  const badge = document.createElement("div");
  badge.id = "arona-daily";
  badge.style.cssText = `position:fixed;left:10px;top:10px;z-index:14;display:none;padding:5px 12px;border-radius:999px;background:rgba(255,209,102,.92);color:#0b1220;font:bold 13px ${FONT_FAMILY};pointer-events:none`;
  document.body.append(bar, watchBar, badge);
  const button = (label: string, act: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.style.cssText = BTN;
    b.addEventListener("pointerdown", (e) => e.stopPropagation());
    b.addEventListener("click", (e) => (e.stopPropagation(), act()));
    return b;
  };
  let shown = ""; // 지금 보이는 모양 (바뀔 때만 DOM 을 다시 만든다)
  const note = (t: string) => {
    const n = document.createElement("span");
    n.textContent = t;
    n.style.cssText = "padding:6px 10px;border-radius:8px;background:rgba(2,6,23,.78)";
    return n;
  };
  const shareNow = async (text: string, t: ReturnType<typeof textOf>) => {
    const url = await on.link();
    if (!url) return;
    try {
      if (navigator.share) return void (await navigator.share({ title: def.title, text, url }));
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return; // 공유 창을 닫았다
    }
    try {
      await navigator.clipboard.writeText(text ? `${text} ${url}` : url);
      bar.replaceChildren(note(t("copied")));
    } catch {
      // 클립보드도 막힌 곳 (격리 틀 등): 주소를 골라 둔 칸을 보여 준다
      const box = document.createElement("input");
      box.value = url;
      box.readOnly = true;
      box.style.cssText = "width:min(70vw,420px);font:13px monospace;padding:6px;border-radius:6px;border:0";
      bar.replaceChildren(note(t("copyHint")), box);
      box.addEventListener("pointerdown", (e) => e.stopPropagation());
      box.select();
    }
    shown = "busy";
  };
  return {
    /** watch: 공유된 판을 보는 중이면 { 다 봤나, 다르게 재생됐나 }. canShare: 지금 판을 공유할 수 있나 (값을 고친 판·온라인 판은 아님). daily: 오늘의 도전 날짜 */
    update(state: State, o: { watch?: { done: boolean; differs: boolean }; canShare: boolean; daily?: number }) {
      const t = textOf(def, state);
      // 판이 끝났다: 승패가 났거나 결과 화면 씬(result)에 들어왔다
      const over = state.status !== "playing" || !!def.scenes?.[state.scene]?.result;
      const mode = o.watch ? `watch:${o.watch.done}:${o.watch.differs}` : over && o.canShare && def.share ? "share" : "";
      if (mode !== shown && shown !== "busy") {
        shown = mode;
        bar.replaceChildren();
        watchBar.replaceChildren();
        if (mode === "share") {
          const text = def.share?.text ? renderText(def, state, def.share.text) : "";
          const label = o.daily ? `${t("daily")} · ${text}` : text;
          bar.append(button(t("share"), () => void shareNow(label, t)));
        } else if (o.watch) {
          const done = o.watch.done;
          watchBar.append(document.createTextNode(done ? t("watchDone") : t("watching")));
          if (done) watchBar.append(button(t("again"), on.again));
          watchBar.append(button(t("play"), on.play));
          if (done && o.watch.differs) watchBar.append(note(t("differs")));
        }
        bar.style.display = bar.childElementCount ? "flex" : "none";
        watchBar.style.display = watchBar.childElementCount ? "flex" : "none";
      }
      if (shown === "busy" && !over) {
        shown = "";
        bar.replaceChildren();
        bar.style.display = "none";
      }
      const day = o.daily && !o.watch ? `${t("daily")} · ${t("date").replace("M", String(Math.floor(o.daily / 100) % 100)).replace("D", String(o.daily % 100))}` : "";
      if (badge.textContent !== day) badge.textContent = day;
      badge.style.display = day ? "block" : "none";
    },
  };
}
