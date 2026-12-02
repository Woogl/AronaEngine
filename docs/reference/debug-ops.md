# 버그 재현·디버그·릴리스·배포 (찾아보기)

> 필요할 때만 연다. 머지 규칙은 [merge.md](../rules/merge.md).

## 버그 재현
브라우저는 판마다 입력을 빌드 번호와 함께 그 브라우저에 기록한다. 콘솔 `copy(JSON.stringify(__engine.exportReplay()))` 로 받은 기록을 파일로 저장해 `npm run sim -- <game> --replay file.json` 에 주면 판마다 끝 상태와 `reproduced`(기록한 해시와 같음)가 나온다. `sameBuild` 가 false 면 기록의 `build` 커밋에서 돌린다. 재현되면 테스트로 박제한 뒤 고친다 (`unpackRuns`·`replayRound`, `engine/sim/playlog.ts`).

## 브라우저 디버그 API (`window.__engine`)
목록은 `schema/api.md` 의 `__engine` 절. 자주 쓰는 것: `pause()` `reset(seed)` `step(n, actions)` `dump(id?)` `shown()`(스크린샷 전에 기다린다) `seek(틱)`(되감기) `setVar(이름, 값)`·`setField(id, 경로, 값)`(고친 State 가 새 리플레이의 시작이 된다) `exportReplay()`. `step()` 도 효과음을 내므로 조용히 돌릴 때는 먼저 `mute()`.
인스펙터(사람용): F2 또는 `?inspect`. 히트박스·상태 패널·한 틱 진행·되감기·값 고치기. AI 는 위 API 를 쓴다.

## 커뮤니티 게임 PR 자동 머지
커뮤니티 게임 PR (다른 사람이 `community/<id>/` 를 더하거나 고치는 PR, [CONTRIBUTING.md](../../CONTRIBUTING.md)): 독립 리뷰 없이 `community-merge.yml` 이 자동 머지한다. 조건(`tools/community-merge.ts`): 그 PR 최신 커밋의 CI 성공, 바뀐 파일이 모두 `community/<id>/` 하나 안, 새 게임은 author = PR 을 연 사람, 있던 게임은 main 의 author = PR 을 연 사람이고 author 를 안 바꿈. 어긋나면 머지하지 않고 실행 기록에 까닭을 남긴다 (관리자가 본다). 남의 테스트·봇은 Node 에서 제한 없이 돌므로 클라우드 컨테이너나 CI 에서만 돌린다. 엔진 변경이 커뮤니티 게임을 함께 고치는 것(migrate 등)은 보통 PR 이다. 엔진을 바꿀 때 커뮤니티 게임도 `npm run check` 를 통과해야 하고, 깨지면 그 PR 이 함께 고친다.

## 릴리스 (버전 올리기)
버전은 따로 낸 **release PR** 이 올린다: 최신 main 에서 `npm run release` (가장 큰 단계만큼 버전을 올리고 CHANGELOG.md 에 넣은 뒤 조각을 지운다) → 이 변경만 담은 PR (리뷰는 diff 가 release 결과뿐인지만 본다). 조각이 쌓이면 예약 작업이나 아무 스레드가 낸다.

## 배포
main 에 머지되면 CI(`.github/workflows/ci.yml`)가 검사(`check`)를 통과한 커밋을 `site` 가 다시 빌드하고 `deploy` 가 GitHub Pages 에 배포한다 (`/` = 게임 목록, `/<game>.html`). `site` 는 게임 코드를 실행하지 않는다 (까닭은 ci.yml 첫머리).
- **댓글** (giscus, GitHub Discussions, 게임 목록 맨 아래에만): 설정과 저장소 이름·분류를 바꿀 때 할 일은 `tools/comments.ts` 첫머리.
- **사람 플레이 기록 수집** (`tools/records-worker.ts`, Cloudflare Workers + D1): 저장소 변수 `ARONA_RECORDS_URL` 이 있을 때만 게임 페이지가 동의한 사람의 판을 보낸다 (없으면 묻지도 보내지도 않는다). 서버 배포 명령은 `tools/records-worker.ts` 첫머리 (사람의 `CLOUDFLARE_API_TOKEN` 필요). 기록 읽기·재현은 `tools/records.ts` 첫머리.
