# RuonEngine — 에이전트 작업 규칙

이 저장소는 **AI가 100% 작성·검증하는** 브라우저 게임 엔진이다. 사람은 자연어로 요청하고, AI는 아래 루프로 작업한다.

## 핵심 원칙
1. **게임 정의는 `games/<id>/game.json` 이 단일 진실 원천(SSOT)이다.** 수치·프리팹·시스템 순서·HUD는 전부 여기. TS 코드에 매직 넘버를 두지 않는다.
2. **시뮬레이션은 결정론적이다.** `Math.random`, `Date`, `performance` 금지 (테스트가 막는다). 난수는 `ctx.rng`, 시간은 `ctx.dt`/`state.tick`.
3. **상태(State)는 JSON 직렬화 가능해야 한다.** 함수·클래스 인스턴스·Map/Set 금지. 엔티티 커스텀 값은 `entity.data`, 전역 값은 `state.vars`.
4. **빌트인 시스템으로 먼저 표현하고**, 불가능할 때만 `games/<id>/systems.ts` 에 게임 전용 시스템을 추가한다. 여러 게임에 쓸 만하면 `src/engine/systems.ts` 로 올리고 `SYSTEM_DOCS` 를 갱신한다.
5. **"재밌다/밸런스 맞다"는 봇 수치로 말한다.** 밸런스 변경 시 `npm run sim` 결과(승률·생존시간)를 전후로 보고한다.

## 작업 루프 (매 변경마다)
```
npm run typecheck          # 타입
npm test                   # 정의 검증 + 결정론 + 리플레이 + 밸런스 계약
npm run sim -- <game> --bot greedy --seeds 1-20   # 봇 플레이 통계
npm run build              # dist/<game>.html 단일 파일
node tools/browser-smoke.mjs <game>               # 실제 브라우저에서 실행 + 스크린샷 (dist/<game>-smoke.png)
```
한 번에: `npm run check`. 스크린샷은 직접 열어 화면을 눈으로 확인한다.

## 새 게임 만들기
1. `games/dodge` 를 복사해 `games/<id>` 생성, `game.json` 의 `id` 변경.
2. `game.json` 수정 → `npm run sim -- <id>` 가 정의 오류를 먼저 알려준다.
3. `bots.ts` 에 최소 `idle`(하한) 과 숙련 봇(상한) 작성.
4. `<id>.test.ts` 에 게임 계약(이겨야 하는 조건, 져야 하는 조건) 작성.

## 버그 재현
브라우저 콘솔에서 `copy(JSON.stringify(__engine.exportReplay()))` → 파일 저장 → `npm run sim -- <game> --replay file.json`.
같은 해시가 나오면 재현 성공. 이 리플레이를 테스트로 박제한 뒤 고친다.

## 브라우저 디버그 API (`window.__engine`)
`pause() resume() reset(seed) step(n, actions) getState() hash() exportReplay()`
브라우저와 헤드리스는 같은 입력이면 같은 해시를 낸다 (검증됨).

## 빌트인 시스템 카탈로그
`src/engine/systems.ts` 의 `SYSTEM_DOCS` 참고.
