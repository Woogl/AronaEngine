// 브라우저 저장소 (게임 저장·진행 슬롯·키 설정·플레이 기록·기록 동의): 보통은 이 사이트의 localStorage 다.
// 커뮤니티 게임은 격리 틀(sandbox iframe, 출처 "null", tools/game-page.ts) 안에서 돌아 localStorage 를 못 쓴다. 그때는 틀이 넘겨 준
// 그 게임 칸의 값(iframe 이름 = window.name 의 JSON)으로 시작해 메모리에 두고, 바꿀 때마다 틀(parent)에 postMessage 로 알린다.
// 틀은 보낸 쪽이 자기 iframe 인지, 키가 그 게임 칸(gameStoreKeys)인지, 칸 전체가 MAX_FRAME_STORE_CHARS 안인지 보고 사이트 localStorage 에 쓴다.
import { PLAY_LOG_PREFIX } from "../sim/playlog.ts";

/** 저장소 하나. 못 쓰는 환경·용량 초과면 localStorage 처럼 던진다 (쓰는 쪽이 잡는다) */
export type KeyValueStore = {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
};

/** 틀 안 게임이 틀에 보내는 메시지의 type */
export const FRAME_STORE_MESSAGE = "arona-store";
/** 틀 안 게임 하나가 사이트 저장소에 둘 수 있는 글자 수 (키 + 값 합). 사이트 전체가 약 500만 자를 나눠 쓴다 */
export const MAX_FRAME_STORE_CHARS = 500_000;
/** 모든 커뮤니티 게임이 합쳐 둘 수 있는 글자 수 (나머지는 샘플 게임 저장·플레이 기록 몫. 틀이 확인한다, tools/game-page.ts) */
export const MAX_COMMUNITY_STORE_CHARS = 2_000_000;

/** 게임 id 의 저장 키: 저장 변수(vars), 키 설정(keys), 진행 슬롯 n(slot(n)), 씬의 최고 기록 고스트(ghost(씬)). 모두 gameStoreKeys(id).prefix 칸 안 */
export const gameSaveKeys = (id: string) => {
  const vars = `arona:${id}`;
  return { vars, keys: `${vars}:keys`, slot: (n: number) => `${vars}:slot${n}`, ghost: (scene: string) => `${vars}:ghost:${scene}` };
};

/** 게임 id 의 칸: 키가 prefix 와 같거나 `prefix:` 로 시작하면(저장·슬롯·키 설정), 또는 exact 와 같으면(플레이 기록) 그 게임 것이다 */
export const gameStoreKeys = (id: string) => ({ prefix: gameSaveKeys(id).vars, exact: [PLAY_LOG_PREFIX + id] });

/** 틀 안 저장소: seed(틀이 준 칸의 값)로 시작하는 메모리 저장소. 바꿀 때마다 send 로 틀에 알린다 */
export function frameStore(seed: unknown, send: (key: string, value: string | null) => void): KeyValueStore {
  const data = new Map<string, string>();
  if (typeof seed === "object" && seed !== null) for (const [k, v] of Object.entries(seed)) if (typeof v === "string") data.set(k, v);
  const size = () => [...data].reduce((n, [k, v]) => n + k.length + v.length, 0);
  return {
    get: (key) => data.get(key) ?? null,
    set(key, value) {
      const old = data.get(key);
      data.set(key, value);
      if (size() > MAX_FRAME_STORE_CHARS) {
        if (old === undefined) data.delete(key);
        else data.set(key, old);
        throw new Error("저장 용량 초과"); // localStorage 의 QuotaExceededError 처럼: 플레이 기록은 오래된 판을 버리고 다시 쓴다
      }
      send(key, value);
    },
    remove(key) {
      data.delete(key);
      send(key, null);
    },
  };
}

const local: KeyValueStore = {
  get: (key) => localStorage.getItem(key),
  set: (key, value) => localStorage.setItem(key, value),
  remove: (key) => localStorage.removeItem(key),
};

function pick(): KeyValueStore {
  // 출처가 "null" 인 iframe = 격리 틀 안 (file:// 로 바로 연 페이지는 parent 가 자기 자신이라 localStorage 를 그대로 쓴다)
  if (typeof self === "undefined" || self.origin !== "null" || typeof parent === "undefined" || parent === self) return local;
  let seed: unknown = {};
  try {
    seed = JSON.parse(window.name || "{}");
  } catch {
    /* 틀이 준 값이 없거나 깨졌으면 빈 칸 */
  }
  window.name = "";
  return frameStore(seed, (key, value) => parent.postMessage({ type: FRAME_STORE_MESSAGE, key, value }, "*"));
}

/** 엔진이 쓰는 저장소 (페이지마다 하나) */
export const store: KeyValueStore = pick();
/** 격리 틀 안이라 틀이 넘겨 준 칸(MAX_FRAME_STORE_CHARS)을 쓰는가 */
export const framed = store !== local;
