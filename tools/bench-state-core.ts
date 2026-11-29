// State 열 형식 측정의 몸통 (`npm run bench -- --state`, Node·브라우저 공통): 같은 3D 벤치 장면의 State 를 지금 형식(일반 배열)과 타입 배열 형식으로 놓고 틱·복사·해시·저장·워커 전달 시간을 잰다.
//   ROADMAP "측정 후 결정 (1)" (원칙 3 "State 는 JSON" 의 해석)의 근거 숫자를 낸다. 엔진의 저장 형식은 바꾸지 않는다: 타입 배열 쪽은 이 파일 안의 실험용 변환이다.
import { buildFrame } from "../engine/sim/draw.ts";
import { cloneStore, type Cell, type EcsStore } from "../engine/sim/ecs.ts";
import { builtinSystems } from "../engine/sim/systems.ts";
import { createState, hashState, step } from "../engine/sim/world.ts";
import { renderBench3dDef } from "./bench-render-def.ts";

/** 다른 스레드 하나. send 는 값을 보내고 그쪽이 받아 읽었다는 답이 올 때까지 기다린다 (parse: 받은 문자열을 그쪽에서 JSON.parse) */
export interface Echo {
  send(v: unknown, transfer?: ArrayBuffer[], parse?: boolean): Promise<void>;
  close(): void;
}
export interface Host {
  now(): number;
  echo(): Echo;
}
/** 워커 본문 (Node·브라우저가 각자 감싼다): 받은 값을 읽고 (parse 면 JSON.parse 까지) 답한다 */
export const ECHO_BODY = "(m) => { if (m.parse) JSON.parse(m.v); return 1; }";

export interface Row {
  /** 무엇을 쟀나 */
  name: string;
  /** 지금 형식 (일반 배열 열) ms. 해당 없으면 null */
  plain: number | null;
  /** 숫자 열만 Float64Array, 글자 열은 그대로 ms */
  numeric: number | null;
  /** 모든 열이 타입 배열 (글자 열은 이름표 번호 Uint16Array + 이름표) ms */
  typed: number | null;
  note?: string;
}

/** 실험용 타입 배열 저장소. 숫자·불리언·null 열 → Float64Array (null 은 NaN, 불리언은 0·1), 글자 열 → 그대로(str) 또는 이름표 번호(codes) */
interface TypedTable {
  key: string;
  components: string[];
  ids: Float64Array;
  num: Record<string, Float64Array>;
  str: Record<string, Cell[]>;
  codes: Record<string, { names: string[]; at: Uint16Array }>;
}
type TypedStore = TypedTable[];

function toTyped(ecs: EcsStore, internStrings: boolean, shared: boolean): TypedStore {
  const f64 = (n: number) => (shared ? new Float64Array(new SharedArrayBuffer(n * 8)) : new Float64Array(n));
  return ecs.tables.map((t) => {
    const out: TypedTable = { key: t.key, components: t.components.slice(), ids: f64(t.ids.length), num: {}, str: {}, codes: {} };
    out.ids.set(t.ids);
    for (const [name, col] of Object.entries(t.cols)) {
      if (col.every((v) => typeof v !== "string")) {
        const a = f64(col.length);
        for (let i = 0; i < col.length; i++) {
          const v = col[i];
          a[i] = v === null ? NaN : typeof v === "boolean" ? Number(v) : (v as number);
        }
        out.num[name] = a;
      } else if (internStrings) {
        const names: string[] = [];
        const seen = new Map<Cell, number>();
        const at = shared ? new Uint16Array(new SharedArrayBuffer(col.length * 2)) : new Uint16Array(col.length);
        for (let i = 0; i < col.length; i++) {
          let code = seen.get(col[i]);
          if (code === undefined) {
            code = names.length;
            seen.set(col[i], code);
            names.push(String(col[i]));
          }
          at[i] = code;
        }
        out.codes[name] = { names, at };
      } else out.str[name] = col.slice();
    }
    return out;
  });
}

const cloneTyped = (s: TypedStore): TypedStore =>
  s.map((t) => ({
    key: t.key,
    components: t.components.slice(),
    ids: t.ids.slice(),
    num: Object.fromEntries(Object.entries(t.num).map(([k, a]) => [k, a.slice()])),
    str: Object.fromEntries(Object.entries(t.str).map(([k, a]) => [k, a.slice()])),
    codes: Object.fromEntries(Object.entries(t.codes).map(([k, c]) => [k, { names: c.names, at: c.at.slice() }])),
  }));

