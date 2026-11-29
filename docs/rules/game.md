# 게임 만들기와 game.json

> 게임을 만들거나 `game.json`·항목 파일을 고칠 때 읽는다. 핵심 원칙은 [AGENTS.md](../../AGENTS.md).

## 게임 폴더 구조 (고정, `npm run layout` 이 CI 에서 검사)
```
games/<id>/
  game.json      필수. "id" 는 폴더 이름과 같아야 한다. "schemaVersion" 은 형식 버전 (npm run new 가 적는다, 옛 버전은 npm run migrate)
  index.ts       필수. 헤드리스/테스트 진입점: { def, systems, bots } export
  main.ts        필수. 브라우저 진입점: boot(def, systems)
  bots.ts        필수. 봇 하나 이상
  <id>.test.ts   필수. gameContract + 게임별 계약
  systems.ts     선택. 게임 전용 시스템만
  thumbnail.png  선택. game.json 에 "thumbnail": { "image": "thumbnail.png" } 로 선언했을 때만
  prefabs/ scenes/ sprites/ components/ animations/ sounds/ music/ particles/ dialogues/
                 선택. <이름>.json 하나에 항목 하나 (예: prefabs/enemy.json = 프리팹 "enemy"). 첫 줄
                 "$schema": "../../../schema/parts/prefabs.schema.json" 로 자동완성
  images/        선택. 가져온 PNG <이름>.png (sprites 에 {"image": "<이름>", "frame": [x,y,w,h]}, game-art.md).
                 옆에 Aseprite 가 내보낸 <이름>.json 을 두면 스프라이트 <이름>_<프레임 번호>·애니메이션 <이름>_<태그> 가 생긴다
  audio/         선택. 소리 <이름>.ogg·mp3·wav (sounds·music 의 {"file": "<이름>"})
  maps/          선택. Tiled 가 내보낸 JSON 맵 <이름>.json (tilemap 에 {"tiled": "<이름>"}, game-tiles.md)
  models/        선택. 가져온 glTF <이름>.glb (game-3d.md)
  game.gen.json  생성물 (커밋 안 함). npm run assemble 이 game.json + 항목 폴더를 합친 것. index.ts·main.ts 가 읽는다
  components.gen.ts 생성물 (커밋 안 함). 컴포넌트 이름 `C.player`·필드 경로 `F.health.hp`·변수 `V.lives`·빌트인 시스템이 내는 이벤트 `E.hit` 상수. 게임 코드는 문자열 대신 이것을 써서 오타·이름 바꾸기를 타입 오류로 잡는다 (게임 시스템이 직접 내는 이벤트는 E 에 없다)
```
같은 이름이 game.json 과 항목 파일 양쪽에 있으면 오류. 새 프리팹·씬·스프라이트는 항목 파일로 만든다 (다른 작업과 충돌하지 않게). `npm test`·`sim`·`build`·`dev` 는 먼저 자동으로 조립한다.
이 밖의 파일·폴더는 거부된다. 폴더 id 는 소문자·숫자·`-` 만.
다른 사람이 올린 **커뮤니티 게임**은 `community/<id>/` 에 같은 구조로 둔다 (올리는 사람용 안내는 [CONTRIBUTING.md](../../CONTRIBUTING.md)). 도구는 두 곳을 함께 읽고(`engine/test/game-dirs.ts`) id 는 겹치지 않는다. 샘플이 아니므로 샘플 규칙(장르마다 하나 등)은 적용하지 않는다. 샘플과 다른 점:
- 필수: game.json `author`(게시자 = 올린 사람의 GitHub 아이디, 목록·게임 페이지 위 띠에 보인다)·`tags`, 에셋 출처 `CREDITS.md` (허용 라이선스·크기 상한은 `tools/community.ts`, `npm run community`). 새 게임 PR 은 자기 폴더만 고치고 author 가 PR 을 연 사람이다 (`--base`·`--login`)
- 코드: 동적 코드·전역 객체·네트워크·페이지 이동 이름 금지, 테스트는 `node:test`·`node:assert` 만 (`tools/deps.ts`). 글자 검사라 보조일 뿐이다
- 배포: 틀 `dist/<id>.html`(댓글) 안 sandbox iframe 으로 본체 `dist/play/<id>.html` 을 연다 (`tools/game-page.ts`). 사이트 저장소·바깥 페이지·팝업에 닿지 못한다. 저장(최고 점수·슬롯·키 설정)은 틀이 그 게임 id 칸에만 대신 둔다 (`engine/browser/store.ts`). 플레이 기록은 모으지 않는다. 본체를 바로 열면 틀로 보낸다. 모든 게임 페이지에 CSP (`tools/csp.ts`)
- 머지·배포: 조건이 맞으면 자동 머지 (`tools/community-merge.ts`, [merge.md](merge.md)). 배포할 페이지는 게임 코드를 실행하지 않는 `site` 작업이 만든다 (`ci.yml`: 설치 스크립트 끔, `assemble --site`, 빌드는 묶기만). 그래서 `tools/build.ts` 는 게임 코드를 import 하지 않는다

