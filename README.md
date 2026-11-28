# AronaEngine (v0)

AI First 2D 게임 엔진.

**▶ 게임 목록 (바로 플레이): https://woogl.github.io/AronaEngine/**

**▶ 내 PC 에서 플레이 (Windows):** 저장소 폴더의 `play.bat` 을 더블클릭하면 서버가 뜨고 브라우저에 게임 목록이 열린다 (Node.js 필요, 창을 닫으면 종료).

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
engine/            폴더가 곧 의존 층 (tools/deps.ts 가 검사)
  sim/             결정론 시뮬레이션 (DOM·난수·시계 모름): types · world(step·hash) · ecs(아키타입+SoA, 덤프) · components ·
                   params(시스템 파라미터 DSL) · systems(빌트인 시스템: 어느 장르든 쓰는 장치) · spatial(공간 해시) · prefabs · tilemap · rng ·
                   validate · headless(봇·리플레이) · schema · music · thumbnail · draw(그리기 목록) + 테스트
  browser/         브라우저 전용: browser(루프·__engine) · renderer·render-webgpu·text-layer(WebGPU) · audio · fx · input · touch · inspector
  test/            contract(모든 게임 공통 계약 테스트)
modules/           기능 모듈 (게임 행동 하나씩: 점프 조작·순찰·밟기·스폰 등, game.json 의 use 로 켠다): input-move · jump · follow-pointer · patrol · stomp · spawner · shoot · hurt
games/dodge/       탑다운 회피 (랜덤 스폰, 마우스 조종, 최고점 저장, 게임 전용 시스템 예시)
games/platformer/  플랫포머 (타이틀+2스테이지 씬, 애니메이션, 파티클, 배경음악, 타일맵, 카메라. 규칙은 systems.ts)
games/barrage/     탄막 슈팅 (네온 벡터 그림 + 블룸, 보스 탄막 패턴 4개(shoot 모듈), 화면에 탄 1,500발 넘게, 규칙은 systems.ts)
games/breakout/    벽돌깨기 (바닷속 산호 테마, 화면 후처리: 파문·스캔라인·블룸. 문서만 보고 새 AI 가 만든 게임)
games/iron-rumble/ Iron Rumble: Run & Gun — 런앤건 (우주 기지 습격: 뛰며 쏘기·밟기·포탑·거대 메카 보스. 조작·순찰·밟기·탄막은 모듈, 사격·규칙은 systems.ts)
                   그림: Open Gunner Starter Kit — Master484, https://opengameart.org/content/open-gunner-starter-kit , CC-BY 3.0 (https://creativecommons.org/licenses/by/3.0/) / Explosion Set 1 — Master484, https://opengameart.org/content/explosion-set-1-m484-games , CC0. 수정: 배경을 투명하게, 프레임을 잘라 씀, 메카·큰 폭발 정수배 확대, 배경 띠는 타일을 이어 붙여 색·밝기 조정, 부서진 포탑은 포탑 그림을 어둡게 바꿈
tools/             sim.ts(CLI) · build.ts(단일 HTML) · dev.ts(개발 서버) · gallery.ts(게임 목록 페이지, 배포·개발 서버 공용) · schema.ts(schema/ 생성, 커밋 안 함) · assemble.ts(game.json + 항목 폴더 → game.gen.json) · format.ts(JSON 정규 포맷) · deps.ts(의존 방향) · codemap.ts(코드 지도, `npm run map`) · layout.ts(폴더 구조 검사) · docs-size.ts(문서 예산·AGENTS.md 길이 상한) · browser-smoke.mjs(실브라우저 검증) · thumbnails.ts(게임 썸네일 캡처)
.github/workflows/ ci.yml(PR 검증) · pages.yml(main → GitHub Pages)
AGENTS.md          에이전트 작업 규칙: 핵심 원칙 + 목차 (원본. CLAUDE.md 는 이것을 가리킴)
docs/rules/        주제별 자세한 규칙 (game·code·naming·testing·merge. AGENTS.md 목차에서 필요할 때 읽음)
```
