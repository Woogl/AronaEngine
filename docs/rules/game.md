# 게임 만들기

> 게임을 만들거나 고칠 때 꼭 읽는 문서는 이것과 [code.md](code.md) 뿐이다. 나머지는 막힐 때 아래 찾아보기에서 찾는다.

## 목표: 사람이 한 판 더 하고 싶은 게임
엔진 기능을 보여 주거나 기능 목록을 채우는 것은 목표가 아니다. 엔진에 맞는 기능이 없으면 `systems.ts` 에 직접 쓴다.
- **시작 전에 세 줄:** 플레이어가 하는 일(핵심 동작), 그것을 막는 것, 한 판 더 하고 싶은 까닭.
- **핵심 동작 하나부터 손맛:** 누르면 바로 반응하고 조작감(가속·감속·점프 높이 조절)이 있다. 맞히면 히트스톱·흔들림·파티클·소리가 나고 맞은 적은 밀려난다. 손에 붙기 전에는 다음 기능으로 넘어가지 않는다.
- **30초 안에 할 일이 보인다:** 긴 설명 대신 첫 판이 목표와 조작을 가르친다.
- **판마다 다르고 점점 어렵다:** 적·패턴·배치를 섞고 새 요소는 하나씩 들인다. 플레이어가 할 수 있는 행동도 판이 진행되며 늘어난다.
- **공정하게 진다:** 위험은 미리 보이고(예고 동작), 죽으면 까닭을 알고 바로 다시 한다.
- **보상이 플레이를 바꾼다:** 숫자만 오르는 것보다 새 능력·새 구역.
- **사람이 깰 수 있다:** 봇이 우연히 지나간 길이 아니라 사람이 해 볼 만한 거리·타이밍이다. 갈 수 있어 보이는 곳은 실제로 갈 수 있다.
- **직접 본다:** 스크린샷·녹화(`npm run record`)를 플레이어 눈으로 보고 밋밋하면 기능을 더하기보다 핵심 동작을 다듬는다.

## 순서
1. `npm run new -- <id> --title "제목"`: 빈 템플릿이 바로 `check`·`smoke` 를 통과한다. 그림·소리는 이 게임에 맞게 새로 만든다 (다른 게임은 참고로 읽기만).
2. 데이터는 `game.json`·항목 파일(`prefabs/<이름>.json` 등), 규칙은 `systems.ts`. 빌트인·기능 모듈은 `schema/systems.md` 에서 찾아 `systems` 에 `{ "use": 이름, "with": {…} }`.
3. `npm run sim -- <id>`: 정의 오류를 메시지대로 고친다.
4. `bots.ts` 에 봇, `<id>.test.ts` 에 `gameContract(game, { bot })` + 요청을 만들기 전에 "~하면 ~한다" 문장으로 적어 문장마다 `scenario` 테스트 하나 (목록은 PR 본문에, 구현에 맞춰 고치지 않는다).
5. `npm run check` → `npm run smoke -- <id>` → `npm run thumbs`. `dist/` 스크린샷은 직접 열어 본다. 사람처럼 해 보려면 `npm run dev`.

## 검사가 못 보는 것
- 조종하는 엔티티에 `player` 컴포넌트를 붙이고 타이틀 화면 엔티티에는 붙이지 않는다 (스모크가 `player` 로 조작을 확인한다).
- 조작 안내 글은 장치별 글(`{@키}`)로 쓴다 (터치·패드에서도 맞게).
- `description` 은 무슨 게임인지 짧은 한 문장 (조작법·수치 없이). 가져온 에셋 출처는 [docs/credits.md](../credits.md).

## 찾아보기 (필수 아님, 필요한 것만)
| 궁금한 것 | 어디 |
|---|---|
| 시스템·모듈·빌트인 컴포넌트와 파라미터 | `schema/systems.md` (2D 전용 `systems-2d.md`, 3D `systems-3d.md`, 생성물: 없으면 `npm run schema`) |
| game.json 필드 | `schema/game.schema.md` (3D `game-3d.schema.md`) |
| `ctx`·엔진 함수 | `schema/api.md` (이름으로 찾기) |
| 컴포넌트·프리팹·입력·카메라·소리·저장 | [game-2d.md](../reference/game-2d.md) |
| 타일맵·2D 물리·길찾기 | [game-tiles.md](../reference/game-tiles.md) |
| 3D 씬 | [game-3d.md](../reference/game-3d.md) |
| 그림·애니메이션·파티클·후처리·빛 | [game-art.md](../reference/game-art.md) |
| 씬·일시정지·UI·터치·대사·다국어 | [game-flow.md](../reference/game-flow.md) |
| 폴더 구조 전체·에셋 가져오기·커뮤니티 게임 | [game-folder.md](../reference/game-folder.md) |
| 검사·sim·스모크 명령 전체, 스모크가 보는 것 | [testing.md](../reference/testing.md) |
| 버그 재현·디버그 API·배포·릴리스·커뮤니티 PR 머지 | [debug-ops.md](../reference/debug-ops.md) |
| 실제로 쓴 예 | 다른 `games/<분류>/<id>/` (llms.txt 에 게임마다 쓰는 엔진 기능 목록) |
