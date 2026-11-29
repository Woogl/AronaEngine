// 적응 해상도: 프레임이 60fps 보다 느리면 캔버스 픽셀 수를 줄이고, 여유가 생기면 되돌린다. 순수 계산이고 시간은 browser.ts 가 넣는다.
//   프레임 간격만 보므로 여유가 얼마나 있는지, 느린 까닭이 픽셀인지는 알 수 없다. 그래서 배율을 바꿀 때마다 바꾸기 전·후 몇 초를 견줘 판정한다:
//   - 줄였는데 뚜렷이 빨라지지 않았으면 픽셀 탓이 아니다 (시뮬레이션이 느리다, 화면이 60Hz 가 아니다): 되돌리고, 다시 줄여 보기까지 쉬는 시간을 두 배로 늘린다.
//   - 줄인 채로는 느리든 빠르든 때마다 조금 올려 본다. 올려서 뚜렷이 느려졌으면 올리기 전으로 돌아가 다음에는 더 오래 기다리고, 아니면 그대로 둔다.
//   판정은 바꾼 뒤의 구간이 하나도 빠짐없이 그럴 때만 증거로 치고, 한쪽으로 기울어 있다 (줄이기는 증거가 있어야 남고, 올리기는 증거가 있어야 무른다): 픽셀과 상관없이 들쭉날쭉한 게임은 1 로 돌아온다.

/** 한 구간으로 모으는 프레임 시간 (ms) */
const PERIOD_MS = 1000;
/** 배율을 바꾼 뒤 재지 않고 버리는 시간 (캔버스·텍스처를 다시 만드는 프레임) */
const SETTLE_MS = 300;
/** 이 간격을 넘는 프레임은 세지 않는다 (탭을 숨겼다 돌아옴, 디버거) */
const SKIP_MS = 1000;
/** 구간의 평균 프레임 간격이 이보다 길면 느린 것 (60fps = 16.7ms 에 여유 조금) */
const SLOW_MS = 17.6;
/** 느린 구간이 이만큼 이어지면 줄인다 */
const SLOW_PERIODS = 2;
/** 배율을 바꾸기 전·후로 견주는 구간 수 */
const JUDGE_PERIODS = 3;
/** 견준 평균 간격이 이 비율 넘게 달라져야 뚜렷이 빨라진(느려진) 것 */
const CLEAR = 0.1;
/** 줄일 때 곱하는 배율 (픽셀 수로 반). 수직 동기는 간격을 주사율의 배수로 묶으므로 조금 줄여서는 빨라졌는지 알 수 없다 */
const CUT = Math.SQRT1_2;
/** 올려 볼 때 곱하는 배율 (픽셀 수로 약 1.17배) */
const RAISE = Math.sqrt(1.17);
/** 한 변 배율의 아래 끝 (픽셀 수로 1/4) */
export const MIN_RENDER_SCALE = 0.5;
/** 픽셀 탓이 아니라는 증거가 나온 뒤 다시 줄여 보기까지 쉬는 구간 수: 처음 값과 위 끝. 증거가 나올 때마다 두 배 */
const HOLD_MIN = 30, HOLD_MAX = 3600;
/** 올려 보기까지 기다리는 구간 수: 아래 끝과 위 끝. 올려서 느려지면 두 배, 괜찮으면 반 */
const WAIT_MIN = 3, WAIT_MAX = 60;

export interface Adapt {
  /** 프레임 하나의 간격(ms)을 넣고 지금 한 변 배율(MIN_RENDER_SCALE ~ 1)을 받는다 */
  frame(ms: number): number;
}

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

export function createAdapt(): Adapt {
  let scale = 1;
  let sum = 0, n = 0; // 이번 구간에 모은 시간·프레임 수
  let settle = 0; // 배율을 바꾼 뒤 버릴 남은 시간
  let recent: number[] = []; // 지금 배율에서 잰 구간 평균들 (최근 JUDGE_PERIODS 개)
  let since = 0; // 지금 배율에서 보낸 구간 수
  let hold = 0, holdNext = HOLD_MIN; // 줄이지 않고 쉴 남은 구간 수, 다음에 보람이 없으면 쉴 구간 수
  let wait = WAIT_MIN; // 올려 보기까지 기다릴 구간 수
  let trial: { kind: "cut" | "raise"; from: number; before: number } | undefined; // 방금 바꿨다: 판정을 기다리는 중
  const set = (next: number) => {
    scale = Math.round(next * 100) / 100; // 백분의 일 단위: 끝값(0.5·1)에 정확히 닿는다
    settle = SETTLE_MS;
    recent = [];
    since = 0;
  };
  const start = (kind: "cut" | "raise", next: number) => {
    // 줄일 때는 바로 앞 구간과 견준다 (무거운 장면이 막 시작됐으면 그 앞 구간들에는 괜찮던 때가 섞여 줄인 보람이 묻힌다)
    trial = { kind, from: scale, before: kind === "cut" ? recent[recent.length - 1] : mean(recent) };
    set(next);
  };
  /** 픽셀 탓이 아니라는 증거가 나왔다: 한동안 줄이지 않고, 다음에는 더 오래 쉰다 */
  const rest = () => {
    hold = holdNext;
    holdNext = Math.min(holdNext * 2, HOLD_MAX);
  };
  /** 판정: 바꾼 것을 물러야 하면 true. after = 바꾼 뒤의 구간들. 한 구간도 빠짐없이 그래야 증거로 친다 (느렸다 풀렸다 하는 게임에서 우연히 맞아떨어진 구간에 속지 않게) */
  const undo = (t: NonNullable<typeof trial>, after: number[]): boolean => {
    if (t.kind === "cut") {
      const helped = Math.max(...after) < t.before * (1 - CLEAR);
      if (!helped) rest();
      return !helped;
    }
    const hurt = Math.min(...after) > SLOW_MS && (t.before <= SLOW_MS || mean(after) > t.before * (1 + CLEAR)); // 괜찮다가 느려졌거나, 느리던 것이 뚜렷이 더 느려졌다
    if (t.before > SLOW_MS && !hurt) rest(); // 느린 채로 올렸는데 더 느려지지 않았다: 느린 까닭이 픽셀이 아니다
    wait = hurt ? Math.min(wait * 2, WAIT_MAX) : Math.max(WAIT_MIN, wait / 2);
    return hurt;
  };
  const period = (avg: number) => {
    if (hold) hold--;
    since++;
    recent.push(avg);
    if (recent.length > JUDGE_PERIODS) recent.shift();
    if (trial) {
      if (since < JUDGE_PERIODS) return;
      const t = trial;
      trial = undefined;
      if (undo(t, recent)) return set(t.from);
    }
    const slow = recent.length >= SLOW_PERIODS && recent.slice(-SLOW_PERIODS).every((a) => a > SLOW_MS);
    if (slow && !hold && scale > MIN_RENDER_SCALE) return start("cut", Math.max(MIN_RENDER_SCALE, scale * CUT));
    if (scale < 1 && since >= wait) start("raise", Math.min(1, scale * RAISE));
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
