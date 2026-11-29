// 적응 해상도: 프레임이 60fps 보다 느리면 캔버스 픽셀 수를 줄이고, 여유가 생기면 되돌린다. 순수 계산이고 시간은 browser.ts 가 넣는다.
//   프레임 간격만 보므로 여유가 얼마나 있는지는 알 수 없다: 줄인 뒤에는 가끔 조금 올려 보고, 다시 느려지면 올리기 전으로 돌아가 올려 보는 간격을 두 배로 늘린다.
//   줄여도 빨라지지 않으면 픽셀 때문이 아니다 (시뮬레이션이 느리거나 브라우저가 프레임을 묶었다): 되돌리고, 두 번 이어지면 그만둔다.

/** 한 번 판단하는 데 모으는 프레임 시간 (ms) */
const PERIOD_MS = 1000;
/** 배율을 바꾼 뒤 재지 않고 버리는 시간 (캔버스·텍스처를 다시 만드는 프레임) */
const SETTLE_MS = 300;
/** 이 간격을 넘는 프레임은 세지 않는다 (탭을 숨겼다 돌아옴, 디버거) */
const SKIP_MS = 1000;
/** 평균 프레임 간격이 이보다 길면 느린 것 (60fps = 16.7ms 에 여유 조금) */
const SLOW_MS = 17.6;
/** 줄일 때 맞추려는 프레임 간격 */
const TARGET_MS = 15;
/** 느린 구간이 이만큼 이어지면 줄인다 */
const SLOW_PERIODS = 2;
/** 줄인 뒤에도 느린데 평균 간격이 이 비율 아래로도 내려가지 않았으면 줄인 보람이 없는 것 */
const HELPED = 0.9;
/** 보람 없이 줄인 뒤 다시 줄여 보기까지 쉬는 구간 수 */
const HOLD_PERIODS = 8;
/** 보람 없는 줄이기가 이만큼 이어지면 그만둔다 (60fps 가 안 나오는 화면·시뮬레이션이 느린 게임). 괜찮은 구간이 한 번 나오면 다시 센다 */
const USELESS_MAX = 2;
/** 올려 볼 때 곱하는 배율 (픽셀 수로 약 1.17배) */
const RAISE = Math.sqrt(1.17);
/** 한 변 배율의 아래 끝 (픽셀 수로 1/4) */
export const MIN_RENDER_SCALE = 0.5;
/** 올려 보기까지 기다리는 괜찮은 구간 수: 아래 끝과 위 끝. 올렸다가 다시 느려지면 두 배, 올린 채로 괜찮으면 반 */
const WAIT_MIN = 3, WAIT_MAX = 60;

export interface Adapt {
  /** 프레임 하나의 간격(ms)을 넣고 지금 한 변 배율(MIN_RENDER_SCALE ~ 1)을 받는다 */
  frame(ms: number): number;
}

export function createAdapt(): Adapt {
  let scale = 1;
  let sum = 0, n = 0; // 이번 구간에 모은 시간·프레임 수
  let settle = 0; // 배율을 바꾼 뒤 버릴 남은 시간
  let slow = 0, fine = 0; // 이어진 느린·괜찮은 구간 수
  let wait = WAIT_MIN; // 올려 보기까지 기다릴 괜찮은 구간 수
  let hold = 0; // 줄여도 소용없었다: 이 구간 수만큼 줄이지 않는다
  let useless = 0; // 이어진 보람 없는 줄이기 수
  let cut: { from: number; avg: number } | undefined; // 바로 앞 구간에서 줄였다: 줄이기 전 배율·평균 간격
  let raisedFrom: number | undefined; // 올려 보는 중: 올리기 전 배율 (다시 느려지면 여기로 돌아간다)
  const set = (next: number) => {
    scale = Math.round(next * 100) / 100; // 백분의 일 단위: 끝값(0.5·1)에 정확히 닿는다
    settle = SETTLE_MS;
  };
  const period = (avg: number) => {
    if (hold) hold--;
    if (cut) {
      const before = cut;
      cut = undefined;
      if (avg > SLOW_MS && avg > before.avg * HELPED) {
        hold = HOLD_PERIODS;
        useless++;
        slow = 0;
        return set(before.from);
      }
      useless = 0;
    }
    if (avg > SLOW_MS) {
      fine = 0;
      if (++slow < SLOW_PERIODS) return;
      slow = 0;
      if (raisedFrom !== undefined) {
        // 올린 탓이다: 올리기 전으로 돌아가고 다음에는 더 오래 기다린다
        const back = raisedFrom;
        raisedFrom = undefined;
        wait = Math.min(wait * 2, WAIT_MAX);
        return set(back);
      }
      if (hold || useless >= USELESS_MAX || scale <= MIN_RENDER_SCALE) return;
      cut = { from: scale, avg };
      return set(Math.max(MIN_RENDER_SCALE, scale * Math.sqrt(Math.max(0.5, TARGET_MS / avg))));
    }
    slow = useless = 0;
    if (raisedFrom !== undefined) {
      raisedFrom = undefined;
      wait = Math.max(WAIT_MIN, wait / 2);
    }
    if (scale < 1 && ++fine > wait) {
      fine = 0;
      raisedFrom = scale;
      set(Math.min(1, scale * RAISE));
    }
  };
  return {
    frame(ms) {
      if (!(ms > 0) || ms > SKIP_MS) return scale;
      if (settle > 0) return (settle -= ms), scale;
      sum += ms;
      n++;
      if (sum >= PERIOD_MS) {
        const avg = sum / n;
        sum = n = 0;
        period(avg);
      }
      return scale;
    },
  };
}
