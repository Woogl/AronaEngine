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
                   params(시스템 설정값 정의) · systems(빌트인 시스템: 어느 장르든 쓰는 장치) · spatial(공간 해시) · prefabs · tilemap · rng ·
                   validate · headless(봇·리플레이) · schema · music · thumbnail · draw(그리기 목록) + 테스트
  browser/         브라우저 전용: browser(루프·__engine) · renderer·render-webgpu·text-layer(WebGPU) · audio · fx · input · touch · inspector
  test/            contract(모든 게임 공통 계약 테스트)
modules/           기능 모듈 (게임 행동 하나씩, 게임이 import 해서 켠다. 아래 "기능 모듈" 절)
games/             샘플 게임 (장르마다 하나. 목록과 플레이는 위 링크, 그림 출처는 CREDITS.md)
tools/             sim.ts(CLI) · build.ts(단일 HTML) · dev.ts(개발 서버) · gallery.ts(게임 목록 페이지, 배포·개발 서버 공용) · schema.ts(schema/ 생성, 커밋 안 함) · assemble.ts(game.json + 항목 폴더 → game.gen.json) · format.ts(JSON 정규 포맷) · deps.ts(의존 방향) · codemap.ts(코드 지도, `npm run map`) · layout.ts(폴더 구조 검사) · docs-size.ts(문서 예산·AGENTS.md 길이 상한) · browser-smoke.mjs(실브라우저 검증) · thumbnails.ts(게임 썸네일 캡처)
.github/workflows/ ci.yml(PR 검증) · pages.yml(main → GitHub Pages)
AGENTS.md          에이전트 작업 규칙: 핵심 원칙 + 목차 (원본. CLAUDE.md 는 이것을 가리킴)
docs/rules/        주제별 자세한 규칙 (game·code·naming·testing·merge. AGENTS.md 목차에서 필요할 때 읽음)
```

## 기능 모듈
게임이 골라 켜는 행동 하나씩 (`modules/<이름>/`). 장르에 묶이지 않아 자유롭게 섞는다. 설정값은 `schema/systems.md` (`npm run schema` 로 생성).

| 모듈 | 하는 일 |
|---|---|
| `input-move` | 방향키·패드·터치 방향으로 캐릭터를 움직인다 (가속·감속, 공중 조작 비율) |
| `jump` | 땅에 있을 때 점프 (떨어진 직후에도 잠깐 뛸 수 있고, 착지 직전에 누른 것도 기억하고, 짧게 누르면 낮게 뛴다) |
| `follow-pointer` | 마우스·손가락이 있는 쪽으로 따라 움직인다 |
| `patrol` | 적이 좌우로 걷다가 벽이나 낭떠러지에서 돌아선다 |
| `stomp` | 위에서 떨어지며 밟으면 밟기, 옆에서 닿으면 맞음으로 나눈다 |
| `spawner` | 정해진 간격으로 프리팹을 만들어 낸다 (점점 빨라지게, 무작위 속도로) |
| `shoot` | 버튼이나 일정 주기로 탄을 쏜다 (한 발·부채꼴·고리·나선, 조준·사거리·시야 거르기) |
| `hurt` | 맞으면 잠깐 무적이 되어 깜빡이고 튕겨 나며 피격을 알린다 |
| `phases` | 체력 같은 수치가 어느 구간에 있는지로 상태를 바꾼다 (보스 단계 등) |
