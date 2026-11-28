# RuonEngine (v0)

AI First 2D 게임 엔진.

**▶ 게임 목록 (바로 플레이): https://woogl.github.io/RuonEngine/**

자연어 요청만으로 AI가 게임을 만들고, 스스로 플레이·검증하는 브라우저 게임 엔진. 의존성은 TypeScript·esbuild뿐이다.

```
npm install
npm run check                      # 생성물 + 타입체크 + 포맷 + 테스트 + 빌드
open dist/platformer.html          # 브라우저에서 바로 플레이 (방향키/WASD, 점프=↑/Space, R=재시작)
npm run sim -- dodge --seeds 1-20  # 봇 20판 플레이 통계
npm run dev                        # 개발 서버 (자동 새로고침), 모바일은 터치 패드 자동 표시
```

## 구조
```
engine/
  types.ts         데이터 타입 (State 는 순수 JSON)
  world.ts         createState / step(순수 함수) / hashState / sceneDef(씬 적용)
  ecs.ts           정통 ECS 저장소: 아키타입 테이블 + SoA 열, 읽기 쉬운 덤프(entities/dumpState)
  components.ts    컴포넌트 선언·빌트인 컴포넌트
  tilemap.ts       타일 조회/충돌 헬퍼, 프리팹 마커 스폰
  contract.ts      모든 게임 공통 계약 테스트 (gameContract)
  audio.ts         WebAudio 효과음 + 배경음악 시퀀서 (브라우저 전용)
  music.ts         음표 문자열 파서 (검증·재생 공용)
  fx.ts            이벤트 파티클 (브라우저 전용, State 밖)
  input.ts         키보드·게임패드·마우스·포인터 → 액션 이름
  rng.ts           시드 RNG (상태가 State 안에 있음)
  params.ts        시스템 파라미터 DSL (타입 + 검증 + 문서를 한 곳에서)
  systems.ts       빌트인 시스템 (카탈로그는 schema/systems.md 로 자동 생성)
  validate.ts      game.json 정적 검증 (사람이 읽는 오류 메시지)
  headless.ts      runHeadless: 봇/리플레이로 끝까지 실행
  draw.ts          그리기 목록: State → 백엔드와 무관한 그리기 명령 (렌더러 인터페이스)
  renderer.ts      렌더러 인터페이스·만들기 (WebGPU 하나, 없으면 미지원 안내)
  render-webgpu.ts WebGPU 렌더러 (인스턴스 사각형 한 번에, 스프라이트 아틀라스)
  text-layer.ts    HUD 글자를 2D 캔버스에 그림 (WebGPU 가 텍스처로 올림)
  touch.ts         모바일 가상 패드 (actions 에서 자동 생성)
  schema.ts        game.json JSON Schema (+ schema/game.schema.json)
  browser.ts       고정 타임스텝 루프 + 입력/오디오/파티클/저장 + window.__engine
games/dodge/       탑다운 회피 (랜덤 스폰, 마우스 조종, 최고점 저장, 게임 전용 시스템 예시)
games/platformer/  플랫포머 (타이틀+2스테이지 씬, 애니메이션, 파티클, 배경음악, 타일맵, 카메라. 빌트인만 사용)
tools/             sim.ts(CLI) · build.ts(단일 HTML) · dev.ts(개발 서버) · schema.ts(schema/ 생성, 커밋 안 함) · assemble.ts(game.json + 항목 폴더 → game.gen.json) · format.ts(JSON 정규 포맷) · deps.ts(의존 방향) · codemap.ts(코드 지도, `npm run map`) · layout.ts(폴더 구조 검사) · docs-size.ts(문서 예산·AGENTS.md 길이 상한) · browser-smoke.mjs(실브라우저 검증) · thumbnails.ts(게임 썸네일 캡처)
.github/workflows/ ci.yml(PR 검증) · pages.yml(main → GitHub Pages)
AGENTS.md          에이전트 작업 규칙: 핵심 원칙 + 목차 (원본. CLAUDE.md 는 이것을 가리킴)
docs/rules/        주제별 자세한 규칙 (game·code·naming·testing·merge. AGENTS.md 목차에서 필요할 때 읽음)
```
