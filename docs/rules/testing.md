# 검사·테스트·디버그

> 검사 명령, 검증 기준, 브라우저 스모크, 버그 재현이 필요할 때 읽는다. 핵심 원칙은 [AGENTS.md](../../AGENTS.md).

## 작업 루프 (매 변경마다)
```
npm run typecheck          # 타입
npm test                   # 정의 검증 + 결정론 + 리플레이 + 게임 계약
npm run sim -- <game> --seeds 1-20   # 봇 플레이 통계 (--bot <이름>, 없으면 썸네일 봇. --json: 결과·오류를 JSON 문서 하나로, 오류는 error.code. JSON 만 받으려면 npm run -s sim. --profile: 시스템별 틱당 ms 표, 느린 곳 찾기)
npm run build              # dist/<game>.html 단일 파일
npm run smoke -- <game>                           # 실제 브라우저에서 실행 + 스크린샷 (dist/<game>-smoke.png)
npm run smoke:online -- barrage                   # 브라우저 두 쪽을 온라인 방으로 이어 같은 판·같은 해시인지 (game.json online 이 있는 게임)
npm run bench              # 엔티티 수별 헤드리스 한 틱 시간 (목표: 10,000 개 16ms 안). --state 는 State 열 형식별 복사·해시·워커 전달 시간
npm run bench:render       # 스프라이트 수별 프레임 속도 (목표: 5,000 개 60fps, 실제 GPU PC 에서만 판정). --3d 는 입체 5만
npm run thumbs             # 게임 썸네일 dist/thumbs/<id>.png + 모든 게임·모든 봇 플레이 해시가 Node = Chromium = Firefox 인지 확인
npm run baseline -- --base origin/main            # baseline.json 기존 값 변경 확인
npm run map                # 코드 지도: 파일마다 하는 일 한 줄
# lint·deps·naming·layout·format:check·docs:size 는 AGENTS.md "CI 가 막는 규칙"
```
한 번에: `npm run check` (`npm run schema` 로 생성물을 먼저 만든다). 사람이 볼 때는 `npm run dev` (http://localhost:8000, 저장하면 자동 새로고침).
봇 플레이를 사람이 나중에 볼 영상으로 남길 때만 (선택, CI 없음): `npm run build` 뒤 `npm run record -- <game> [--bot 이름] [--seed 1] [--seconds 10] [--gif]` → `dist/records/<game>.webm` (소리 포함) 또는 `.gif` (PR 미리보기용).
브라우저 스모크(`tools/browser-smoke.mjs`, 검사마다 실패 이유를 출력)는 키보드·게임패드·마우스·휴대폰 터치(`?touch=1`, `dist/<game>-touch.png`) 입력, 시작 화면 통과, WebGPU, 묶음 글꼴(Noto Sans KR)을 본다. Windows 는 설치된 Edge, 리눅스(CI)는 Playwright Chromium 의 소프트웨어 WebGPU 에 화면 출력만 픽셀 읽기(`?present=readback`, 직접 찍는 Playwright 스크린샷에도 붙인다. 없으면 빈 화면). 처음 한 번 `npx playwright install chromium firefox` 가 필요하다 (Firefox 는 `thumbs` 가 WebGPU 를 끄고 시뮬레이션만 돌려 해시를 본다).
**스모크 계약:** 조종하는 엔티티에 `player` 컴포넌트를 붙인다 (스모크는 그 첫 엔티티가 `right` 로 x 가 늘어나는지 늘 보고, `followPointer` 로 움직이는 게임은 캔버스 위쪽을 누르면 y 가 20px 넘게 줄어드는지도 본다. 포인터로만 조작하는 게임도 키보드·패드로 움직이는 `player`(예: 커서)를 둔다). `player` 엔티티가 없는 씬은 시작 화면으로 보고 시작 버튼을 누르므로, 타이틀 데모 엔티티에는 `player` 를 붙이지 않는다. 스모크 스크린샷과 `thumbs` 썸네일이 빈 화면(한 색이 99.5% 이상, `tools/frame-stats.ts`)이면 실패한다. PR 마다 GitHub Actions CI 가 같은 검사를 돌리고 스크린샷을 아티팩트로 올린다. PR 의 CI 요약에는 main 과 달라진 스크린샷 목록이 나온다 (`npm run shots:diff`, 보고만 하고 막지 않는다: 의도한 변화인지 본다). 스크린샷은 직접 열어 화면을 눈으로 확인한다. 일회용 Playwright 확인 스크립트는 저장소 안 `tmp/`(커밋 안 됨)에 두고 쓴 뒤 바로 지운다 (저장소 밖에서는 `playwright` 를 못 찾고, 남아 있으면 `deps` 가 막는다).

## 테스트 뒤 정리
테스트용으로 띄운 브라우저·탭·개발 서버·백그라운드 프로세스는 테스트가 끝나면 닫는다 (남으면 CPU·메모리를 쓰고 소리가 난다). 스크립트는 실패해도 `finally` 에서 브라우저를 닫는다.

## 검증 기준 (약화 금지의 자세한 내용)
- 테스트 기준치(한계값 등)는 `baseline.json` 에 두고 테스트는 `baseline(id)`(`contract.ts`)로 읽는다.
- 기존 값을 바꾸거나 지우면 CI 가 PR 의 `baseline-change` 라벨을 요구한다 (새 게임 값 추가는 그냥 통과, 라벨은 사람만).
- 검증을 정하는 코드(ci.yml·`engine/test/contract.ts`·`tools/lint.ts`·`tools/deps.ts`·`tools/baseline.ts`·package.json scripts)는 라벨 없이 고칠 수 있다. 대신 독립 리뷰가 그 변경이 검사를 약화하지 않는지 따로 확인하고 결과를 적는다 ([merge.md](merge.md)). 테스트 파일의 단언 변경도 같다.

## 버그 재현·사람 플레이 기록
브라우저는 판마다(다시 시작하거나 페이지를 떠날 때) 입력을 빌드 번호와 함께 그 브라우저에 기록한다. 콘솔 `copy(JSON.stringify(__engine.exportReplay()))` 로 받은 기록을 파일로 저장해 `npm run sim -- <game> --replay file.json` 에 주면 판마다 끝 상태와 `reproduced`(기록한 해시와 같음)가 나온다. `sameBuild` 가 false 면 기록의 `build` 커밋에서 돌린다. 재현되면 테스트로 박제한 뒤 고친다 (`unpackRuns`·`replayRound`, `engine/sim/playlog.ts`).

## 브라우저 디버그 API (`window.__engine`)
목록과 설명은 `schema/api.md` 의 `__engine` 절 (생성물). 자주 쓰는 것: `pause()` `reset(seed)` `step(n, actions)` `dump(id?)` `shown()`(스크린샷 전에 기다린다) `seek(틱)`(이번 판을 되감는다) `setVar(이름, 값)`·`setField(id, 경로, 값)`(값을 고친다: 고친 State 가 새 리플레이의 시작으로 남는다) `exportReplay()`. `step()` 도 효과음을 내므로 조용히 돌릴 때는 먼저 `mute()`. 헤드리스로 상태를 볼 때는 `npm run sim -- <game> --dump`.
인스펙터: F2 또는 `?inspect` 로 켠다. 히트박스(초록 사각·하늘색 원·노랑 선택), 상태 패널(틱·씬·vars·아키타입별 수·선택한 엔티티 JSON), P 일시정지·N 한 틱·Alt+클릭 선택, 타임라인 막대로 되감기, 이름·값 칸으로 값 고치기. AI 는 `dump()`·`seek()`·`setVar()`·`setField()` 를 쓴다.
