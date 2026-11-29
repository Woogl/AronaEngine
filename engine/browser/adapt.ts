// 적응 해상도: GPU 가 한 프레임을 그리는 데 60fps 에 맞추기 벅찬 시간이 걸리면 캔버스 픽셀 수를 줄이고, 여유가 생기면 되돌린다. 순수 계산이고 시간은 browser.ts 가 넣는다.
//   보는 값은 프레임 간격이 아니라 GPU 시간(렌더러의 gpuMs: 그리기를 보낸 때부터 GPU 가 끝냈다고 알릴 때까지)이다.
//   프레임 간격은 시뮬레이션이 느려도, 화면이 60Hz 가 아니어도 길어져서 픽셀 탓인지 가릴 수 없다. GPU 시간은 그런 것과 상관없다.
//   GPU 시간은 픽셀 수에 거의 비례하므로 목표 시간에 맞는 배율을 바로 셈한다. 줄였는데 셈한 만큼 줄지 않으면 픽셀 탓이 아니다 (꼭짓점이 많은 장면 등): 되돌리고 한동안 줄이지 않는다.

/** 한 구간으로 모으는 프레임 시간 (ms) */
const PERIOD_MS = 1000;
/** 배율을 바꾼 뒤 재지 않고 버리는 시간 (캔버스·텍스처를 다시 만드는 프레임, 앞 배율로 그린 프레임의 결과) */
const SETTLE_MS = 300;
/** 이 간격을 넘는 프레임은 세지 않는다 (탭을 숨겼다 돌아옴, 디버거) */
const SKIP_MS = 1000;
/** 구간의 평균 GPU 시간이 이보다 길면 줄인다 (60fps 한 프레임 16.7ms 에서 시뮬레이션·브라우저 몫을 뺀 것) */
const HIGH_MS = 14;
/** 구간의 평균 GPU 시간이 이보다 짧으면 올린다 */
const LOW_MS = 9;
/** 배율을 바꿀 때 맞추려는 GPU 시간 (HIGH 와 LOW 사이: 맞춘 뒤에는 가만히 있는다) */
const TARGET_MS = 11.5;
/** 이만큼 이어진 구간이 벅차야 줄이고, 여유 있어야 올린다. 올리기가 더 굼뜨다: 무거운 구간 사이의 짧은 틈에 올렸다가 다시 줄이지 않게 */
const CUT_PERIODS = 2, RAISE_PERIODS = 4;
/** 한 번에 바꾸는 픽셀 수 배율의 끝 (줄일 때·올릴 때) */
const CUT_MIN = 0.5, RAISE_MAX = 1.5;
/** 줄인 뒤 GPU 시간이 셈한 만큼의 이 몫도 줄지 않았으면 픽셀 탓이 아닌 것 */
const HELPED = 1 / 3;
/** 픽셀 탓이 아니었을 때 다시 줄여 보기까지 쉬는 구간 수: 처음 값과 위 끝. 그럴 때마다 두 배 */
const HOLD_MIN = 60, HOLD_MAX = 1920;
/** 한 변 배율의 아래 끝 (픽셀 수로 1/4) */
export const MIN_RENDER_SCALE = 0.5;

export interface Adapt {
  /** 프레임 하나의 간격(ms)과 그때의 GPU 시간(ms, 아직 모르면 0)을 넣고 지금 한 변 배율(MIN_RENDER_SCALE ~ 1)을 받는다 */
  frame(ms: number, gpuMs: number): number;
}

export function createAdapt(): Adapt {
  let scale = 1;
  let time = 0, sum = 0, n = 0; // 이번 구간에 모은 시간, GPU 시간 합·수
  let settle = 0; // 배율을 바꾼 뒤 버릴 남은 시간
  let high = 0, low = 0; // 이어진 벅찬·여유 있는 구간 수
  let hold = 0, holdNext = HOLD_MIN; // 줄이지 않고 쉴 남은 구간 수, 다음에 쉴 구간 수
  let cut: { from: number; before: number; expect: number } | undefined; // 방금 줄였다: 줄이기 전 배율·GPU 시간, 셈한 GPU 시간
  const set = (next: number) => {
    scale = Math.round(next * 100) / 100; // 백분의 일 단위: 끝값(0.5·1)에 정확히 닿는다
    settle = SETTLE_MS;
    high = low = 0;
  };
  const period = (gpu: number) => {
    if (hold) hold--;
    if (cut) {
      const { from, before, expect } = cut;
      cut = undefined;
      if (before - gpu < (before - expect) * HELPED) {
        hold = holdNext;
        holdNext = Math.min(holdNext * 2, HOLD_MAX);
        return set(from);
      }
    }
    high = gpu > HIGH_MS ? high + 1 : 0;
    low = gpu < LOW_MS ? low + 1 : 0;
    if (high >= CUT_PERIODS && !hold && scale > MIN_RENDER_SCALE) {
      const from = scale;
      set(Math.max(MIN_RENDER_SCALE, scale * Math.sqrt(Math.max(CUT_MIN, TARGET_MS / gpu))));
      cut = { from, before: gpu, expect: gpu * (scale / from) ** 2 };
      return;
    }
    if (low >= RAISE_PERIODS && scale < 1) set(Math.min(1, scale * Math.sqrt(Math.min(RAISE_MAX, TARGET_MS / gpu))));
  };
  return {
    frame(ms, gpuMs) {
      if (!(ms > 0) || ms > SKIP_MS || !(gpuMs > 0)) return scale;
      if (settle > 0) return (settle -= ms), scale;
      time += ms;
      sum += gpuMs;
      n++;
      if (time >= PERIOD_MS) {
        const gpu = sum / n;
        time = sum = n = 0;
        period(gpu);
      }
      return scale;
    },
  };
}
