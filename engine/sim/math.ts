// 결정론 수학: JS 엔진(브라우저·Node 버전)마다 결과가 같은 삼각함수. sim·게임 코드는 Math.sin·cos 대신 이것을 쓴다.
//   Math.sin·cos·atan2·exp·pow·hypot·** 등은 명세가 정확도를 정하지 않아 마지막 자리가 엔진마다 다르고 리플레이 해시가 갈린다 (`npm run deps` 가 막는다).
//   사칙연산·floor·round·abs·min·max 는 IEEE 754 로 어디서나 같다. Math.sqrt 는 명세상 정확도가 구현에 맡겨져 있지만
//   모든 주요 엔진이 하드웨어 sqrt 로 정확히 반올림한다 (명세가 아니라 관행).
import type { IsoDef, Vec } from "./types.ts";

const DEG = Math.PI / 180;

/** 바닥 좌표 (x, y) → 아이소 평면 좌표 (camera.iso, 배율 1 의 화면 px, 카메라 전). 그 칸의 화면 자리 = (평면 − state.camera) × zoom */
export function isoProject(iso: IsoDef, x: number, y: number): Vec {
  return { x: ((x - y) * iso.tileW) / (2 * iso.cell), y: ((x + y) * iso.tileH) / (2 * iso.cell) };
}

/** v 를 lo~hi 안으로 (lo > hi 면 hi) */
export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** 각도(도)를 -180 초과 180 이하로 접는다. 두 방향의 차이(돌 쪽·크기)는 wrapAngle(b - a) */
export function wrapAngle(deg: number): number {
  const d = ((deg % 360) + 360) % 360;
  return d > 180 ? d - 360 : d;
}

/** 벡터 (x, y) 의 길이. 거리는 len(bx - ax, by - ay). Math.hypot 은 엔진마다 결과가 달라 쓰지 않는다 */
export function len(x: number, y: number): number {
  return Math.sqrt(x * x + y * y);
}

/** 결정론 [cos, sin] (도 단위). 90° 단위로 접은 뒤 테일러 다항식(오차 약 1e-15)으로 계산한다.
 *  cos(-θ) === cos(θ), sin(-θ) === -sin(θ) 가 비트 단위로 성립하고, -0 은 돌려주지 않는다. */
export function cosSin(deg: number): [number, number] {
  const t = deg / 90;
  const q = t < 0 ? -Math.round(-t) : Math.round(t); // 0 에서 먼 쪽으로 반올림: ±45° 가 같은 다항식을 타야 좌우 대칭이 맞는다
  const r = deg - q * 90; // |r| <= 45, 오차 없이 계산된다 (Sterbenz)
  if (r === 45 || r === -45) return turn(q, Math.SQRT1_2, r < 0 ? -Math.SQRT1_2 : Math.SQRT1_2); // 다항식 둘이 1ulp 갈리는 접기 경계: 참값으로
  const x = r * DEG;
  const x2 = x * x;
  const s = x * (1 - (x2 / 6) * (1 - (x2 / 20) * (1 - (x2 / 42) * (1 - (x2 / 72) * (1 - (x2 / 110) * (1 - (x2 / 156) * (1 - x2 / 210)))))));
  const c = 1 - (x2 / 2) * (1 - (x2 / 12) * (1 - (x2 / 30) * (1 - (x2 / 56) * (1 - (x2 / 90) * (1 - (x2 / 132) * (1 - (x2 / 182) * (1 - x2 / 240)))))));
  return turn(q, c, s);
}

/** [c, s] 를 90° × q 만큼 돌린다 */
function turn(q: number, c: number, s: number): [number, number] {
  const k = ((q % 4) + 4) % 4;
  const [cos, sin] = k === 0 ? [c, s] : k === 1 ? [-s, c] : k === 2 ? [-c, -s] : [s, -c];
  return [cos + 0, sin + 0]; // -0 + 0 === +0: 상태를 바이트로 해시해도 0 과 -0 이 갈리지 않는다
}

/** 결정론 방향각: 벡터 (x, y) 의 각도를 가장 가까운 정수 도로 (-179~180, 0 = 오른쪽, 90 = 아래: 화면 좌표의 시계 방향).
 *  atan2 대신 cosSin 으로 0~90° 를 이분 탐색한다. (0, 0)·무한·NaN 이면 0 */
export function angleOf(x: number, y: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return 0;
  const m = Math.max(Math.abs(x), Math.abs(y));
  if (m === 0) return 0;
  const a = Math.abs(x) / m, b = Math.abs(y) / m; // 크기를 1 로 맞춘다 (아주 작은 수에서 곱이 0 으로 잘리지 않게, 나눗셈은 IEEE 로 어디서나 같다)
  // 첫 사분면에서 (a, b) 쪽 각 d: sin(d)*a - cos(d)*b 가 d 에 따라 늘어나니 0 을 넘는 곳을 찾는다
  const cross = (d: number) => { const [c, s] = cosSin(d); return s * a - c * b; };
  let lo = 0, hi = 90;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cross(mid) < 0) lo = mid;
    else hi = mid;
  }
  const d = Math.abs(cross(lo)) <= Math.abs(cross(hi)) ? lo : hi;
  const q = x >= 0 ? d : 180 - d;
  const deg = y >= 0 ? q : -q;
  return deg === -180 ? 180 : deg + 0;
}
