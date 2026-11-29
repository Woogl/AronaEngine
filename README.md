# AronaEngine

AI First 2D 게임 엔진.

**▶ 게임 목록 (바로 플레이): https://woogl.github.io/AronaEngine/**

**▶ 문서: https://woogl.github.io/AronaEngine/docs/** (변경 로그는 [CHANGELOG.md](CHANGELOG.md))

**▶ 내 PC 에서 플레이 (Windows):** 저장소 폴더의 `run_arona.bat` 을 더블클릭하면 서버가 뜨고 브라우저에 게임 목록이 열린다 (Node.js 필요, 게임 탭을 모두 닫으면 종료).

자연어 요청만으로 AI가 게임을 만들고, 스스로 플레이·검증하는 브라우저 게임 엔진. 의존성은 TypeScript·esbuild뿐이다.

```
npm install
npm run check                      # 생성물 + 타입체크 + 포맷 + 테스트 + 빌드
open dist/platformer.html          # 브라우저에서 바로 플레이 (방향키/WASD, 점프=↑/Space, R=재시작)
npm run sim -- breakout --seeds 1-20  # 봇 20판 플레이 통계
npm run dev                        # 개발 서버 (자동 새로고침), 모바일은 터치 패드 자동 표시
```

## 구조
```
engine/            폴더가 곧 의존 층 (tools/deps.ts 가 검사)
  sim/             결정론 시뮬레이션 (DOM·난수·시계 모름. 아래 "엔진 sim" 절)
  browser/         브라우저 전용 (아래 "엔진 browser" 절)
  test/            contract: 모든 게임이 지키는 공통 계약 테스트
modules/           기능 모듈 (게임 행동 하나씩, game.json 의 use 로 켠다. 아래 "기능 모듈" 절)
games/             샘플 게임 (장르마다 하나. 목록과 플레이는 위 링크, 그림 출처는 [docs/credits.md](docs/credits.md))
community/         커뮤니티 게임 (다른 사람이 PR 로 올린 게임. 올리는 법은 CONTRIBUTING.md)
tools/             sim.ts(CLI) · build.ts(단일 HTML) · dev.ts(개발 서버) · gallery.ts(게임 목록 페이지, 배포·개발 서버 공용 + 배포 사이트의 AI 용 안내 llms.txt) · schema.ts(schema/ 생성, 커밋 안 함) · assemble.ts(game.json + 항목 폴더 → game.gen.json) · format.ts(JSON 정규 포맷) · deps.ts(의존 방향) · codemap.ts(코드 지도, `npm run map`) · layout.ts(폴더 구조 검사) · docs-size.ts(문서 예산·AGENTS.md 길이 상한) · browser-smoke.mjs(실브라우저 검증) · thumbnails.ts(게임 썸네일 캡처) · migrate.ts(옛 schemaVersion 게임 올려 쓰기) · api-surface.ts(공개 API 잠금 api.lock.json) · docs-site.ts(문서 사이트 docs/)
.github/workflows/ ci.yml(PR 검증, main 은 GitHub Pages 배포까지)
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
| `motion-state` | 속도로 움직임 상태(서 있기·달리기·점프·낙하)와 보는 방향을 정해 애니메이션에 잇는다 |

## 엔진 sim (`engine/sim/`)
게임 규칙이 돌아가는 곳. 브라우저 없이도 똑같이 돌고, 같은 입력이면 늘 같은 결과가 나온다.

| 파일 | 하는 일 |
|---|---|
| `world` | 한 틱 진행: 시스템을 차례로 돌리고, 엔티티 생성·삭제를 반영하고, 씬을 바꾼다 |
| `types` | 엔진의 모든 데이터 모양 (게임 상태는 JSON 으로 저장할 수 있어야 한다) |
| `ecs` | 엔티티 저장소: 같은 컴포넌트 조합끼리 표로 묶어 빠르게 훑는다 |
| `components` | 엔진이 기본으로 주는 컴포넌트(깜빡임·수명·모습 등)와 컴포넌트 값 읽기 |
| `systems` | 기본 시스템: 이동·충돌·중력·애니메이션·씬 전환처럼 어느 장르든 쓰는 장치 |
| `params` | 시스템 설정값 정의: 한 번 적으면 타입 검사·game.json 검증·문서가 함께 나온다 |
| `prefabs` | 프리팹 이어받기(extends)와 함께 생기는 자식 엔티티 |
| `tilemap` | 타일맵 조회: 벽·발판·가시, 경사면, 시야 선(raycast), 벽을 돌아가는 길 찾기(findPath) |
| `spatial` | 충돌 후보를 격자로 줄여 겹침 검사를 빠르게 |
| `camera` | 카메라 따라가기·줌 |
| `draw` | 무엇을 어디에 그릴지 목록을 만든다 (그리는 건 브라우저 렌더러) |
| `picture` | 그림 하나(픽셀아트·PNG·벡터)를 뒤집기·돌리기·투명도·섞는 방식까지 그리기 명령으로 푼다 |
| `ui` · `kit` | 버튼 고르기, 엔진이 주는 UI 부품(버튼·패널·대화창) |
| `dialogue` | 대사를 한 줄씩 보여 주고 선택지를 받는다 |
| `locale` | 다국어 글 고르기 |
| `math` · `rng` | 어느 브라우저에서나 같은 결과가 나오는 삼각함수와 난수 |
| `music` | 음표 문자열 읽기 |
| `validate` · `schema` | game.json 오류를 실행 전에 찾고, 에디터 자동완성용 스키마를 만든다 |
| `catalog` | 시스템마다 설정값·설명을 모아 `schema/systems.md` 를 만든다 |
| `headless` | 브라우저 없이 봇으로 게임을 끝까지 돌린다 (자동 플레이테스트) |
| `thumbnail` | 게임 목록 카드에 쓸 첫 화면 |

## 엔진 browser (`engine/browser/`)
화면·소리·입력. 게임 상태를 읽기만 하고 바꾸지 않는다.

| 파일 | 하는 일 |
|---|---|
| `browser` | 게임 루프, 저장, 디버그 API(`window.__engine`) |
| `renderer` · `render-webgpu` | WebGPU 로 그리기 목록을 그린다 (유일한 렌더러) |
| `render-atlas` | 그림들을 텍스처 한 장에 모은다 |
| `render-shader` | 사각형·원·선·삼각형을 칠하는 셰이더 |
| `render-post` | 화면 후처리: 블룸·비네트·스캔라인·파문 |
| `text-layer` | HUD·UI 글자 |
| `input` | 키보드·패드·마우스·터치를 액션 이름으로 모은다 |
| `touch` | 모바일 가상 패드 (actions 에서 자동으로 만든다) |
| `audio` | 효과음과 배경음악 |
| `fx` | 파티클·파문 연출 |
| `inspector` | 히트박스·상태 패널·한 틱씩 진행 (F2) |
