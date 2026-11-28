// 결정론 수학: JS 엔진(브라우저·Node 버전)마다 결과가 같은 삼각함수. sim·게임 코드는 Math.sin·cos 대신 이것을 쓴다.
//   Math.sin·cos·atan2·exp·pow·hypot·** 등은 명세가 정확도를 정하지 않아 마지막 자리가 엔진마다 다르고 리플레이 해시가 갈린다 (`npm run deps` 가 막는다).
//   사칙연산·floor·round·abs·min·max 는 IEEE 754 로 어디서나 같다. Math.sqrt 는 명세상 정확도가 구현에 맡겨져 있지만
//   모든 주요 엔진이 하드웨어 sqrt 로 정확히 반올림한다 (명세가 아니라 관행).

const DEG = Math.PI / 180;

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