const buffersOf = (s: TypedStore): ArrayBuffer[] => s.flatMap((t) => [t.ids, ...Object.values(t.num), ...Object.values(t.codes).map((c) => c.at)].map((a) => a.buffer as ArrayBuffer));

/** 타입 배열 저장소의 해시: 열의 바이트를 32비트씩 FNV 로 (JSON 문자열을 만들지 않는다) */
function hashTyped(s: TypedStore): number {
  let h = 0x811c9dc5;
  for (const t of s)
    for (const a of [t.ids, ...Object.values(t.num)]) {
      const w = new Uint32Array(a.buffer, a.byteOffset, a.length * 2);
      for (let i = 0; i < w.length; i++) h = Math.imul(h ^ w[i], 0x01000193);
    }
  for (const t of s)
    for (const c of Object.values(t.codes)) {
      for (let i = 0; i < c.at.length; i++) h = Math.imul(h ^ c.at[i], 0x01000193);
    }
  return h >>> 0;
}

/** 타입 배열 저장소 → 지금과 같은 JSON 글자 (저장·리플레이·덤프용: 일반 배열로 되돌려 적는다) */
const typedJson = (s: TypedStore): string =>
  JSON.stringify(
    s.map((t) => ({
      key: t.key,
      components: t.components,
      ids: Array.from(t.ids),
      cols: {
        ...Object.fromEntries(Object.entries(t.num).map(([k, a]) => [k, Array.from(a, (v) => (v !== v ? null : v))])),
        ...t.str,
        ...Object.fromEntries(Object.entries(t.codes).map(([k, c]) => [k, Array.from(c.at, (i) => c.names[i])])),
      },
    })),
  );

const DT = 1 / 60;
function movePlain(ecs: EcsStore) {
  for (const t of ecs.tables) {
    const x = t.cols.x as number[], y = t.cols.y as number[], vx = t.cols.vx as number[], vy = t.cols.vy as number[];
    for (let i = 0; i < x.length; i++) {
      x[i] += vx[i] * DT;
      y[i] += vy[i] * DT;
    }
  }
}
function moveTyped(s: TypedStore) {
  for (const t of s) {
    const { x, y, vx, vy } = t.num;
    for (let i = 0; i < x.length; i++) {
      x[i] += vx[i] * DT;
      y[i] += vy[i] * DT;
    }
  }
}

const STRIDE = 8;
/** 그리기에 필요한 값만 엔티티마다 8칸(x·y·z·w·h·그림 번호·방향·빈칸)으로 묶은 Float32Array. State 는 그대로 두고 이것만 워커 경계를 넘긴다는 안 */
function packDraw(ecs: EcsStore): Float32Array {
  let n = 0;
  for (const t of ecs.tables) n += t.ids.length;
  const out = new Float32Array(n * STRIDE);
  const spriteCode = new Map<Cell, number>();
  let o = 0;
  for (const t of ecs.tables) {
    const x = t.cols.x as number[], y = t.cols.y as number[], w = t.cols.w as number[], h = t.cols.h as number[];
    const z = t.cols["height.z"] as number[] | undefined, sprite = t.cols.sprite, facing = t.cols.facing;
    for (let i = 0; i < x.length; i++, o += STRIDE) {
      let code = spriteCode.get(sprite[i]);
      if (code === undefined) spriteCode.set(sprite[i], (code = spriteCode.size));
      out[o] = x[i];
      out[o + 1] = y[i];
      out[o + 2] = z ? z[i] : 0;
      out[o + 3] = w[i];
      out[o + 4] = h[i];
      out[o + 5] = code;
      out[o + 6] = (facing[i] as number | null) ?? 1;
    }
  }
  return out;
}

/** 표본 하나가 적어도 이만큼 걸리게 묶는다 (ms), 묶음은 이 횟수까지 */
const SAMPLE_MS = 5, MAX_BATCH = 500;

const median = (xs: number[]) => xs.slice().sort((a, b) => a - b)[xs.length >> 1];

