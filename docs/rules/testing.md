# 검사·테스트·디버그

> 검사 명령, 검증 기준, 브라우저 스모크, 버그 재현이 필요할 때 읽는다. 핵심 원칙은 [AGENTS.md](../../AGENTS.md).

## 작업 루프 (매 변경마다)
```
npm run typecheck          # 타입
npm test                   # 정의 검증 + 결정론 + 리플레이 + 게임 계약
npm run sim -- <game> --seeds 1-20   # 봇 플레이 통계 (--bot <이름>, 없으면 썸네일 봇. --json: 결과·오류를 JSON 문서 하나로, 오류는 error.code. JSON 만 받으려면 npm run -s sim)
npm run build              # dist/<game>.html 단일 파일
npm run smoke -- <game>                           # 실제 브라우저에서 실행 + 스크린샷 (dist/<game>-smoke.png)
npm run bench              # 엔티티 수별 헤드리스 한 틱 시간 (목표: 10,000 개 16ms 안)
npm run bench:render       # 스프라이트 수별 브라우저 프레임 속도 (목표: 5,000 개 60fps. 실제 GPU 가 있는 PC 에서만 판정, 수직 동기를 끄고 16.7ms 넘긴 프레임 수로 본다. 리눅스·CI 는 숫자만)
npm run thumbs             # 게임 썸네일 dist/thumbs/<id>.png + 모든 게임·모든 봇 플레이 해시가 Node = Chromium = Firefox 인지 확인
npm run layout             # games/<id>/ 폴더 구조 검사
npm run docs:size          # 에이전트 문서 크기 예산·AGENTS.md 길이 상한·목차 링크 검사
npm run lint               # any·억제 주석·테스트 건너뛰기 금지
npm run baseline -- --base origin/main            # baseline.json 기존 값 변경 확인 (CI 는 PR 마다)
npm run naming             # 코드 이름 규칙 (타입 PascalCase, 함수·변수 camelCase, 파일 케밥)
npm run deps               # 의존 방향 (sim 은 browser 를 모름, 게임은 엔진 공개 API 만)
npm run map                # 코드 지도: 파일마다 하는 일 한 줄 (--check: 첫 줄 주석 검사, 큰 파일 경고)
npm run format             # games/ 아래 JSON 을 정규 포맷으로 (검사만: npm run format:check)
```
한 번에: `npm run check` (`npm run schema` 로 생성물을 먼저 만든다). 사람이 볼 때는 `npm run dev` (http://localhost:8000, 저장하면 자동 새로고침).
봇 플레이를 사람이 나중에 볼 영상으로 남길 때만 (선택, CI 없음): `npm run build` 뒤 `npm run record -- <game> [--bot 이름] [--seed 1] [--seconds 10] [--gif]` → `dist/records/<game>.webm` (소리 포함, 실시간 재생) 또는 `.gif` (소리 없음, PR 미리보기용). 둘 다 브라우저 재생 후 해시 일치 확인.
브라우저 스모크는 실제 키보드(한 틱보다 짧은 탭·길게 누르기)·가짜 게임패드·마우스 입력, 휴대폰 화면의 터치 조작(`?touch=1`, 이동 조작을 민 채 첫 버튼을 함께 누르는 멀티터치, `dist/<game>-touch.png`)과 시작 화면 통과, 렌더러가 WebGPU 인지, 묶음 글꼴(Noto Sans KR, 빌드가 게임이 쓰는 글자만 추려 HTML 에 넣는다)이 읽혔는지까지 확인한다. Windows 는 설치된 Edge, 리눅스(CI)는 Playwright Chromium 의 소프트웨어 WebGPU 로 돌고, 리눅스는 화면 출력만 픽셀 읽기(`?present=readback`)로 한다 (그리기는 똑같이 WebGPU). 직접 쓰는 Playwright 스크립트로 리눅스(클라우드 컨테이너)에서 스크린샷을 찍을 때도 주소에 `present=readback` 을 붙인다 (예: `dist/<game>.html?present=readback`, 다른 쿼리가 있으면 `&present=readback`). 없으면 화면이 빈 채로 찍힌다. 처음 한 번 `npx playwright install chromium firefox` 가 필요하다 (Firefox 는 `thumbs` 가 WebGPU 를 끄고 시뮬레이션만 돌려 해시를 본다).
**스모크 계약:** 조종하는 엔티티에 `player` 컴포넌트를 붙인다 (스모크는 그 첫 엔티티가 `right` 로 x 가, `followPointer` 로 움직이는 게임은 캔버스 위쪽을 누르면 y 가 20px 넘게 줄어드는지 본다). `player` 엔티티가 없는 씬은 시작 화면으로 보고 시작 버튼을 누르므로, 타이틀 데모 엔티티에는 `player` 를 붙이지 않는다. 스모크 스크린샷과 `thumbs` 썸네일이 빈 화면(한 색이 99.5% 이상, `tools/frame-stats.ts`)이면 실패한다. 실패하면 검사 이름과 이유를 함께 출력한다. PR 마다 GitHub Actions CI 가 같은 검사를 돌리고 스크린샷을 아티팩트로 올린다. 스크린샷은 직접 열어 화면을 눈으로 확인한다. 일회용 Playwright 확인 스크립트는 저장소 안 `tmp/`(커밋 안 됨)에 둔다 (저장소 밖에서는 `require('playwright')` 가 패키지를 못 찾는다).

## 테스트 뒤 정리
테스트용으로 띄운 브라우저·탭·개발 서버·백그라운드 프로세스는 테스트가 끝나면 닫는다 (남으면 CPU·메모리를 쓰고 소리가 난다). 스크립트는 실패해도 `finally` 에서 브라우저를 닫는다.

## 검증 기준 (약화 금지의 자세한 내용)
- 테스트 기준치(한계값 등)는 `baseline.json` 에 두고 테스트는 `baseline(id)`(`contract.ts`)로 읽는다.
- 기존 값을 바꾸거나 지우면 CI 가 PR 의 `baseline-change` 라벨을 요구한다 (새 게임 값 추가는 그냥 통과). **라벨은 사람만 붙인다** (AI 는 붙이지도 떼지도 않는다).
- 검증을 정하는 코드(ci.yml·`engine/test/contract.ts`·`tools/lint.ts`·`tools/deps.ts`·`tools/baseline.ts`·package.json scripts)는 라벨 없이 고칠 수 있다. 대신 독립 리뷰가 그 변경이 검사를 약화하지 않는지 따로 확인하고 결과를 적는다 ([merge.md](merge.md)). 테스트 파일의 단언 변경도 같다.
- 억제 주석(`@ts-…`, `eslint-disable`, `biome-ignore` 등)과 테스트 건너뛰기(`test.skip/only/todo`, `{ skip }`, `t.skip()`)는 `npm run lint` 가 막는다. 실패하면 코드를 고친다.

## 버그 재현
브라우저 콘솔에서 `copy(JSON.stringify(__engine.exportReplay()))` → 파일 저장 → `npm run sim -- <game> --replay file.json`.
같은 해시가 나오면 재현 성공. 이 리플레이를 테스트로 박제한 뒤 고친다.

## 브라우저 디버그 API (`window.__engine`)
`pause() resume() reset(seed) step(n, actions) dump(id?) renderer() inspect(on?) getState() hash() exportReplay() mute() music() volume()(지금 나가는 소리 크기 0~1) keys()(액션 → 키) rebind(action, key)(키 바꾸기) resetKeys() touch()(지금 터치 조작 배치, ?touch=1) audioStream() particles() clearSave()`. `step()` 도 효과음을 내므로 조용히 돌릴 때는 먼저 `mute()`. 상태를 볼 때는 `dump()` (엔티티별 JSON), 헤드리스는 `npm run sim -- <game> --dump`.
브라우저와 헤드리스는 같은 입력이면 같은 해시를 낸다 (검증됨).
인스펙터: F2 또는 `?inspect` 로 켠다. 히트박스(초록 사각·하늘색 원·노랑 선택), 상태 패널(틱·씬·vars·아키타입별 수·선택한 엔티티 JSON), P 일시정지·N 한 틱·Alt+클릭 선택. 사람이 볼 때 쓰고, AI 는 `dump()` 를 읽는다.
