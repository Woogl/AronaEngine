// 적응 해상도: GPU 가 한 프레임을 그리는 데 60fps 에 맞추기 벅찬 시간을 쓰면 캔버스 픽셀 수를 줄이고, 여유가 생기면 되돌린다. 순수 계산이고 시간은 browser.ts 가 넣는다.
//   보는 값은 프레임 간격이 아니라 GPU 시간(렌더러의 gpuMs: GPU 가 그 프레임의 패스들을 그리는 데 쓴 시간)이다.
//   프레임 간격은 시뮬레이션이 느려도, 화면이 60Hz 가 아니어도 길어져서 픽셀 탓인지 가릴 수 없다. GPU 시간은 그런 것과 상관없다.
//   GPU 시간은 픽셀 수에 거의 비례하므로 목표 시간에 맞는 배율을 바로 셈한다. 그래도 픽셀 탓이 아닐 수 있어서 (꼭짓점이 많은 장면 등) 두 가지로 확인한다:
//   - 줄였는데 셈한 만큼 줄지 않았으면 되돌리고 한동안 줄이지 않는다.
//   - 줄인 채로는 때마다 한 단계 올려 본다 (잠깐만: 픽셀 탓이면 그동안 프레임을 놓치므로 PROBE_MS 만 재고 바로 정한다. 그래도 자리 잡는 시간까지 0.8초쯤은 놓친다). 셈한 만큼 늘지 않으면 픽셀 탓이 아니니 올린 채로 두고, 늘어서 벅차면 올리기 전으로 돌아가 다음에는 더 오래 기다린다.

/** 한 구간으로 모으는 프레임 시간 (ms) */
const PERIOD_MS = 1000;
/** 배율을 바꾼 뒤 재지 않고 버리는 시간 (캔버스·텍스처를 다시 만드는 프레임, 앞 배율로 그린 프레임의 결과) */
const SETTLE_MS = 300;
/** 이 간격을 넘는 프레임은 세지 않는다 (탭을 숨겼다 돌아옴, 디버거) */
const SKIP_MS = 1000;
/** 구간의 평균 GPU 시간이 이보다 길면 줄인다 (60fps 한 프레임 16.7ms 에 여유를 둔 것) */
const HIGH_MS = 14;
/** 구간의 평균 GPU 시간이 이보다 짧으면 올린다 */
const LOW_MS = 9;
/** 배율을 바꿀 때 맞추려는 GPU 시간 (HIGH 와 LOW 사이: 맞춘 뒤에는 가만히 있는다) */
const TARGET_MS = 11.5;
/** 이만큼 이어진 구간이 벅차야 줄이고, 여유 있어야 올린다. 올리기가 더 굼뜨다: 무거운 구간 사이의 짧은 틈에 올렸다가 다시 줄이지 않게 */
const CUT_PERIODS = 2, RAISE_PERIODS = 4;
/** 한 번에 바꾸는 픽셀 수 배율의 끝 (줄일 때·올릴 때) */
const CUT_MIN = 0.5, RAISE_MAX = 1.5;
/** 확인: 줄였을 때 줄이기 전·후로 견주는 구간 수 (올려 볼 때는 PROBE_MS 한 번) */
const JUDGE_PERIODS = 3;
/** 올려 본 뒤 재는 시간 (ms). 줄인 것을 확인할 때(JUDGE_PERIODS 구간)보다 훨씬 짧다: 픽셀 탓인 기기에서는 올려 본 동안 60fps 가 깨지므로 판정할 수 있는 한 짧게 본다 (SETTLE_MS 와 합쳐 0.8초쯤) */
const PROBE_MS = 500;
/** 확인: GPU 시간이 셈한 만큼의 이 몫도 달라지지 않았으면 픽셀 탓이 아닌 것 */
const FOLLOWED = 1 / 3;
/** 올려 볼 때 곱하는 배율 (픽셀 수로 1.5배: 장면 무게가 흔들려도 GPU 시간이 따라 느는지 보일 만큼) */
const PROBE = Math.sqrt(1.5);
/** 줄인 채로 올려 보기까지 기다리는 구간 수: 처음 값과 위 끝. 올려서 벅찼으면 두 배, 픽셀 탓이 아니었으면 처음 값으로 */
const TRUST_MIN = 10, TRUST_MAX = 320;
/** 픽셀 탓이 아니었을 때 다시 줄여 보기까지 쉬는 구간 수: 처음 값과 위 끝. 그럴 때마다 두 배 */
const HOLD_MIN = 60, HOLD_MAX = 1920;
/** 한 변 배율의 아래 끝 (픽셀 수로 1/4) */
export const MIN_RENDER_SCALE = 0.5;

