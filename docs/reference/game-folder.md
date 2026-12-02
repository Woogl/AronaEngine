# 게임 폴더 구조 (전체)

> **찾아보기 문서 (필수 아님)**: 폴더·파일 종류(그림·소리·맵·모델 가져오기, 생성물)나 `games/community/`·`games/local/` 게임이 궁금할 때만 연다. `npm run layout` 이 틀린 구조를 알려 준다. 시작은 [game.md](../rules/game.md).

## 파일
```
games/<분류>/<id>/
  game.json      필수. "id" 는 폴더 이름과 같아야 한다. "schemaVersion" 은 형식 버전 (npm run new 가 적는다, 옛 버전은 npm run migrate)
  index.ts       필수. 헤드리스/테스트 진입점: { def, systems, bots } export
  main.ts        필수. 브라우저 진입점: boot(def, systems)
  bots.ts        필수. 봇 하나 이상
  <id>.test.ts   필수. gameContract + 게임별 계약
  systems.ts     선택. 게임 전용 시스템만
  thumbnail.png  선택. game.json 에 "thumbnail": { "image": "thumbnail.png" } 로 선언했을 때만
  prefabs/ scenes/ sprites/ components/ animations/ sounds/ music/ particles/ dialogues/
                 선택. <이름>.json 하나에 항목 하나 (예: prefabs/enemy.json = 프리팹 "enemy"). 첫 줄
                 "$schema": "../../../../schema/parts/prefabs.schema.json" 로 자동완성. dialogues/ 처럼 켠 기능 모듈의 데이터 폴더도 같다
  images/        선택. 가져온 PNG <이름>.png (sprites 에 {"image": "<이름>", "frame": [x,y,w,h]}, game-art.md).
                 옆에 Aseprite 가 내보낸 <이름>.json 을 두면 스프라이트 <이름>_<프레임 번호>·애니메이션 <이름>_<태그> 가 생긴다
  audio/         선택. 소리 <이름>.ogg·mp3·wav (sounds·music 의 {"file": "<이름>"})
  maps/          선택. Tiled 가 내보낸 JSON 맵 <이름>.json (tilemap 에 {"tiled": "<이름>"}, game-tiles.md)
  models/        선택. 가져온 glTF <이름>.glb (game-3d.md)
  game.gen.json  생성물 (커밋 안 함). npm run assemble 이 game.json + 항목 폴더를 합친 것. index.ts·main.ts 가 읽는다
  components.gen.ts 생성물 (커밋 안 함). 이름 상수 `C.player`·`F.health.hp`·`V.lives`·`E.hit` (../rules/code.md)
```
같은 이름이 game.json 과 항목 파일 양쪽에 있으면 오류. 새 프리팹·씬·스프라이트는 항목 파일로 만든다 (다른 작업과 충돌하지 않게). `npm test`·`sim`·`build`·`dev` 는 먼저 자동으로 조립한다. 이 밖의 파일·폴더는 거부된다. 폴더 id 는 소문자·숫자·`-` 만.

## 분류 폴더
`<분류>` 는 아래 셋이다. 분류는 폴더뿐이라 (game.json 에 분류 필드가 없다) 다른 분류로 옮길 때는 폴더만 옮긴다. id 는 분류 사이에서도 겹치지 않고 플레이 주소·리플레이 링크는 id 로만 만든다 (`engine/test/game-dirs.ts`). 커뮤니티로 옮기면 아래 필수 항목(`author`·`CREDITS.md`)을 채우고, 샘플로 옮기면 `author` 를 지운다.
- `sample/<id>/`: **샘플 게임** (엔진의 얼굴)
- `community/<id>/`: 다른 사람이 올린 **커뮤니티 게임** (올리는 사람용 안내는 [CONTRIBUTING.md](../../CONTRIBUTING.md)). 샘플 규칙(장르마다 하나 등)은 적용하지 않는다. 샘플과 다른 점:
  - 필수: game.json `author`(게시자 = 올린 사람의 GitHub 아이디, 목록·게임 페이지 위 띠에 보인다)·`tags`, 에셋 출처 `CREDITS.md` (허용 라이선스·크기 상한은 `tools/community.ts`, `npm run community`). 새 게임 PR 은 자기 폴더만 고치고 author 가 PR 을 연 사람이다 (`--base`·`--login`)
  - 코드: 동적 코드·전역 객체·네트워크·페이지 이동 이름 금지, 테스트는 `node:test`·`node:assert` 만 (`tools/deps.ts`). 글자 검사라 보조일 뿐이다
  - 배포: 틀 `dist/<id>.html` 안 sandbox iframe 으로 본체 `dist/play/<id>.html` 을 연다 (`tools/game-page.ts`). 사이트 저장소·바깥 페이지·팝업에 닿지 못한다. 저장(최고 점수·슬롯·키 설정)은 틀이 그 게임 id 칸에만 대신 둔다 (`engine/browser/store.ts`). 플레이 기록은 모으지 않는다. 본체를 바로 열면 틀로 보낸다. 모든 게임 페이지에 CSP (`tools/csp.ts`)
  - 머지·배포: 조건이 맞으면 자동 머지 (`tools/community-merge.ts`, [merge.md](../rules/merge.md)). 배포 페이지는 게임 코드를 실행하지 않는 `site` 작업이 만든다 (`ci.yml`). 그래서 `tools/build.ts` 는 게임 코드를 import 하지 않는다
- `local/<id>/`: 라이선스상 공개 저장소·Pages 에 올릴 수 없는 에셋을 쓰는 **로컬 전용 게임**. `.gitignore` 라 커밋되지 않고 (커밋되면 CI 실패) CI·Pages 에는 없다.
