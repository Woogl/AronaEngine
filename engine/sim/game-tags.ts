// 게임 태그 = 게임 목록 카드에 보이는 플레이어용 꼬리표 (스팀 사용자 태그처럼 장르·시점·그림체·분위기·길이·인원). game.json tags 가 고르는 공용 어휘.
// 엔진 기능 이름이 아니라 플레이어가 고를 때 쓰는 말이다 (엔진 기능 목록은 tools/features.ts 가 정의에서 뽑아 llms.txt 에 싣는다).
// 게임마다 말이 달라지지 않게 이 목록에서만 고른다. 새 말은 기존 말로 나타낼 수 없을 때만 알맞은 묶음에 더한다.

/** 묶음별 어휘 (묶음 순서는 문서·스키마에 보이는 순서일 뿐, 카드에는 게임이 적은 순서대로 보인다) */
export const GAME_TAG_GROUPS: readonly { group: string; tags: readonly string[] }[] = [
  { group: "장르", tags: ["액션", "플랫폼 게임", "슈팅", "RPG", "어드벤처", "전략", "퍼즐", "시뮬레이션", "카드 게임", "아케이드", "레이싱"] },
  { group: "세부 장르", tags: ["런앤건", "탄막", "핵 앤 슬래시", "메트로배니아", "벨트스크롤 액션", "타워 디펜스", "매치 3", "물리 퍼즐", "벽돌깨기", "러너", "덱빌딩", "도시 건설", "보스전", "탐험", "턴제", "몬스터 수집", "로그라이트", "오픈 월드", "운전", "방탈출"] },
  { group: "시점", tags: ["횡스크롤", "탑다운", "아이소메트릭", "1인칭", "3D"] },
  { group: "그림체", tags: ["픽셀 그래픽", "카툰", "손그림", "로우폴리", "네온"] },
  { group: "분위기", tags: ["귀여운", "캐주얼", "판타지", "다크 판타지", "SF", "동양풍"] },
  { group: "길이·난이도", tags: ["짧은", "어려움"] },
  { group: "인원", tags: ["로컬 협동", "온라인 협동"] },
];

export const GAME_TAGS: readonly string[] = GAME_TAG_GROUPS.flatMap((g) => g.tags);

/** 게임 하나가 다는 태그 수 (적으면 고르는 데 도움이 안 되고, 많으면 카드가 칩으로 덮인다) */
export const MIN_GAME_TAGS = 3;
export const MAX_GAME_TAGS = 6;

/** game.json tags 의 문제들 (없으면 빈 배열). tags 를 안 쓴 게임은 검사하지 않는다 */
export function gameTagErrors(tags: unknown): string[] {
  if (tags === undefined) return [];
  if (!Array.isArray(tags)) return ["tags: 문자열 배열 필요"];
  const errs: string[] = [];
  if (tags.length < MIN_GAME_TAGS || tags.length > MAX_GAME_TAGS) errs.push(`tags: ${MIN_GAME_TAGS}~${MAX_GAME_TAGS}개 (지금 ${tags.length}개)`);
  for (const t of tags) if (typeof t !== "string" || !GAME_TAGS.includes(t)) errs.push(`tags: ${JSON.stringify(t)} 는 공용 어휘에 없다 (engine/sim/game-tags.ts 에서 고른다)`);
  const dup = tags.filter((t, i) => tags.indexOf(t) !== i);
  if (dup.length) errs.push(`tags: 겹침 ${JSON.stringify([...new Set(dup)])}`);
  return errs;
}
