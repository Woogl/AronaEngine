// 결정론 수학: JS 엔진(브라우저·Node 버전)마다 결과가 같은 삼각함수. sim·게임 코드는 Math.sin·cos 대신 이것을 쓴다.
//   Math.sin·cos·atan2·exp·pow·hypot·** 등은 명세가 정확도를 정하지 않아 마지막 자리가 엔진마다 다르고 리플레이 해시가 갈린다 (`npm run deps` 가 막는다).
//   사칙연산·floor·round·abs·min·max 는 IEEE 754 로 어디서나 같고, Math.sqrt 도 모든 주요 엔진이 정확히 반올림한다.

const DEG = Math.PI / 180;

/** 결정론 [cos, sin] (도 단위). 90° 단위로 접은 뒤 테일러 다항식(오차 약 5e-13)으로 계산한다 */
export function cosSin(deg: number): [number, number] {
  const q = Math.round(deg / 90);
  const x = (deg - q * 90) * DEG; // |x| <= π/4
  const x2 = x * x;
  const s = x * (1 - (x2 / 6) * (1 - (x2 / 20) * (1 - (x2 / 42) * (1 - (x2 / 72) * (1 - (x2 / 110) * (1 - x2 / 156))))));
  const c = 1 - (x2 / 2) * (1 - (x2 / 12) * (1 - (x2 / 30) * (1 - (x2 / 56) * (1 - (x2 / 90) * (1 - x2 / 132)))));
  const k = ((q % 4) + 4) % 4;
  return k === 0 ? [c, s] : k === 1 ? [-s, c] : k === 2 ? [-c, -s] : [s, -c];
}
