// 사람 플레이 기록 보내기: 보내기에 동의한 사람의 판(입력 리플레이)을 수집 서버(tools/records-worker.ts)로 보낸다.
// 수집 주소가 없는 빌드(개발 서버, ARONA_RECORDS_URL 없이 만든 빌드)에서는 묻지도 보내지도 않는다. 개인을 알아볼 값은 만들지도 보내지도 않는다.
import type { PlayRound } from "../sim/playlog.ts";
import { store } from "./store.ts";

/** 동의 여부를 두는 localStorage 키 (값 "yes"·"no", 없으면 아직 안 물었다). 게임 목록 페이지가 같은 키로 바꾼다 */
export const RECORDS_CONSENT_KEY = "arona-records";
/** 한 판 기록의 글자 수 상한 (넘는 판은 보내지 않는다). 포인터를 쓰는 게임은 틱마다 좌표가 들어가 1분에 약 5만 자다 */
export const MAX_RECORD_CHARS = 500_000;
/** 페이지를 떠나는 중에 보낼 수 있는 본문 바이트 상한: 브라우저가 keepalive 요청 본문을 모두 합쳐 64KiB 까지만 받는다.
 *  이보다 긴 판은 떠나는 중에는 보내지 못하고 판이 끝날 때만 간다 (그래서 길게 하다 창을 닫은 판은 덜 모인다) */
export const MAX_LEAVING_BYTES = 60_000;

/** 수집 서버가 받는 본문: 한 판. id 는 판마다 새로 만든 무작위 값이라 같은 판을 다시 보내면 덮어쓰고, 사람·브라우저를 가리키지 않는다 */
export interface PlayRecord {
  id: string;
  game: string;
  round: PlayRound;
}

/** 보낼 본문. 보내지 않는 판은 undefined: 값을 고친 판(start), 사람 입력이 한 번도 없는 판, 너무 긴 판 */
export function recordBody(game: string, id: string, round: PlayRound): string | undefined {
  if (round.start || !round.runs.some((run) => run.length > 1)) return undefined;
  const record: PlayRecord = { id, game, round };
  const body = JSON.stringify(record);
  return body.length <= MAX_RECORD_CHARS ? body : undefined;
}

/** 브라우저에 닿는 부분 (테스트는 가짜로 바꾼다) */
export interface RecordsIo {
  /** 저장된 동의 값 */
  consent(): string | null;
  setConsent(value: "yes" | "no"): void;
  /** 수집 사실을 알리고 묻는다. 답하면 answer 를 한 번 부른다 */
  ask(answer: (yes: boolean) => void): void;
  /** leaving = 페이지를 떠나는(숨기는) 중: 떠난 뒤에도 끝까지 보내야 한다 */
  post(url: string, body: string, leaving: boolean): void;
  /** 판 번호로 쓸 무작위 값 (UUID 꼴) */
  id(): string;
}

/** 안내 띠: 화면 위쪽에 수집 내용을 알리고 두 버튼으로 묻는다. 답하면 사라진다 */
function askBanner(answer: (yes: boolean) => void): void {
  const bar = document.createElement("div");
  bar.id = "arona-records";
  bar.style.cssText = "position:fixed;left:0;right:0;top:0;z-index:20;display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;justify-content:center;padding:8px 12px;background:#0f172af2;border-bottom:1px solid #334155;color:#e2e8f0;font:13px/1.5 system-ui,sans-serif";
  const text = document.createElement("span");
  text.textContent = "게임을 고치는 데 쓰도록 플레이 기록을 보내 주시겠어요? 누른 입력, 게임 저장값(최고 점수·진행·설정), 빌드 번호만 보내고, 누구인지 알 수 있는 정보는 저장하지 않아, 보낸 기록은 골라 지울 수 없습니다. (Send play records to help improve the games? Only your inputs, the game's save values and the build number. No personal data is stored, so sent records cannot be picked out and deleted.)";
  text.style.cssText = "max-width:720px";
  bar.append(text);
  for (const [label, yes] of [["보내기 (Send)", true], ["안 보내기 (No)", false]] as const) {
    const b = document.createElement("button");
    b.textContent = label;
    b.dataset.records = yes ? "yes" : "no";
    b.style.cssText = `padding:4px 12px;border:1px solid #334155;border-radius:8px;background:${yes ? "#0369a1" : "#1e293b"};color:#e2e8f0;font:inherit;cursor:pointer`;
    b.onclick = () => (bar.remove(), answer(yes));
    bar.append(b);
  }
  document.body.append(bar);
}

export const browserIo: RecordsIo = {
  consent() {
    try {
      return store.get(RECORDS_CONSENT_KEY);
    } catch {
      return "no"; // 답을 기억할 수 없는 환경에서는 매번 묻지 않고 보내지 않는다
    }
  },
  setConsent(value) {
    try {
      store.set(RECORDS_CONSENT_KEY, value);
    } catch {
      /* 저장 불가 환경 */
    }
  },
  ask: askBanner,
  // text/plain 본문이라 사전 요청(preflight)이 없다. keepalive: 페이지를 떠나는 중에도 끝까지 보낸다. 실패는 무시한다 (기록은 없어도 게임은 돈다)
  post: (url, body, leaving) => void fetch(url, { method: "POST", body, keepalive: leaving, credentials: "omit", referrerPolicy: "no-referrer" }).catch(() => undefined),
  // crypto.randomUUID 는 https 가 아닌 곳·옛 브라우저에 없어서 직접 만든다
  id() {
    const hex = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
  },
};

/** 한 게임 페이지의 기록 보내기. url 이 비어 있으면 아무것도 하지 않는다. 아직 답하지 않은 사람에게는 한 번 묻는다.
 *  "보내기" 를 고르면 그때 하던 판부터 보낸다 (안내 띠는 페이지를 열자마자 뜬다) */
export function createRecords(game: string, url: string, io: RecordsIo = browserIo) {
  let agreed = false; // 물어본 페이지에서 "보내기" 를 고른 것 (저장소에 못 써도 이 페이지에서는 보낸다)
  if (url && io.consent() === null) {
    io.ask((yes) => {
      agreed = yes;
      io.setConsent(yes ? "yes" : "no");
    });
  }
  let id = url ? io.id() : "";
  let sent = ""; // 마지막으로 보낸 판의 id + 해시: 그대로면 다시 보내지 않는다 (페이지를 떠날 때 숨김·떠남 알림이 잇달아 온다)
  return {
    /** 지금 판을 보낸다 (같은 판을 다시 보내면 서버가 덮어쓴다). ended 면 판이 끝난 것이라 다음부터는 새 판이고, 아니면 페이지를 떠나는 중이다 */
    send(round: PlayRound, ended: boolean) {
      if (!url) return;
      // 보낼 때마다 다시 읽는다: 게임 목록 페이지나 다른 탭에서 끈 것을 바로 따른다
      const consent = io.consent();
      const body = consent === "yes" || (agreed && consent === null) ? recordBody(game, id, round) : undefined;
      const key = id + round.hash;
      if (body !== undefined && key !== sent && (ended || new TextEncoder().encode(body).length <= MAX_LEAVING_BYTES)) {
        io.post(url, body, !ended);
        sent = key;
      }
      if (ended) id = io.id();
    },
  };
}
