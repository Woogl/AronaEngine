# RuonEngine (v0)

AI First 2D 게임 엔진.

자연어 요청만으로 AI가 게임을 만들고, 스스로 플레이·검증하는 브라우저 게임 엔진. 의존성은 TypeScript·esbuild뿐이다.

```
npm install
npm run check                      # 타입체크 + 테스트 + 빌드
open dist/dodge.html               # 브라우저에서 바로 플레이 (방향키/WASD, R=재시작)
npm run sim -- dodge --seeds 1-20  # 봇 20판 플레이 통계
```

## 구조
```
src/engine/
  types.ts         데이터 타입 (State 는 순수 JSON)
  world.ts         createState / step(순수 함수) / hashState
  rng.ts           시드 RNG (상태가 State 안에 있음)
  systems.ts       빌트인 시스템 + SYSTEM_DOCS(AI용 카탈로그)
  validate.ts      game.json 정적 검증 (사람이 읽는 오류 메시지)
  headless.ts      runHeadless: 봇/리플레이로 끝까지 실행
  render-canvas.ts Canvas2D 렌더러 (상태를 읽기만 함)
  browser.ts       고정 타임스텝 루프 + 키보드 + window.__engine
games/dodge/       game.json(SSOT) · systems.ts · bots.ts · dodge.test.ts
tools/             sim.ts(CLI) · build.ts(단일 HTML) · browser-smoke.mjs(실브라우저 검증)
CLAUDE.md          에이전트 작업 규칙
```
