# 검사·테스트 명령 (찾아보기)

> 필요할 때만 연다. 매번 하는 순서는 [game.md](../rules/game.md)·[engine.md](../rules/engine.md).

## 명령
```
npm run check              # 생성물 → 조립 → 타입 → CI 검사 → 테스트 → 빌드 dist/<game>.html
npm test                   # 정의 검증 + 결정론 + 리플레이 + 게임 계약
npm run sim -- <game> --seeds 1-20   # 봇 플레이 통계 (--bot 이름, --json, --profile 시스템별 ms, --dump 상태, --qa 끼임·월드 밖·느린 틱 지도)
npm run smoke -- <game>    # 실제 브라우저에서 실행 + 스크린샷 (dist/<game>-smoke.png, 빌드가 먼저 필요)
npm run smoke:online -- barrage   # 브라우저 두 쪽을 온라인 방으로 이어 같은 판·같은 해시인지 (online 이 있는 게임)
npm run thumbs             # 썸네일 dist/thumbs/<id>.png + 모든 게임·봇 플레이 해시가 Node = Chromium = Firefox 인지
```
사람이 볼 때는 `npm run dev` (http://localhost:8000, 저장하면 자동 새로고침). 녹화: 빌드 뒤 `npm run record -- <game> [--bot 이름] [--seed 1] [--seconds 10] [--gif]` → `dist/records/<game>.webm`·`.gif`.
브라우저 스모크(`tools/browser-smoke.mjs`, 실패 이유를 출력)는 키보드·게임패드·마우스·휴대폰 터치(`?touch=1`, `dist/<game>-touch.png`) 입력, 시작 화면 통과, WebGPU, 묶음 글꼴을 본다. 직접 찍는 Playwright 스크린샷은 `?present=readback` 을 붙인다 (리눅스는 없으면 빈 화면). 처음 한 번 `npx playwright install chromium firefox`.
**스모크 계약:** 조종하는 엔티티에 `player` (스모크는 그 첫 엔티티가 `right` 로 x 가 늘어나는지 보고, `followPointer` 게임은 캔버스 위쪽을 누르면 y 가 20px 넘게 줄어드는지도 본다. 포인터로만 조작하는 게임도 키보드·패드로 움직이는 `player`(예: 커서)를 둔다. `right` 액션이 없는 레일 슈터만 건너뛴다). `player` 가 없는 씬은 시작 화면으로 보고 시작 버튼을 누르므로 타이틀 데모 엔티티에는 `player` 를 붙이지 않는다. 스모크 스크린샷과 썸네일이 빈 화면(한 색이 99.5% 이상, `tools/frame-stats.ts`)이면 실패한다.
PR CI 는 같은 검사를 돌려 스크린샷을 아티팩트로 올리고, 요약에 main 과 달라진 스크린샷 목록을 낸다 (`npm run shots:diff`, 막지 않는다: 의도한 변화인지 본다). 일회용 Playwright 스크립트는 저장소 안 `tmp/`(커밋 안 됨)에 두고 쓴 뒤 바로 지운다 (저장소 밖에서는 `playwright` 를 못 찾고, 남아 있으면 `deps` 가 막는다).