export interface Adapt {
  /** 프레임 하나의 간격(ms)과 그때의 GPU 시간(ms, 모르면 0)을 넣고 지금 한 변 배율(MIN_RENDER_SCALE ~ 1)을 받는다 */
  frame(ms: number, gpuMs: number): number;
}

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

export function createAdapt(): Adapt {
  let scale = 1;
  let time = 0, sum = 0, n = 0; // 이번 구간에 모은 시간, GPU 시간 합·수
  let settle = 0; // 배율을 바꾼 뒤 버릴 남은 시간
  let recent: number[] = []; // 지금 배율에서 잰 구간 평균들 (최근 JUDGE_PERIODS 개)
  let since = 0; // 지금 배율에서 보낸 구간 수
  let high = 0, low = 0; // 이어진 벅찬·여유 있는 구간 수
  let hold = 0, holdNext = HOLD_MIN; // 줄이지 않고 쉴 남은 구간 수, 다음에 쉴 구간 수
  let trust = TRUST_MIN; // 줄인 채로 올려 보기까지 기다릴 구간 수
  // 방금 바꿨다 (확인을 기다리는 중): 줄였나 올려 봤나, 바꾸기 전 배율·GPU 시간, 픽셀 탓이라면 나올 GPU 시간
  let trial: { kind: "cut" | "probe"; from: number; before: number; expect: number } | undefined;
  const set = (next: number) => {
    scale = Math.round(next * 100) / 100; // 백분의 일 단위: 끝값(0.5·1)에 정확히 닿는다
    settle = SETTLE_MS;
    recent = [];
    since = high = low = 0;
  };
  /** 배율을 바꾸고 확인을 건다 */
  const tryScale = (kind: "cut" | "probe", next: number) => {
    // 줄일 때는 줄이게 만든 벅찬 구간들만 견준다 (무거운 장면이 막 시작됐으면 그 앞 구간에는 가볍던 때가 섞여 있다).
    // 올려 볼 때는 바로 앞 구간과 견준다 (올려 본 짧은 시간과 가장 가까운 때라 장면 무게가 덜 달라져 있다)
    const from = scale, before = mean(recent.slice(kind === "cut" ? -CUT_PERIODS : -1));
    set(next);
    trial = { kind, from, before, expect: before * (scale / from) ** 2 };
  };
  /** 픽셀 탓이 아니라는 증거가 나왔다: 한동안 줄이지 않고, 다음에는 더 오래 쉰다 */
  const rest = () => {
    hold = holdNext;
    holdNext = Math.min(holdNext * 2, HOLD_MAX);
  };
  const period = (gpu: number) => {
    if (hold) hold--;
    since++;
    high = gpu > HIGH_MS ? high + 1 : 0;
    low = gpu < LOW_MS ? low + 1 : 0;
    recent.push(gpu);
    if (recent.length > JUDGE_PERIODS) recent.shift();
    if (trial) {
      if (trial.kind === "cut" && since < JUDGE_PERIODS) return;
      const { kind, from, before, expect } = trial, after = kind === "cut" ? mean(recent) : gpu;
      trial = undefined;
      const followed = Math.abs(after - before) >= Math.abs(expect - before) * FOLLOWED && after > before === expect > before;
      if (!followed && Math.max(before, after) > HIGH_MS) rest(); // 벅찬데 픽셀 수를 바꿔도 꿈쩍하지 않는다
      if (kind === "cut" && !followed) return set(from);
      if (kind === "probe") {
        if (followed && after > HIGH_MS) return (trust = Math.min(trust * 2, TRUST_MAX)), set(from);
        if (!followed) trust = TRUST_MIN;
      }
    }
    if (high >= CUT_PERIODS && !hold && scale > MIN_RENDER_SCALE) return tryScale("cut", Math.max(MIN_RENDER_SCALE, scale * Math.sqrt(Math.max(CUT_MIN, TARGET_MS / gpu))));
    if (scale >= 1) return;
    if (low >= RAISE_PERIODS) return set(Math.min(1, scale * Math.sqrt(Math.min(RAISE_MAX, TARGET_MS / gpu))));
    if (since >= trust && gpu >= LOW_MS) tryScale("probe", Math.min(1, scale * PROBE)); // 여유 있을 때는 올려 볼 것 없이 위의 올리기가 맡는다
  };
  return {
    frame(ms, gpuMs) {
      if (!(ms > 0) || ms > SKIP_MS || !(gpuMs > 0)) return scale;
      if (settle > 0) return (settle -= ms), scale;
      time += ms;
      sum += gpuMs;
      n++;
      if (time >= (trial?.kind === "probe" ? PROBE_MS : PERIOD_MS)) {
        const gpu = sum / n;
        time = sum = n = 0;
        period(gpu);
      }
      return scale;
    },
  };
}