export async function benchState(n: number, host: Host, reps = 11): Promise<{ entities: number; rows: Row[] }> {
  // 한 번이 짧은 일은 여러 번 묶어 잰다: 브라우저 시계는 0.1ms 단위이고, 몇 번만 돌리면 JIT 가 덜 된 코드를 재게 된다
  const time = async (run: () => unknown): Promise<number> => {
    const t = host.now();
    await run();
    const once = host.now() - t;
    const batch = Math.max(1, Math.min(MAX_BATCH, Math.ceil(SAMPLE_MS / Math.max(once, 0.001))));
    const sample = async () => {
      const t0 = host.now();
      for (let i = 0; i < batch; i++) await run();
      return (host.now() - t0) / batch;
    };
    for (let i = 0; i < 3; i++) await sample(); // 준비 운동 (JIT)
    const xs: number[] = [];
    for (let i = 0; i < reps; i++) xs.push(await sample());
    return median(xs);
  };
  const def = renderBench3dDef(n);
  let state = createState(def, 1);
  for (let i = 0; i < 5; i++) state = step(def, builtinSystems, state, []);
  const numeric = toTyped(state.ecs, false, false);
  const typed = toTyped(state.ecs, true, false);
  const canShare = typeof SharedArrayBuffer !== "undefined";
  const shared = canShare ? toTyped(state.ecs, true, true) : undefined;
  const frame = buildFrame(def, state);
  const json = JSON.stringify(state.ecs);
  const moved = cloneStore(state.ecs); // 열 순회가 고쳐 쓰는 복사본 (잴 State 는 그대로 둔다)
  const echo = host.echo();
  const rows: Row[] = [];
  try {
    rows.push({ name: "한 틱 (step, 3D 벤치 장면)", plain: await time(() => void (state = step(def, builtinSystems, state, []))), numeric: null, typed: null });
    rows.push({ name: "열 순회 (x += vx·dt)", plain: await time(() => movePlain(moved)), numeric: await time(() => moveTyped(numeric)), typed: await time(() => moveTyped(typed)) });
    rows.push({ name: "저장소 복사 (틱마다 한 번)", plain: await time(() => cloneStore(state.ecs)), numeric: await time(() => cloneTyped(numeric)), typed: await time(() => cloneTyped(typed)) });
    rows.push({ name: "해시", plain: await time(() => hashState(state)), numeric: null, typed: await time(() => hashTyped(typed)), note: "지금: State 전체의 JSON 글자를 FNV. 타입 배열: 열 값만 바이트로 바로 FNV (이름·저장소 밖 값은 뺀 어림)" });
    rows.push({ name: "JSON 으로 적기 (저장·리플레이·덤프)", plain: await time(() => JSON.stringify(state.ecs)), numeric: await time(() => typedJson(numeric)), typed: await time(() => typedJson(typed)), note: `글자 ${(json.length / 1e6).toFixed(1)}MB` });
    rows.push({
      name: "워커로 State 보내기 (복사)",
      plain: await time(() => echo.send(state.ecs)),
      numeric: await time(() => echo.send(numeric)),
      typed: await time(() => echo.send(typed)),
      note: "postMessage 구조 복제. 받는 쪽이 읽을 때까지",
    });
    rows.push({
      name: "워커로 State 보내기 (넘겨주기)",
      plain: null,
      numeric: null,
      typed: await time(() => {
        const copy = cloneTyped(typed);
        return echo.send(copy, buffersOf(copy));
      }),
      note: "보내는 쪽이 State 를 계속 쓰므로 복사 한 번 + 버퍼 소유권 이전",
    });
    rows.push({
      name: "워커와 State 같이 쓰기 (공유 메모리)",
      plain: null,
      numeric: null,
      typed: shared ? await time(() => echo.send(shared)) : null,
      note: shared ? "SharedArrayBuffer. 브라우저는 COOP/COEP 헤더가 있어야 켜진다 (GitHub Pages 는 못 준다)" : "이 환경에 SharedArrayBuffer 가 없다",
    });
    rows.push({ name: "워커로 JSON 글자 보내기 (적기 + 그쪽에서 읽기)", plain: await time(() => echo.send(JSON.stringify(state.ecs), undefined, true)), numeric: null, typed: null });
    rows.push({ name: "그리기 목록 만들기 (buildFrame)", plain: await time(() => buildFrame(def, state)), numeric: null, typed: null, note: `명령 ${frame.cmds.length}개` });
    rows.push({ name: "워커로 그리기 목록 보내기 (복사)", plain: await time(() => echo.send(frame)), numeric: null, typed: null, note: "입체는 그림마다 명령 하나 (자리는 Float32Array)" });
    rows.push({
      name: "워커로 그리기용 묶음 보내기 (만들기 + 넘겨주기)",
      plain: await time(() => {
        const packed = packDraw(state.ecs);
        return echo.send(packed, [packed.buffer as ArrayBuffer]);
      }),
      numeric: null,
      typed: null,
      note: "State 형식은 그대로, 그리기에 필요한 값만 Float32Array 하나로",
    });
  } finally {
    echo.close();
  }
  return { entities: n + 1, rows };
}