**로컬 전용 게임:** 라이선스상 공개 저장소·Pages 에 올릴 수 없는 에셋을 쓰는 게임은 `games-local/<id>/` 에 같은 구조로 둔다. `.gitignore` 라 커밋되지 않고(커밋되면 CI 실패), 도구·검사는 `games/`·`community/` 와 함께 읽는다 (`engine/test/game-dirs.ts`). id 는 다른 곳과 겹치지 않게. CI·Pages 에는 없다.

## 새 게임 만들기
샘플 게임은 **장르마다 하나**다. 새 엔진 기능은 새 게임을 만들지 않고 맞는 장르의 샘플에 넣어 보여 준다. 새 게임은 샘플에 없는 장르일 때만 만든다.
1. `npm run new -- <id> --title "제목"` 으로 만든다. 늘 **빈 템플릿**(타이틀 씬 + 움직이는 자리표시 플레이어, 분홍·검정 체커 그림과 삑 소리)이라 그림·배경·음악·효과음을 게임마다 새로 만든다 (샘플끼리 같아 보이지 않게). 만든 직후 `npm run check`·`smoke` 를 통과한다. 다른 게임을 복사해서 시작하지 않는다: 필요한 기능은 `schema/systems.md` 에서 골라 game.json `systems` 에 넣는다. 다른 게임은 참고로 읽기만 한다.
2. `game.json` 수정 → `npm run sim -- <id>` 가 정의 오류를 먼저 알려준다.
3. `bots.ts` 에 게임을 플레이하는 봇 작성: `Policy = (state, def) => 액션 이름[]` (`engine/sim/headless.ts`). 엔티티는 `entities(state)`·`entitiesWith`·`has` 로, 타일은 `def` 로 읽는다.
4. `<id>.test.ts` 에 `gameContract(game, { bot })` (정의 검증·결정론·리플레이·썸네일·UI 감사 공통 계약. UI 감사는 씬마다 첫 화면과 봇 플레이 중 버튼이 화면 안·안 겹침·방향 키로 모두 닿는지 본다) 한 줄과 그 게임만의 동작 계약을 작성.
   **요청을 규칙 목록으로 먼저 고정한다:** 게임을 만들거나 기능을 더하기 전에 사용자 요청을 "~하면 ~한다" 문장 목록(이기는 법·지는 법·조작·요청에 나온 특징)으로 적어 PR 본문에 두고, 문장마다 `test` 하나(이름 = 그 문장)로 확인한다. 실행·빌드가 된다고 요청대로 만든 것은 아니다. 목록은 구현을 보고 고치지 않는다 (요청이 바뀌었을 때만). 정해진 입력을 주고 결과를 보는 테스트는 `scenario` (`engine/test/scenario.ts`): `scenario(game).tap("start").hold("right", 30).within(60, (s, ev) => ev.some((e) => e.type === "coin"), "오른쪽으로 가면 코인을 먹는다")`, 갈래는 `fork()`. 봇으로 끝까지 도는 테스트는 `runHeadless`.
5. 기본 데이터 `title`·`description` 은 필수다 (게임 목록 카드와 링크 미리보기). `description` 은 무슨 게임인지 짧은 한 문장 (조작법·수치·출처는 쓰지 않는다. 가져온 에셋의 출처는 루트 `CREDITS.md`). 샘플 게임은 `tags` 도 단다: 게임 목록 카드에 보이는 **플레이어용** 태그 3~6개(스팀 태그처럼 장르·세부 장르·시점·그림체·분위기·길이·인원, 가장 중요한 것부터)를 `engine/sim/game-tags.ts` 의 공용 어휘에서만 고른다. 엔진 기능 이름은 태그가 아니다 (엔진 기능은 정의에서 뽑혀 llms.txt 에 실린다). 썸네일(og:image)은 `thumbnail` 을 안 쓰면 **게임 첫 화면**이고, 배포 때마다 현재 게임에서 다시 찍는다. 사용자가 원할 때만 `{ "bot", "seed", "seconds" }`(봇 플레이 화면, 기본 idle 이 아닌 마지막 봇·시드 1·3초) 나 `{ "image": "thumbnail.png" }` 로 바꾼다. `npm run thumbs` 후 `dist/thumbs/<id>.png` 를 직접 열어 확인한다.

## 레시피
- **게임에 컴포넌트:** game.json `components` 에 `{ 필드: 기본값 }` → 프리팹 `components` 에 붙임 → 시스템 `tag`·`"이름.필드"` 로 사용 → `npm run sim -- <id>` (검증기가 오타를 잡는다).
- **기능 모듈 켜기·끄기:** 빌트인처럼 game.json `systems` 에 `{ "use": "patrol", ... }` 를 적으면 켜지고 지우면 꺼진다. 코드는 고치지 않는다 (조립이 쓰는 모듈만 `systems.gen.ts` 에 넣는다).
- **게임 전용 시스템:** `games/<id>/systems.ts` 에 `system(shape, 설명, run)` → `export const systems: SystemRegistry = { 이름 }` (게임 시스템만) → game.json `systems` 의 맞는 순서에 `{ "use", "with" }` → 게임 계약 테스트. 시스템 작성 규칙은 [code.md](code.md).

game.json 의 기본 기능(컴포넌트·프리팹·입력)은 [game-2d.md](game-2d.md), 타일맵·2D 물리는 [game-tiles.md](game-tiles.md), 그림·연출은 [game-art.md](game-art.md), 씬·씬 겹치기는 [game-flow.md](game-flow.md).
