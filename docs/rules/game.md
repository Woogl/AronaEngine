# 새 게임 만들기

> 게임을 만들거나 고칠 때 읽는 문서는 이것과 [code.md](code.md) 뿐이다. 기능마다 쓰는 법은 외우지 않고, 막힐 때 아래 "찾아보기" 에서 찾는다.

## 재미가 먼저
- **첫 목표는 재미있는 한 판이다.** 핵심 동작(뛰기·쏘기·맞추기 등) 하나를 먼저 손맛 있게 만들고, 그 위에 쌓는다. 기능 목록을 채우거나 엔진 기능을 많이 보여 주는 것은 목표가 아니다.
- 플레이어가 무엇을 하고, 무엇이 막고, 왜 한 판 더 하고 싶은지 한 줄씩 적고 시작한다. 만들면서 스크린샷과 봇 플레이로 그 한 줄이 화면에 보이는지 확인한다.
- 엔진에 맞는 기능이 없으면 게임 `systems.ts` 에 직접 쓴다 (원칙 4). 엔진 기능에 게임을 맞추지 않는다.

## 순서
1. `npm run new -- <id> --title "제목"`: 빈 템플릿(타이틀 씬 + 움직이는 자리표시 플레이어)이 생기고 바로 `check`·`smoke` 를 통과한다. 그림·소리는 게임마다 새로 만든다. 다른 게임을 복사해서 시작하지 않는다 (참고로 읽기는 자유).
2. `game.json`·항목 파일(`prefabs/<이름>.json` 등, 하나에 항목 하나)에 데이터, `systems.ts` 에 게임 규칙. 쓸 수 있는 빌트인·기능 모듈은 `schema/systems.md` 에서 찾아 game.json `systems` 에 `{ "use": 이름, "with": {…} }` 로 켠다.
3. `npm run sim -- <id>` 가 정의 오류를 이름과 함께 알려 준다. 오류 메시지를 따라 고친다.
4. `bots.ts` 에 게임을 플레이하는 봇, `<id>.test.ts` 에 `gameContract(game, { bot })` 한 줄 + 요청의 핵심 동작(이기는 법·지는 법·조작)을 `scenario` 테스트로 (`engine/test/scenario.ts`). 만들기 전에 요청을 "~하면 ~한다" 문장 목록으로 적어 PR 본문에 두고, 문장마다 테스트 하나(이름 = 그 문장). 목록은 구현을 보고 고치지 않는다 (요청이 바뀌었을 때만). 돌아간다고 요청대로 만든 것은 아니다.
5. `npm run check` → `smoke` → `thumbs`, 스크린샷은 직접 열어 본다 ([testing.md](testing.md)).

## 꼭 지킬 것 (검사가 막는 것은 오류 메시지가 알려 준다)
- 샘플 게임은 **장르마다 하나**다. 새 게임은 샘플에 없는 장르일 때만, 새 엔진 기능은 맞는 장르의 샘플에 넣어 보여 준다.
- `title` 과 짧은 한 문장 `description` (조작법·수치·출처 없이, 가져온 에셋 출처는 [docs/credits.md](../credits.md)). 샘플은 플레이어용 `tags` 3~6개 (엔진 기능 이름은 태그가 아니다). 썸네일은 따로 원하지 않으면 첫 화면이다.
- 조종하는 엔티티에 `player` 컴포넌트를 붙인다 (스모크가 `right` 로 움직이는지 본다). 타이틀 화면 엔티티에는 붙이지 않는다.
- 조작 안내 글은 장치별 글(`{@키}`)로 쓴다 (터치·패드에서도 맞게).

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
| 실제로 쓴 예 | 다른 `games/<분류>/<id>/` (llms.txt 에 게임마다 쓰는 엔진 기능 목록) |
