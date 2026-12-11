# 변경 로그

버전은 [semver](https://semver.org/lang/ko/) 를 따른다. 공개 API 는 `api.lock.json` 의 이름 목록이다 (`npm run api`):
ctx 멤버 · 게임이 import 하는 엔진 함수 · `__engine` · 시스템과 파라미터 · 빌트인 컴포넌트 · game.json 필드 · npm 명령.

- **major**: 공개 이름이 사라지거나 뜻이 바뀐다. game.json 형식이 바뀌면 `schemaVersion` 을 올리고 옛 게임은 `npm run migrate` 가 옮긴다.
- **minor**: 공개 이름이 생긴다 (옛 게임은 그대로 돈다).
- **patch**: 공개 이름은 그대로인 고침.

PR 은 이 파일과 버전을 고치지 않고 `changes/<이름>.md` 조각을 더한다. release PR 의 `npm run release` 가 쌓인 조각을 모아 여기 항목을 넣는다 ([merge.md](docs/rules/merge.md)).

## 4.0.0
- 게임 코드 검사를 줄였다: 이름 규칙·클래스 상속 금지는 엔진·도구 코드에만, 게임 코드의 `any` 는 경고만. 게임 전용 시스템도 `data` 를 가질 수 있다 (game.json 안에 적는다).
- 프리팹 `extends` 깊이 한도를 없앴다 (`MAX_EXTENDS_DEPTH` 삭제).
- 경고 통로: 안 쓰이는 컴포넌트·UI 감사·썸네일이 결과 화면을 찍음·화면 글의 키 이름·스모크의 첫 화면 반응(keyTap·padA·mouseSteer)은 실패 대신 `dist/warnings/` 경고가 되고 `npm run verify` 가 끝에 보여 준다. 키 이름은 `defWarnings` 로 따로 받는다.
- `npm run verify` 가 games/ 의 JSON 서식을 먼저 맞춘다.

## 3.2.0
- 기능 모듈 폴더를 `modules/<이름>/` 에서 `engine/modules/<이름>/` 으로 옮겼다. 엔진 핵심(sim·browser·test)은 여전히 모듈을 import 하지 못하고, 게임은 game.json 의 `use` 로만 켠다.
- 게임 폴더에 길어진 게임 코드를 나눈 `<이름>.ts` 파일(소문자·숫자·_)을 둘 수 있다. 게임 전용 시스템 목록은 여전히 `systems.ts` 의 `systems` 하나로 모은다.
- 브라우저 스모크가 장르를 가정하지 않는다: `player` 엔티티가 `right` 로 오른쪽에 가는지 대신, 첫 화면의 액션 키 탭·패드 A/Start 가 게임을 바꾸는지(입력 없이 같은 틱을 돌린 State 와 비교) 본다. `right` 키·패드·터치·키 재설정은 입력에 `right` 가 들어가는지 본다.
- 새 게임을 만들 때 읽는 문서를 줄였다: 겹치는 규칙·과정 안내를 빼고, 엔진 작업 원칙(세 층·한 가지 방법)은 docs/rules/engine.md 로 옮겼다.
- `npm run verify [-- <id>]`: 검사 전체(`check`) + 바뀐 게임 브라우저 스모크 + 열어 볼 스크린샷 목록을 한 번에.
- 개발 서버(`npm run dev`)는 열린 페이지가 없으면 늘 스스로 꺼진다 (`ARONA_EXIT_WHEN_CLOSED` 없앰). 켠 뒤 10분 동안 페이지가 안 열려도 꺼진다.
- 브라우저 스모크: `right` 액션이 있는데 시작 화면을 지난 뒤 `player` 엔티티가 없으면 실패한다.

## 3.1.0
- 게임 폴더를 분류 폴더로 나눴다: 샘플 `games/sample/<id>/`, 커뮤니티 게임 `games/community/<id>/` (예전 `community/<id>/`), 로컬 전용 `games/local/<id>/` (예전 `games-local/<id>/`). 분류는 폴더뿐이라 game.json 은 그대로이고, 게임 id·플레이 주소·리플레이 링크도 그대로다.
- 빌트인 컴포넌트 `layer` (상·하체 나눠 섞기): `layer.sprite` 에 같은 모델의 클립 애니메이션 이름을 두면 뼈 `layer.bone` 과 그 아래만 그 애니메이션으로 덮는다. 켤 때와 `""` 로 끌 때 `layer.fade` 초 동안 섞는다 (`shown`·`start`·`stop` 은 엔진이 쓴다).
- 모델 그림 `feet` (발 IK): 발 뼈 이름들. 지형 비탈에 선 엔티티는 그리는 자세에서 발을 땅에 맞추고 엉덩이를 내린다 (두 뼈 IK, 그리기만).
- 생성물 `models.<이름>.bones` (뼈 이름 목록): 검증기가 `feet`·프리팹 `layer.bone` 을 확인한다. 조립(`npm run assemble`)이 채운다.
- Cinder Oath: 회복약 (R·Y·터치 버튼, 셋, 화톳불에서 다시 찬다). 걸으며 상체만 마신다. 기사와 해골의 발이 비탈을 딛는다.
- 새 샘플 게임 Windmill Putt (3D 미니 골프, 18홀): 공을 당겼다 놓아 풍차·성문·터널·언덕·미는 기둥을 지나 컵에 넣는다. 코스 조각 모델의 면을 그대로 공이 구르는 바닥과 벽으로 쓴다 (Kenney Minigolf Kit).

## 3.0.0
- Bayline 의뢰 다섯 개를 더했다 (모두 열 개): 주차 금지 구역 (차에서 내려 걸어서), 새벽 배송, 급한 손님, 경찰차 미행, 항구 대질주 (깃발 일곱 개 레이스). 테스트 시나리오에서 의뢰 봇이 몇 번 다시 하며 열 개를 모두 깬다 (교통이 다른 판에서는 끼어 못 끝낼 때가 있다).
- 기능 모듈 `traffic`: 차는 갈림길 너머 나갈 차로에 자리가 있을 때만 들어간다 (붙어 있는 두 갈림길에서 서로 막혀 영영 서던 것을 고친다). 뒤에서 밀려 같은 차로의 문을 지나친 차는 문에 닿은 것으로 쳐서, 뒤돌아 민 차와 마주 보고 영영 서던 것을 고친다.
- Bayline 의뢰 다섯 개: 첫 출근·급한 택배·택시 손님·골목 달리기·수상한 세단 미행. 시작 자리의 노란 기둥으로 가면 시작하고, 갈 곳은 파란 기둥과 머리 위 화살표가 가리킨다. 시간 안에 끝내면 보수를 받는다.
- 기능 모듈 `guide`: Hookwing 의 길 안내 화살표를 모듈로 올렸다 (갈 곳 쪽으로 도는 화살표, 거리·높이 차이 글).
- `move3d`: 이미 겹쳐 있는 상자에서 멀어지는 쪽으로는 막지 않는다 (돌던 차의 몸 상자가 바뀌어 서로 낀 채 영영 못 빠지던 것을 고친다).
- 문서: 2D 전용 시스템(`moveAndCollide`·`pass`·`rigid`)은 `schema/systems-2d.md` 로 옮겨 3D 게임 작업이 읽지 않는다.
- 새 샘플 Bayline: 도시 생성기로 만든 약 2km² 항구 도시를 걸어 다니다가 세워 둔 차든 달리는 차든 아무 차에나 올라타 몰고, 멈추면 내린다. 교통·행인이 오가고 달려오는 차 앞의 행인은 옆으로 비킨다. KayKit City Builder Bits 와 Quaternius 캐릭터 (CC0).
- 기능 모듈 `traffic`: Hookwing 의 교통 규칙을 모듈로 올렸다 (도로 칸의 오른쪽 차로·갈림길 한 대씩·앞을 막는 것 앞에서 서기·둘레에 생기고 멀어지면 사라짐). 쓰는 게임은 game.json `systems` 에 `{ "use": "traffic" }`.
- 도시 생성기: game.json·씬의 `"tilemap": {"city": "<이름>"}` 이 `maps/<이름>.json` 도시 레시피(블록 수·블록 크기·구역·길 문자·횡단보도·블록 사이 길 없애기·흩뿌릴 프리팹)를 가리키면 조립할 때 seed 로 도로망과 건물 칸을 만든다. 길은 모두 이어지고 막다른 길이 없다.
- Gloomspire: 구역 보스와 잠기는 보스 방. 숲 서쪽 끝의 피의 늑대 우두머리(쓰러뜨리면 그림자 망토, 체력 절반 아래면 늑대를 부른다)와 납골당 위층의 등불 사신(땅에서 솟아 혼불을 쏘고 주인공 곁으로 꺼졌다 솟는다, 쓰러뜨리면 갈고리 장갑)이 새로 생겼다. 보스 방에 들어서면 돌기둥이 뒤를 막고 보스 이름과 체력 막대가 뜨며(오우거·드래곤도, 쓰러뜨리면 정해진 자리에 유물), 옛 저장은 버전이 올라 새로 시작한다, 지도에 아직 못 쓰러뜨린 보스 자리가 보인다.
- Gloomspire: 성을 다시 설계했다. 대회랑은 꼭대기 회랑·위층·들머리·지하 네 층이 이어진 허브가 되고, 납골당은 세 층으로 나뉘어 아래층 오우거가 박쥐 날개를 떨어뜨리고 가운데층이 대회랑으로 돌아가는 지름길이 된다. 그림자 망토는 유령 숲 끝으로, 갈고리 장갑은 납골당 위층 낮은 틈 너머로 옮겼고, 갈고리 장갑으로 오르는 굴과 단검으로 여는 살점 막이 첨탑 꼭대기로 가는 길을 막는다. 대회랑에 생명의 조각이 하나 늘고, 지도가 새 구역 크기에 맞춰졌다.
Gloomspire: 지도에 탐사율(유물·생명의 조각·칼날·보스·보물·가게 물건·영혼을 모은 비율)이 나오고, 엔딩이 탐사율에 따라 세 가지로 달라진다 (60% 이상이면 다리지기 리아, 100% 면 보석 상인 세라도 엔딩에 나온다).
- Gloomspire: 유령 숲·대회랑·지하 동굴에 금 간 벽이 생겼다. 칼로 베면 무너져 벽 그림 뒤에 숨은 방이 드러나고, 숲과 대회랑에는 칼 피해를 1 늘리는 잊힌 칼날, 동굴에는 생명의 조각이 있다.
Gloomspire: 성문 마을에 다리지기 리아(다음 길 힌트)와 보석 상인 세라(가게)가 생기고, 괴물과 보스가 떨어뜨리는 푸른 보석으로 생명의 조각·칼 숫돌·영혼 그릇을 살 수 있다.
Gloomspire: 지하 동굴 웅덩이 밑 물길로 가는 새 지역 "가라앉은 배 무덤"(배 무덤·물밑 산호 그림, 잠수 인어)과 "물밑 보물 동굴"(푸른 보석 25개 더미)이 생겼다. 인어 비늘 영혼을 끼면 물속에서 헤엄치고(점프로 물을 차오르고 수면에서 뛰어오른다), 없으면 잠긴 곳에서 숨이 막힌다. 생명의 조각 하나가 더 있다.
- glTF 재질 색(baseColorFactor)을 선형 값에서 sRGB 로 바꿔 칠한다: 그림 없이 색만 가진 모델이 너무 어둡게 보이던 것을 고친다 (색이 0·1 인 모델은 그대로).
- HUD 막대(`hud` 의 `bar`): `vars[max]` 가 0 이하면 바탕(`back`)까지 막대 전체를 그리지 않는다. 보스가 없을 때 체력 막대를 숨길 수 있다.
- 가져오기 검증: 조립이 모델(glb·gltf)의 숫자가 아닌 꼭짓점·애니메이션 값, 꼭짓점 수를 넘는 삼각형 번호, 거꾸로 가는 키 시간, 들어 있는 텍스처 크기와 그림(images/*.png) 크기를 보고, 상한(삼각형 5만·파일 8MB·텍스처 한 변 8192px (images/*.png 는 아틀라스 둘레를 빼고 8190px), `tools/import-check.ts` 의 `IMPORT_LIMITS`)을 넘으면 조립 오류를 낸다.
- 문서: 꼭 읽을 규칙 문서를 줄였다. 새 게임 작업은 AGENTS.md + docs/rules/game.md·code.md 만 읽고 (약 4천 토큰), 기능마다 쓰는 법은 찾아보기 문서 docs/reference/ 로 옮겼다. 엔진 코드 규칙은 docs/rules/engine.md, docs/rules/naming.md 는 검사로 대신하고 지웠다.
- 이름 검사: 빌트인·기능 모듈 시스템이 내는 이벤트 파라미터(emits) 이름은 `event` 나 `xxxEvent` 여야 한다 (`npm run naming`).
- game.json schemaVersion 6: `shop` 모듈의 `buy` 파라미터가 `buyEvent` 로 바뀌었다 (`npm run migrate` 가 옮긴다, 옛 게임은 조립 때 자동으로 올린다).
- `camera.perPlayer`: 플레이어마다 카메라. n번 카메라는 `pawn.player` 가 n 인 follow 엔티티를 따라가고, speed·zoom·focus·orbit 의 변수 이름이 `players.vars` 이름이면 그 플레이어의 값을 쓴다. 2번부터의 카메라는 `state.camera.players`. 온라인에서는 기기마다 제 플레이어의 카메라로 그린다.
- 화면 글·HUD 에서 플레이어별 값 이름만 쓰면 (`{hint}`) 보는 플레이어의 값이다 (온라인이면 그 기기의 플레이어, 아니면 1번). 같은 이름이 `vars` 에도 있으면 전역 값이다.
- `seenBy(state, n)`: n번 플레이어가 보는 State (그 카메라와 값), `playerView(state, n)`: 전역 값에 그 플레이어의 값을 얹은 것. `buildFrame` 옵션 `player`.
- 시스템 옵션 `playerVars`: var·numberVar 파라미터에 `players.vars` 이름도 받고, 엔티티마다 그 `pawn.player` 의 값을 읽고 쓴다 (`varsOf(state, name, n)`). 모듈 chase·guide 가 플레이어마다 제 첫 엔티티·rig·arrow·변수로 돈다.
- 모듈 traffic: around 엔티티가 여럿이면 틱마다 돌아가며 그 둘레에 차를 세우고 (around 하나당 count 대), 모든 around 에서 leave 밖이면 지운다.
- 새 기능 모듈 `invite` (Barrage 게임 규칙에서 올림): action 을 새로 누르면 event (온라인 방 열기).
- Bayline 온라인 둘이 하기: 2번이 아무 키나 누르면 1번 자리에 나타나 기기마다 제 캐릭터를 따라가는 화면으로 따로 걷고 차를 몰며, 의뢰는 누구든 해내면 된다.
- 새 기능 모듈 `shop`: 대화창(`dialogue`)의 가게 선택지를 고르면 `money` 변수로 값을 치르고 `gives` 변수를 `amount` 만큼 늘린다 (`once` 로 한 번만 파는 물건, 모자라면 `poor`, 산 뒤 `buy` 이벤트). Charmbound 의 가게가 이 모듈로 옮겨 갔고 Gloomspire 의 보석 가게도 쓴다.
- 기능 모듈 `traffic`: 굽는 차의 몸(돌아간 long × wide)이 사람·내가 모는 차의 몸 상자로 파고들지 않는다 (굽는 동안 옆에서 닿아 걷는 주인공이 차 안에 갇혀 못 나오던 것을 고친다). 새 파라미터 `patience`: yieldTo 앞에 그 초보다 오래 서 있으면 곧은 길 칸에서 돌아서 맞은편 차로로 간다 (멈춘 내 차 앞뒤를 막고 영영 기다리던 것을 고친다). 같은 쪽 차는 60도 안으로 가는 차만 본다.
- Bayline: 교통 차는 4초 기다리면 돌아선다. 의뢰 봇이 앞에 선 차·세워 둔 차를 옆으로 돌아간다.
- 월드 QA: `npm run sim -- <게임> --qa` 가 봇을 돌리며 지켜보는 엔티티(카메라 follow)가 30초 넘게 못 움직인 자리(stuck), 월드 밖으로 나간 엔티티(outside), 느린 틱(slow)을 자리와 함께 내고, 지나간 칸 지도를 그린다. stuck·outside 가 있으면 종료 코드 1.
- `runHeadless` 옵션 `onTick`: 틱마다 상태를 받는다 (QA 같은 지켜보기용).
- Bayline 순회 봇 `tour`: 도시를 16칸 격자로 나눈 들를 곳을 뱀 꼴로 차례로 몰고 간다 (`npm run sim -- bayline --bot tour --qa --seeds 1 --ticks 96000`).

## 2.0.0
- 기능 모듈 `achievements`: game.json `achievements`(이름 → 제목·설명·아이콘·달성을 담은 저장 변수 `var`, 숫자면 `goal`)의 업적이 달성되면 이벤트를 내고 알림 칸을 띄우며 (승패가 난 틱의 달성은 다음 씬에서), 목록 상자(`ui_list` + `achievement_list`)에 업적 칸을 채운다 (달성 못 한 칸은 흐리게, 숫자는 진행, `hidden` 은 ???). 게임 규칙은 저장 변수만 바꾼다. Arona Run (타이틀의 업적 화면)·Coral Break (타이틀 목록)에 넣었다.
- 빌트인 컴포넌트 `screen`: 2D 씬에서 카메라·배율과 상관없이 view 좌표 그대로 HUD 위에 그린다 (스크롤하는 판 위의 알림). 아직 `button` 과 함께 못 쓴다.
적응 해상도: 줄인 채로 픽셀 탓인지 다시 확인할 때 해상도를 올려 보지 않고 0.5초 동안 한 단계 더 줄여 봤다가 돌아온다 (그동안만 배율이 아래 끝 0.5 보다 낮은 0.41 까지 간다). 전에는 올려 보는 동안 픽셀 수 탓인 기기(휴대폰)에서 프레임을 놓쳤다. 줄어든 만큼으로 셈해서 여유가 있으면 올리고, 픽셀 탓이 아닌데 벅차면 다 되돌린다. 무게가 고른 장면에서는 자리 잡은 뒤로 프레임을 놓치지 않는다.
적응 해상도: 줄인 채로 해상도를 올려 볼 때 프레임을 놓치는 시간을 3.3초쯤에서 0.8초쯤으로 줄였다 (재는 시간 3초 → 0.5초). 픽셀 수 탓인 기기(휴대폰)에서는 올려 보는 동안 30fps 로 떨어져서, 10·20·40초… 마다 몇 초씩 버벅였다.
- 적응 해상도: GPU 가 한 프레임을 그리는 데 쓴 시간(GPU 타임스탬프로 잰다)이 60fps 에 벅차면 캔버스 픽셀 수를 줄이고(한 변 0.5배까지), 여유가 생기면 되돌린다. 시뮬레이션이 느린 것·화면 주사율과는 상관없이 GPU 시간만 본다 (GPU 타임스탬프를 못 재는 기기에서는 줄이지 않는다). 게임 좌표·시뮬레이션은 그대로다. 지금 배율은 `__engine.renderScale()`, GPU 시간은 `__engine.gpuMs()`.
- 샘플: 방탈출 `locked-study` 를 지우고 `alembic-tower`(Alembic Tower, KayKit Dungeon Remastered CC0)로 다시 만들었다. 연금술사의 탑에서 쪽지·수수께끼 조리법을 따라 '차가운 불'을 빚고, 그 불빛에만 보이는 표식으로 봉인을 푸는 1인칭 방탈출. 횃불·촛불 점광(`glow`)으로 방이 밝아지고, 시선 광선(`rayHit`)·`look.tint`·`lookAround`·트윈으로 여닫는 문과 궤짝을 보여 준다.
- 실행 중에 그림(sprite)을 바꾼 시스템이 무엇이든 애니메이션이 바뀐 틱부터 처음부터 재생된다. 엔진이 틱 끝에 그림이 바뀌었는지 보고 맞춘다 (전에는 `animate` 뒤에 다른 시스템이 그림을 덮으면 매 틱 다시 시작해 첫 칸에 멈췄다. 예: Iron Rumble 의 위로 겨누며 달리기).
- Arona Run 을 저절로 달리는 러너로 다시 만들었다: 2단 점프·미끄러지기·줄어드는 체력과 꿀단지·코스 셋(초원·노을 언덕·사막)·점수와 최고 기록. 게임 태그에 "러너" 를 더했다.
- 탭을 숨기면 소리를 세우고, 돌아오면 다시 켜서 곡을 음악 시계 자리에 맞춘다 (숨긴 동안은 시뮬레이션·음악 시계도 서므로 곡이 혼자 흘러가지 않고, 숨긴 탭이 소리 처리에 CPU·전지를 쓰지 않는다). 게임은 따로 설정할 것이 없다.
- Barrage: 화면 아래 가장자리의 BOSS 표지가 보스의 가로 위치를 따라가고, 보스 둘레에 천천히 도는 조준 고리가 생겨 탄을 피하는 중에도 보스 위치를 알 수 있다.
- 샘플: 블룸타운을 미션 진행형으로 바꿨다. 미션 13개가 차례로 목표·진행 막대·보상을 보여 주고 도구를 하나씩 연다 (인구 단계 대신). `M` 미션 목록은 올린 씬의 `list` 위젯, 마지막 미션(시청)을 마치면 이긴다.
- 샘플: 도시 건설 `riverhold` 를 도시 시뮬레이션 `bloomtown`(블룸타운, Kenney Isometric City·Buildings·Landscape CC0)으로 바꿨다. 아이소 씬에서 `height.z` 로 층을 쌓는 예.
- `camera.orbit.avoid`: 3인칭 카메라가 그 컴포넌트 상자나 지형에 막히면 그 앞까지 당겼다가 트이면 다시 물러난다 (`state.camera.reach`).
- Charmbound: 전투 화면을 바꿨다. 적은 오른쪽 위, 내 동료는 왼쪽 아래 발판에 서고, 각자 이름·레벨·기운 막대 패널이 붙는다. 아래 메시지 상자 옆 2×2 명령(싸우기·가방·동료·도망)에서 기술 넷·가방·동료 메뉴로 들어가며 (Shift·Esc 로 뒤로), 기술에 포커스하면 기운·세기·상성이, 동료에 포커스하면 레벨·기운이 보인다. 동료 메뉴에서는 바꿀 동료를 고른다
- Charmbound: 전투 배경 그림이 화면 위로 밀려 아래 필드가 비치던 것을 고쳤다
- Charmbound: 마을 집 열 채에 들어갈 수 있다 (촌장 집·가게·대장간·도장·요리사 집·주막·아이 집·곳간·움막·천막). 촌장·상인·대장장이·사범 등은 집 안에 있고, 집 다섯 곳에 상자가 있다
- Charmbound: 마을 북쪽 대숲 길은 인장 둘을 모으기 전까지 울타리로 막혀 있다. 들판·호수·사막 요괴와 사냥꾼·술탄 팀 레벨을 낮춰 초반을 쉽게 했다
- Charmbound: 마을 팻말을 기둥에 단 팻말 그림으로 바꿨다
- 샘플 게임 Tengu Pass 를 몬스터 수집 RPG **Charmbound** 로 다시 만들었다: 필드에서 요괴와 마주치면 턴제 전투, 다섯 기운(나무·불·흙·쇠·물)의 상성, 부적으로 요괴와 인연을 맺어 동료 여섯까지 데리고 다니며 키우고(레벨·새 기술·깨어나기), 세 사당지기에게 인장을 받아 텐구에게 도전한다.
- 게임 태그 어휘에 `턴제`·`몬스터 수집` 을 더했다.
- Cinder Oath: 조작을 이동·공격(화톳불·상자 상호작용 겸)·구르기 셋으로 줄였다. 겨냥은 저절로, 걸으면 시점이 따라 돌고, 회복약 대신 적을 쓰러뜨리면 체력이 조금 차며 상자는 최대 체력을 늘린다.
- 새 샘플 게임 Cinder Oath: 언덕과 골짜기 숲(높이 지도)을 지나 폐허 안뜰의 해골 골렘을 쓰러뜨리는 3D 소울라이크. 구르기 무적·스태미나·약/강공격·방패 막기·락온·회복약·화톳불 부활, 스프링암 카메라·그림자·애니메이션 크로스페이드를 보여 준다 (KayKit CC0 모델)
- 커뮤니티 게임 PR 자동 머지: 자기 `community/<id>/` 폴더만 고치고, author 가 PR 을 연 사람(있던 게임은 처음 올린 사람)이며 CI 가 성공하면 `community-merge.yml` 이 머지하고 배포한다.
- 커뮤니티 게임 저장: 격리 틀이 최고 점수·진행 슬롯·키 설정을 그 게임 칸에만 사이트 저장소에 대신 둔다 (탭을 닫아도 남는다).
- 게시자: 커뮤니티 게임 game.json `author` 는 올린 사람의 GitHub 아이디. 게임 목록 카드와 게임 페이지 위 띠에 `@아이디` 로 보인다. `npm run new -- <id> --community --author <GitHub 아이디>`.
- 배포: 사이트 페이지는 게임 코드를 실행하지 않는 단계가 빌드한다 (`npm run build` 는 게임 코드를 import 하지 않는다).
- 커뮤니티 게임: 다른 사람이 `community/<id>/` 에 게임을 넣어 PR 로 올리면 게임 목록의 "커뮤니티 게임" 칸에 오른다 (CONTRIBUTING.md). `npm run new -- <id> --community --author "이름"`, 검사 `npm run community` (만든 사람·태그·에셋 출처·크기·PR 범위), 커뮤니티 코드는 동적 코드·전역 객체·네트워크 이름을 쓰지 않는다 (`npm run deps`).
- game.json `author`: 만든 사람 (커뮤니티 게임 카드에 보인다).
- 커뮤니티 게임은 격리된 iframe(sandbox, `dist/play/<id>.html`) 안에서 돈다: 사이트 저장소·바깥 페이지·팝업에 닿지 못한다 (저장은 그 탭에서만 유지).
- 게임 페이지에 콘텐츠 보안 정책(CSP): 빌드가 넣은 스크립트와 댓글 위젯만 돌고, 바깥 주소로 요청을 보내지 못한다.
- 빌트인 컴포넌트 `crossfade` (3D): 모델의 클립 애니메이션을 바꾸면 `seconds` 동안 앞 자세에서 새 자세로 섞는다.
- 군중 그리기: 클립으로 움직이는 3D 모델은 꼭짓점을 한 번만 올리고 자세마다 뼈 행렬만 올려 GPU 가 옮긴다 (자세 하나의 CPU 비용이 약 30~60배 줄고, 자세가 달라도 같은 모델은 한 번에 그린다. 화면은 전과 같다). 모듈 `stroll` 의 행인은 길을 틱마다 찾지 않고 향하는 점을 기억한다. Hookwing 의 행인이 359명에서 1,069명으로 늘었다.
- 3D 빛의 색 `light.color` 와 낮밤 `light.cycle`: 숫자 변수 `clock`(0..1)에 따라 이웃한 두 열쇠(`keys`)의 빛 방향·색·밝기·안개·하늘(`sky`)을 섞는다. 그림자도 해를 따라 돈다. Hookwing 에 넣었다: 배달하는 동안 낮·해 질 녘·밤·새벽이 흐르고 밤에는 가로등이 켜진다.
- 대사가 엔진 코어에서 기능 모듈 `dialogue` 로 내려갔다 (`{ "use": "dialogue" }` 는 그대로). 컴포넌트 `dialogue`·`speaker`·`choice` 는 모듈 전용 컴포넌트가 되어 조립이 그 모듈을 쓰는 게임에만 넣는다.
- 키트의 대화창(`ui_dialogue`·`ui_speaker`·`ui_choice` 프리팹, `widgets` 의 `dialogue`, `ui.dialogue` 스타일)을 지웠다. game.json 형식 버전 2: `npm run migrate` 가 옛 게임에 그때와 같은 모양의 게임 프리팹(`dialogue_box`·`dialogue_speaker`·`dialogue_choice`)을 만들고 대화창 위젯을 씬 `initial` 로 옮긴다.
- 기능 모듈이 game.json 에 자기 데이터(이름 → 항목 맵)를 둘 수 있다: `dataMap(키, 항목 꼴, 설명, check?)` 을 시스템의 `{ data: [...] }` 에 넣는다. 조립이 항목 폴더 `<키>/` 를 읽고, 검증·JSON Schema·문서가 항목 꼴에서 나온다. 그 모듈을 쓰는 게임만 그 항목을 쓴다.
- 파라미터 `entry(키)` (모듈 데이터의 항목 이름) 와 `text()` (`{변수}`·`{@키}` 를 검사하는 화면 글) 가 생기고, `ref("dialogue")` 는 `entry("dialogues")` 로 바뀌었다.
- 기능 모듈 `lookAround` (마우스 시점·돌기 액션으로 yaw·pitch 변수를 돌린다). Relay Nine 의 게임 규칙 fpsLook 을 올렸다.
- `followPointer` 에 `action` 이 없으면 누르지 않아도 포인터가 움직일 때 그 자리에 닿을 때까지 따라간다. 닿은 뒤 포인터가 가만히 있으면 앞 이동 시스템(`inputMove` 등)의 속도를 덮지 않아 키보드·패드와 함께 쓸 수 있다 (전용 컴포넌트 `chaser` 가 자동으로 붙는다).
- Barrage: 마우스를 누르지 않아도 기체가 마우스를 따라간다.
- 게임 목록에 찾기 줄: 제목·만든 사람·설명·태그 검색, 샘플·커뮤니티 고르기, 태그 칩(여럿 고르면 모두 가진 게임만). 고른 조건은 주소(`?q=&kind=&tag=`)에 남아 링크로 나눌 수 있다.
- 게임 목록을 밝고 청량한 하늘색 디자인으로 바꾸고 (부제: "설치 없이 브라우저에서 바로 즐기는 게임 모음"), 이름을 "Arona Engine Games" 로 띄어 쓴다.
- game.json `title` 은 한 줄 40자, `description` 은 한 줄 120자까지 (`validateDef`). 카드에서도 제목은 한 줄, 설명은 세 줄에서 말줄임.
- 로컬 전용 게임 폴더 `games-local/<id>/`: 라이선스상 공개할 수 없는 에셋을 쓰는 게임을 두면 개발 서버·빌드·썸네일·sim·조립·테스트가 함께 읽고, 저장소·Pages 에는 올라가지 않는다 (커밋되면 CI 실패).
- 빌트인 시스템·컴포넌트 `glide`(활공)를 엔진에서 뺐다: 행동이고 Hookwing 하나만 써서 그 게임 규칙 `glide` 로 옮겼다 (수치는 `with`, 날개를 편 상태는 `courier.glide`).
- 빌트인 `tether`(줄)는 이제 `height` 없는 2D 엔티티에도 쓴다: 엔티티 자리가 줄 끝이라 옆에서 보는 판에서 `gravity` 와 함께 그네를 탄다 (z 무시). height 가 있으면 전처럼 몸 위끝.
- Gloomspire: 구역마다 불 제단이 생겼다. 들어서면 체력이 차고 여정이 저장되며, 쓰러지면 마지막 제단에서 다시 일어난다. 타이틀에 이어하기가 생겼고, 새로 시작하면 앞 판의 유물이 남지 않는다.
- 2D 씬에서도 빌트인 `height` 를 쓴다: 2D 그림은 `height.z` 만큼 위에 그린다 (그리는 순서·충돌은 바닥 `pos` 그대로, height 없는 자식 그림자는 바닥에). Knuckle Road 가 띄운 적의 공중 저글링에 쓴다.
- 배포 사이트에서 엔진 문서 HTML(`docs/`)을 더 이상 만들지 않는다. 게임 목록 상단의 "엔진 문서" 링크를 빼고, "내 게임 올리기"는 GitHub 의 CONTRIBUTING.md 로 연결한다. 문서는 저장소 마크다운으로만 읽는다.
히트스톱·진동: game.json `hitStop`·`vibrate` (이벤트 → ms) 로 맞는 순간 화면을 잠깐 세우고 휴대폰을 떨게 한다 (브라우저 전용, 틱·리플레이는 그대로). Gloomspire 에 히트스톱·진동, Knuckle Road 에 진동을 켰다 (Knuckle Road 는 게임 규칙의 타격 정지가 이미 있다).
샘플 게임 Sunday Cab 을 Hookwing 으로 다시 만들었다 (id `hookwing`): 줄을 걸어 빌딩 사이를 날고 날개로 활공하며 지붕 위로 소포를 나르는 도시 배달. 같은 약 1km² 도시(가운데를 마천루 숲으로)와 월드 스트리밍 쇼케이스는 그대로다. 빌트인 3D 장치 `tether` (컴포넌트·시스템: 고정점에 줄로 매달려 흔들리기) 와 `glide` (컴포넌트·시스템: 공중에서 떨어지는 속력을 줄여 앞으로 바꾸는 날개) 를 더했다. 기능 모듈 `chase` 는 `tilt` 가 없는 몸이면 `look.angle` 쪽을 따라간다.
- 입력 장치에 맞는 조작 안내: 브라우저가 사람이 마지막으로 쓴 입력 장치(키보드·마우스 / 터치 / 게임패드)를 기억하고, `locale.strings` 의 글을 `{ keys, touch, pad }` 로 나누면 그 장치의 글을 보인다 (보이기만, State 밖). 게임 TS 가 변수에 `"{@키}"` 를 넣으면 그 글도 장치·언어대로 바뀐다. `__engine.device()` 로 지금 장치를 본다.
- `locale` 의 `langs`·`var` 를 빼면 언어가 하나인 게임 (글은 문자열 하나).
- 모든 샘플 게임의 시작·조작 안내를 장치별 글로 옮겼다 (모바일에서 키보드 키 대신 화면 버튼·탭 안내).
- Bloomtown: 세금 ▼·▲ 를 HUD 에서 탭·클릭해 바꾸고 게임패드는 LT·RT. Loop Land: 게임패드로 짓기(RT 로 짓기 창 넘기기)·놓기(X)·도움말(Back).
- Iron Lizard: 대시를 빼고 폭탄을 넣었다. 폭탄 버튼(C·Shift·L, 패드 RB·LB·Y, 터치 버튼)으로 앞으로 포물선을 그려 던지고, 땅·벽·적에 닿으면 터져 둘레의 적을 함께 부순다. 5개로 시작해 B 상자로 5개씩 (최대 10), 남은 수는 HUD 에 아이콘으로. 전차를 타면 같은 버튼이 주포.
- Iron Lizard: 기관총·전차 기관포가 쏘면서 방향을 바꾸면 탄을 부채꼴로 흩뿌린다.
- 샘플 Iron Rumble 을 Iron Lizard 로 이름을 바꾸고 다듬었다: 중간 고철장 구역과 스테이지 중간의 전차(기관포·주포), 적이 쏘기 직전 붉게 번쩍이는 예고, 맞으면 하얗게 번쩍임과 +점수, HUD 무기 이름.
아이소메트릭 2D. 게임 로직은 위에서 본 바닥 좌표 그대로다.
- game.json `camera.iso` (`cell`·`tileW`·`tileH`): 바닥 cell×cell 칸을 tileW×tileH 마름모로 그린다. 같은 z 안의 순서는 `drawOrder: "y"` 로(필수) 투영한 발 자리, 포인터(`ctx.pointer`)는 바닥 좌표로 되돌려 들어온다. tilemap 과는 아직 함께 못 쓴다.
- game.json `sprites.<이름>.anchor`: 아이소 씬에서 엔티티 pos 자리에 놓을 그림 안의 점 (기본 아래 가운데).
- `isoProject` (`engine/sim/math.ts`): 바닥 좌표 → 아이소 평면 좌표.
- 샘플: 도시 건설 `riverhold`(리버홀드, Isometric Medieval Pack CC0).
- 기능 모듈 `knockback` (시스템 `knockback`·`knocked`): 맞은 엔티티를 맞힌 쪽 반대(`push` away·facing·travel)로 `speed` × 맞은 쪽 `resist` 필드 × 맞힌 쪽 `power` 필드로 밀고 `ticks` 동안 경직시킨다 (`knock.ticks`). 밀리는 속도는 `knocked` 가 조종·AI 뒤에 덮어쓰며 0 으로 고르게 준다. `axes x`(옆에서 보는 판)와 `lift`(위로 튕기기). Gloomspire(주인공·적)·Last Lantern(적)이 각자 짜던 밀려남·경직을 옮겼다.
- 기능 모듈 `hurt` 의 `knockback`(위로만 튕기기)을 지웠다: `knockback` 모듈의 `on` 에 hurt 의 `event` 를 적고 `lift` 를 준다 (`speed` 0 이면 밀지 않고 튕기기만). game.json `schemaVersion` 5: `npm run migrate` 가 옛 `hurt` 의 `knockback` 을 그렇게 옮긴다.
- 새 샘플 Last Lantern (서바이버류 로그라이트): 주인공 다섯 중 하나로 7분을 버티고 대악마를 쓰러뜨리면 새벽이 온다. 무기는 저절로 나가고, 동전을 모아 레벨이 오를 때마다 강화 카드 셋 중 하나를 고른다. 구르기로 빠져나가고, 멈춤에서 저장하고 나가면 타이틀에서 이어 한다. 그림은 0x72 DungeonTileset II, 음악·소리는 Ninja Adventure (둘 다 CC0).
- Ember Crypt 샘플을 지웠다 (Last Lantern 이 맡는다).
- 게임 태그에 `로그라이트` 를 더했다.
- 샘플: 1인칭 3D 방탈출 `locked-study`(Locked Study, KayKit Furniture Bits CC0). 시선 광선(`rayHit`)으로 물건 고르기, 3D 강조 색(`look.tint`), `lookAround`, 씬별 `mouseLook`·`pointer`(가방·키패드·살펴보기 화면), 올린 3D 씬에서 물건 돌려 보기를 보여 준다. 게임 태그에 "방탈출".
- game.json `lookSpeed`: 시점 감도(%, 100 = 기본) 변수 이름. mouseLook 의 마우스·터치 시점 이동이 이 배율로 돈다 (설정 슬라이더로 바꾸고 save.vars 로 남긴다). Relay Nine·Cinder Oath·Locked Study 타이틀에 "시점 감도" 슬라이더.
- 터치 시점의 빠르기 가속을 뺐다: 끈 만큼 그대로 돈다.
- 새 샘플 게임 루프 랜드 (3D 놀이공원 경영): 롤러코스터 트랙을 한 조각씩 이어 짓고 가게를 열어, 축제 날까지 손님과 평점 목표를 이룬다. 손님은 길 찾기(`ctx.path`)로 다니며 줄을 서고 타고 사 먹고, 모델 클립 애니메이션을 `crossfade` 로 넘긴다.
- 루미나 라인: 소녀들이 뒤를 보고 걷던 그림을 다시 구웠다 (이제 아군은 오른쪽, 그림자 쪽은 왼쪽을 보고 걷고 무기도 앞을 겨눈다).
- 새 샘플 게임 루미나 라인 (Lumina Line): 코스트로 소녀 카드를 내보내 레인을 밀고 나가 그림자 기지를 무너뜨리는 2.5D 타워 오펜스. 자동 전투·스킬 컷인(씬 겹치기)·3스테이지·보스.
- 스프라이트 아틀라스: 그림이 많아 너비 1024 로 GPU 텍스처 한도(한 변)를 넘으면 너비를 넓혀 담는다 (전에는 한도를 넘은 텍스처가 만들어지지 않아 화면이 비었다). 키가 큰 그림부터 놓아 빈 곳도 줄였다. 가장 넓혀도 한도를 넘으면 빈 화면 대신 분명한 오류를 낸다.
- 새 기능 모듈 `healthBar` (`modules/health-bar`): `meter` 막대 자식의 너비를 부모 체력 비율만큼 줄인다 (최대 체력은 `max` 필드나 프리팹 처음 값). 루미나 라인·Bastion Line·Inkbound 가 쓴다 (게임마다 따로 있던 체력 막대 코드를 지웠다).
- 3D 재질: 거칠기 `rough`·금속성 `metal` (0..1). 입체 조각(`solids[].rough`·`metal`)과 모델 그림(`sprites/<이름>.json` 의 `rough`·`metal`, 없으면 glTF 재질 값)에 적으면 해·점광원이 또렷하게 반사되고, 금속은 반사가 제 색을 띠며 둘레 하늘빛을 비춘다. 거칠기 1 인 면은 전과 같이 보이고, glTF 가 거칠기를 낮게 적어 둔 모델은 이제 윤기가 난다. Neon Rush 에 넣었다: 금속 차체와 젖은 듯 빛나는 도로·마천루.
- 엔진 수학 `engine/sim/math.ts` 에 `clamp(v, lo, hi)` 와 `len(x, y)` 를 더했다. 게임·모듈·엔진이 손으로 짜던 범위 자르기와 벡터 길이를 모두 이것으로 옮겼다.
- 3D 입체 중 눈의 시야(절두체) 밖에 있는 것은 GPU 에 보내지 않는다 (입체마다 감싸는 공으로 보수적으로 판정, 화면은 그대로). 큰 도시 씬에서 그리는 삼각형이 절반 아래로 준다 (Neon Rush 약 80만 → 20만~37만).
- Neon Rush: 보이지 않는 직선 벽을 이어 붙여 물리 몸 수를 줄이고 (벽 138 → 82), 차가 닿지 않는 광장의 관중·화분은 물리 몸 없이 둔다. 틱마다 저장하는 물리 스냅샷과 한 틱 시간이 줄어 휴대폰에서 덜 끊긴다.
- 3D 입체·모델도 `look.tint`·`mix` 와 `flash` 로 색을 바꾼다 (빛을 받기 전 색). 바라보는 물건 강조, 맞은 몸 번쩍임에 쓴다. mesh 그리기 명령에 `tint`·`mix` 가 생겼다.
- 마우스 시점(`mouseLook`): 마우스를 잠근 뒤의 클릭이 액션으로 들어가지 않던 것 (잠근 동안 포인터 잡기가 오류를 던졌다), 누르고 뗄 때 Chromium 이 보내는 튄 움직임으로 시점이 홱 돌던 것을 고쳤다. 브라우저 스모크가 잠근 뒤 클릭을 검사한다.
- 마우스 시점: game.json `"mouseLook": true` 면 캔버스를 누를 때 마우스를 잠그고 (포인터 잠금, Esc 로 풂) 민 거리(화면 px)가 입력 토큰 `"^x,y"` → `ctx.mouseLook` 으로 들어온다 (터치는 끌기, 짧게 탭하면 마우스 left). 봇·리플레이도 같은 토큰을 쓴다. `^` 로 시작하는 액션 이름은 예약. 게임 태그에 `1인칭`. 3D 카메라의 가까운 면을 카메라 거리에 맞춰 1인칭(distance 1)에서도 벽이 잘리지 않게 했다. 쇼케이스: Relay Nine (1인칭 슈터, 3D 샘플).
- 길 찾기: game.json `nav` (`cell`·`radius`·`blocks`·`climb`·`step`) 를 적으면 게임 시스템이 `ctx.path(from, to)` 로 걸어갈 길을 받는다. 지형의 땅 없는 칸·가파른 비탈과 처음 배치의 상자를 몸 반지름만큼 떨어져 돌아가고, 꺾이는 점만 준다 (결정론, State 에 넣는 것 없음). 쇼케이스: Pebble Peaks 의 길잡이 반딧불.
- Parcel Dash 를 밤 도심 레이싱 **Neon Rush** 로 새로 만들었다: 네온 서킷 3바퀴를 라이벌 셋과 달린다 (3·2·1 출발 신호, 저절로 가속하는 아케이드 조작, 니트로·드리프트·부스트 패드, 순위·바퀴 시간·최고 기록 저장, 낮게 따라가며 속도에 따라 넓어지는 카메라, 출발선 옆 광장의 관중).
- 3D 카메라 `orbit.fov` (세로 시야각)를 숫자나 숫자 vars 이름으로 적는다 (게임 시스템이 속력에 맞춰 넓히고 좁힌다).
- 3D 씬에서 `glow` 엔티티가 둘레를 비추는 점광원이 되고 (카메라가 보는 곳에서 가까운 16개), `unlit` 입체는 빛·그림자 없이 제 색 그대로 그려진다 (네온관·간판).
- 게임 태그에 `레이싱` 을 더했다.
- 씬 `readyTicks`: 출발 카운트다운처럼 씬의 처음 n 틱 동안 일부러 조작에 반응하지 않는다고 알린다. 게임 시스템은 `ctx.def.scenes` 에서 읽고, 브라우저 스모크 검사는 이만큼 기다린 뒤 입력 반응을 본다 (적지 않은 게임의 검사는 그대로).
- 타일맵 길 찾기 `findPath` (`engine/sim/tilemap.ts`) 를 지웠다. 길 찾기는 `ctx.path` 하나다: game.json(씬) `nav` 가 이제 타일맵 solid 칸도 피한다 (탑다운 벽). 옮기는 법: `nav: { cell, radius }` 를 적고 `findPath(ctx.def, from, to, radius)` 를 `ctx.path(from, to)` 로 (몸 반지름은 `nav.radius`, 이어진 길이 없으면 `undefined` 대신 가장 가까이 가는 길). 봇은 `botPath(def, from, to)` (`engine/sim/headless.ts`, Policy 가 받은 def).
- Parcel Dash: 광장과 공원에 행인이 길 찾기(`ctx.path`)로 건물·나무·세워 둔 차를 돌아 걸어 다니고, 차가 가까이 오면 멈춰 선다 (Kenney Mini Characters 의 서기·걷기 동작).
- 3D 씬 파티클: `fx`·`emitter` 파티클이 3D 씬에서 a 엔티티 몸 가운데 높이에서 터져 아래로 떨어지고, 깊이로 가려지는 빛나는 작은 상자로 그려진다 (전에는 바닥에 납작하게). 파티클 `stretch` 로 날아가는 쪽으로 늘인다. Relay Nine 에 무기별 총알 궤적·명중 불꽃·적 탄 꼬리를 넣었다.
- 3D 광선 집기 `rayHit(from, dir, range, rows)` (engine/sim/spatial.ts): 광선이 처음 닿는 몸(collider × height 상자)과 거리·닿은 점. 1인칭으로 보는 물건 고르기·히트스캔·시야 가림에 쓴다. Relay Nine 의 사격·로봇 시야가 이것을 쓴다.
- 샘플: Relay Nine 을 레일 슈터로 바꿨다. 길은 게임이 방에서 방으로 저절로 가고 플레이어는 마우스로 겨눠 쏘기만 한다. 날아오는 적 탄과 보급품도 쏴 맞히고, 방마다 웨이브를 늘렸다.
- 오늘의 도전 (game.json `daily`, 게임 목록의 링크와 주소 `?daily`) 을 뺐다. game.json 형식 3: `npm run migrate` 가 옛 게임의 `daily` 필드를 지운다. 기록 공유 주소에는 날짜를 담지 않는다.
- 샘플 게임 루미나 라인 (Lumina Line) 을 지웠다. 엔진 쪽 바뀜(넓어지는 스프라이트 아틀라스, `healthBar` 모듈)은 그대로 남고 `healthBar` 는 Bastion Line·Inkbound 가 쓴다.
- 샘플 게임 Pebble Peaks 를 지웠다 (재미가 없어서). 3D 엔진 기능(`camera.orbit`·`terrain`·`mesh`·glTF 모델·`nav`)은 그대로 남는다.
- 3D 강체 물리: 기능 모듈 `rigid-3d` (시스템 `rigid3d`, Rapier 3D 결정론 빌드). 물리 세계 엔티티 `space3d { gx, gy, gz, friction }` 와 `body3d { kind, bounce, friction, density, turn, ball }` 엔티티가 `collider` × `height.tall` 모양대로 지형·평면 위에서 쌓이고 구르고 넘어지며, 닿기 시작하면 `hitEvent`. 스냅샷이 State 에 들어 있어 되감기·저장·리플레이에서 같은 결과다. 켠 게임만 WASM 을 싣는다.
- 차: `body3d` 에 `car { gas, steer, brake, power, top, stop, lock, grip, spring, wheel, ride }` 를 붙이면 네 바퀴로 달린다 (`car.speed`·`car.wheels` 를 읽는다).
- 빌트인 컴포넌트 `tilt { x, y, z, w }`: 입체를 쿼터니언 방향으로 그린다 (그리기 명령 `mesh` 의 `at` 은 각도 대신 쿼터니언을 담아 하나에 9칸, `MESH_STRIDE`).
- 새 샘플 Parcel Dash (3D 운전·배달, Kenney Car Kit·City Kit).
- 의존 패키지 `@dimforge/rapier3d-deterministic-compat` (Apache-2.0), `modules/rigid-3d` 만 쓴다 (`MODULE_PACKAGES`).
- `rigid`: 핀 이음 `pin` 컴포넌트 (그 자리의 두 body 를 경첩으로 잇는다: 시소·뚜껑문·줄·도개교), `body.drag`(공기 저항)·`body.solid`(false 면 부딪히지 않는다).
- Soft Landing 을 물리 장치 중심으로 다시 설계: 스테이지 8개 (받침 빼기·줄 끊기·뚜껑문·도미노·얼음과 고무·도개교·유리 다리·폭약).
- 강체 물리: 기능 모듈 `rigid` (Rapier 2D 결정론 빌드). 물리 세계 엔티티 `space { gx, gy }` 와 `body { kind, angle, spin, bounce, friction, density, turn }` 엔티티가 collider 모양대로 쌓이고 구르고 튕기며, 닿기 시작하면 `hitEvent`. 물리 세계 스냅샷이 State 에 들어 있어 되감기·저장·리플레이에서 같은 결과다. 켠 게임만 WASM 을 싣는다.
- 게임 번들이 ES 모듈(`<script type="module">`)이 됐다 (WASM 을 올리는 최상위 await 때문).
- 새 샘플 Soft Landing (물리 퍼즐, Kenney Physics Assets).
- 첫 런타임 의존 패키지 `@dimforge/rapier2d-deterministic-compat` (Apache-2.0). `npm run deps` 는 `modules/rigid` 가 이 패키지를 쓰는 것만 허용한다 (`MODULE_PACKAGES`).
- Arona Run 첫 코스 끝에 줄 구덩이: 고리로 뛰어오르면 빌트인 `tether` 줄을 잡고 흔들려 건넌다 (매달린 동안 점프를 누르면 놓을 때 높이 튄다). 2D 줄 쓰는 예.
- 기능 모듈 `jump` 에 `skipIf`(숫자 필드 > 0 이면 그 엔티티는 뛰지도 낮추지도 않는다): Arona Run 이 줄에 매달린 동안 점프를 막는다.
- game.json `save.from`: 게임 id 를 바꿨을 때 옛 id 들을 적으면 브라우저가 처음 열 때 새 id 에 없는 저장(변수·진행 슬롯·키 설정)을 옛 id 에서 옮겨 온다.
- 씬마다 `mouseLook`·`pointer` 를 덮어쓴다: 1인칭 게임의 메뉴·키패드 씬은 `"mouseLook": false, "pointer": true` 로 잠근 마우스를 풀고 커서로 버튼을 누른다.
- 화면 전환: `transitionOn` (이벤트 타입 → 전환, 죽음·되살아남·스테이지 클리어처럼 씬 없이 덮었다 연다. iris 는 이벤트 자리로 닫힘), 새 종류 `pixelate`·`dissolve`.
- 후처리 `post`: 색 보정 `grade`(saturation·contrast·brightness·tint), `pixelate`, CRT 휘어짐 `curve`, 이벤트 화면 번쩍임 `flash`(color·strength·desaturate·seconds). 씬마다 `post` 를 바꿀 수 있다 (`{}` = 끔). 2D·3D 모두 마지막 화면에 걸린다.
- 그리기 명령 `post` (렌더러가 프레임마다 후처리 값을 읽는다).
- `screenRay(def, game, point)` (`engine/sim/spatial.ts`): 3D 씬(camera.orbit)에서 화면 점(포인터 px)을 지나는 눈 광선. 바닥 평면과 만나는 점으로 마우스가 가리킨 칸을 고른다 (예: `games/loop-land`).
- `light.shadow {range, strength}` (3D): 바라보는 점 둘레 range 네모 안의 입체·모델·지형이 빛 반대쪽으로 그림자를 드리운다 (그림자 지도 2048², 3×3 부드러운 가장자리).
- 기록 공유 (game.json `share`): 판이 끝나면 "기록 공유" 버튼이 뜬다. 그 판의 시드·저장값·입력을 담은 주소(`#replay=…`)를 연 사람은 같은 판을 그대로 다시 보고 (결정론), "직접 하기" 로 바로 한다. 게임이 그 뒤로 바뀌어 끝이 다르면 알려 준다. `__engine.shareLink()`·`watching()`. Neon Rush·Arona Run·잉크바운드에 넣었다.
- 최고 기록 고스트 (game.json `ghost`): 씬 시작부터 `finish` 이벤트까지 가장 빨리 간 판의 `tag` 엔티티를 씬마다 이 브라우저에 남겨, 다음 판에 반투명한 하늘색으로 함께 그린다 (보이기만, 시뮬레이션·해시는 그대로). Neon Rush(결승선)·Arona Run(골)에 넣었다.
- 오늘의 도전 (game.json `daily`): 게임 목록 카드에 "오늘의 도전" 링크가 생긴다. 주소 `?daily` 는 그날의 날짜를 시드로 써서 모두가 같은 판을 하고, 다시 해도 같은 시드다. 잉크바운드에 넣었다.
- shoot 모듈 `sweep`: 버튼 사격을 누르고 있는 동안 조준이 바뀌면 한 발마다 sweep 도씩 돌아 탄이 부채꼴로 쓸려 나간다.
- shoot 모듈 `windupTicks`·`windupEvent`: 자동 사격이 쏠 차례에 예고 이벤트를 내고 windupTicks 틱 뒤에 쏜다 (공격 예고, 그때 조건이 사라졌으면 안 쏜다).
부딪히는 파티클: 파티클에 `solid: true` (튕김 `bounce`) 를 주면 조각이 solid 타일·바닥·지형·강체(`rigid`·`rigid-3d`)에 부딪혀 튀고, 구르다 멈춘 채 사라진다. 브라우저에서만 도는 연출 물리라 State·해시·리플레이와 무관하고 스냅샷 비용이 없다. Iron Rumble 의 탄 파편·잔해·전차 고철, Neon Rush 의 충돌 파편이 쓴다.
- 게임 중에 `ctx.spawn` 으로 만든 엔티티의 애니메이션 그림이 태어난 틱부터 재생된다 (전에는 씬 첫 틱부터 세어, 한 번만 도는 베기·연기 효과가 마지막 칸으로만 보였다).
- 기능 모듈 `spawner`: 스포너가 늘 자기 상자(collider w·h) 안 무작위 자리에 만든다 (상자가 0 이면 그 자리 그대로). 월드 위쪽에 뿌리던 기본 동작과 `atSelf` 필드를 지웠다 (위에서 쏟아지게 하려면 월드 폭의 스포너를 위쪽 밖에 둔다). `schemaVersion` 4: 마이그레이션이 `atSelf` 스포너는 상자 0 으로, 옛 위쪽 스포너는 월드 폭 상자를 월드 위쪽에 둔다 (타일맵 마커 스포너는 옮기지 못한다).
- 큰 맵 스트리밍(`stream.show`): 그리기만 하는 먼 칸들을 칸마다가 아니라 같은 아키타입끼리 테이블 하나로 합쳐 그린다 (보이는 칸 묶음이 바뀔 때만 다시 합친다). 화면·해시는 그대로이고 Hookwing 그리기 목록 시간이 프레임당 평균 5.7→2.9ms, 느린 1% 14.8→6.5ms 로 줄었다.
월드 스트리밍에 `stream.show` (그 거리 안의 올리지 않은 칸을 처음 배치 그대로 그리기만 한다: 시뮬레이션 LOD) 와 `stream.always` (그 컴포넌트를 가진 처음 배치는 늘 올려 둔다: 물리 세계, 규칙이 멀리서도 찾는 것) 를 더했다.
새 샘플 게임 Sunday Cab (약 1km² 도시를 택시로 달리는 오픈월드 운전, 월드 스트리밍 쇼케이스). 기능 모듈 `crash` (닿은 이벤트에서 빠르게 달리던 엔티티만 골라 부딪힘 이벤트)·`stroll` (행인이 자리 사이를 길 찾기로 걷고 차 앞에서 멈춘다, 전용 컴포넌트 `walker`), `chase` (달리는 엔티티의 뒤를 따라가는 3D 카메라: 보는 쪽·시야각 변수와 rig 엔티티를 움직인다), `rigid-3d` 모듈의 시스템 `upright` (뒤집힌 차 세우기, 전용 컴포넌트 `stuck`) 를 더했다: Neon Rush 의 게임 시스템이던 것을 두 번째 게임이 쓰게 되어 올렸다. 게임 태그 어휘에 "오픈 월드"·"운전". `entitiesWith` 는 그 컴포넌트가 있는 테이블만 읽는다 (결과는 같다).
- 터치 `dpad` 를 한 덩어리 십자 키패드 모양으로 다시 그렸다 (눌린 팔만 밝아진다). Charmbound 는 조이스틱 대신 십자 키패드를 쓴다.
- 터치 조작에 `touch.leftButtons` 를 더했다: 이동 조작이 없을 때(`move: "none"`) 왼쪽 아래에 둘 버튼 (오른쪽 버튼 배치의 거울). Arona Run 은 점프를 왼쪽, 미끄러지기를 오른쪽에 둔다.
- 터치로 시점 돌리기(mouseLook)를 다듬었다: 화면 크기에 맞춰 마우스 px 로 환산해 (짧은 변을 천천히 끝까지 끌면 700px) 폰에서 덜 둔하고, 빨리 휙 끌면 최대 1.6배 더 돌며, 틱마다 고르게 나눠 덜컹이지 않고, 탭과 끌기를 가르는 처음 8px 에서 시점이 튀지 않는다.
- 터치 조이스틱 모양을 게임마다 고른다: game.json `touch.stick` 이 `"floating"`(왼쪽 아래 아무 데나 대면 그 자리에 생기고 끌면 따라온다, 기본) 또는 `"fixed"`(늘 같은 자리). 좌우만 움직이는 게임용 `touch.move: "sides"`(아래 양쪽 모퉁이의 왼쪽·오른쪽 버튼)도 생겼다. 조작감도 손봤다: 끝까지 미는 거리를 늘리고, 아날로그 데드존을 줄이고, 방향 경계에서 떨리지 않게 했다.
- Hookwing 에 교통이 생겼다: 차가 60대까지 도로의 오른쪽 차로를 달리고, 갈림길에서 길을 골라 한 대씩 지나가고, 사람과 앞차 앞에서 선다 (게임 규칙 `traffic`).
- 마우스 커서: game.json `cursor { sprite, over }` (씬마다 덮어씀) 가 브라우저 화살표 대신 그림을 포인터 자리에 화면 맨 위로 그린다. 포인터가 `over` 에 적은 컴포넌트를 가진 엔티티 위면 그 그림으로 바뀌고 (예: 버튼·카드 위 손 모양), 그림의 `anchor` 가 포인터 끝이다. 터치·마우스 잠금 중에는 그리지 않는다. 렌더 전용이라 시뮬레이션·해시와 무관. Bastion Line 에 쓴다.
- 버튼 hover·설명 상자: `focus` 에 `tap` 이 있는 게임은 마우스가 새로 올라선 버튼으로 포커스가 옮겨진다 (고르지는 않는다). 버튼·슬라이더 위젯에 `tip` 을 적으면 포커스된 동안 그 옆에 설명 상자(키트 `ui_tip`, 빌트인 `tooltip`, 크기 `ui.tip`)가 뜬다. Last Lantern 멈춤 메뉴에 쓴다.
- 목록 상자: game.json `widgets` 의 `list` (키트 `ui_list`, 빌트인 컴포넌트·시스템 `list`) 가 게임이 만든 칸(`parent.id` 가 상자인 엔티티)을 `cols` 칸씩 늘어놓고, 휠 액션(`scrollUp`·`scrollDown`)과 방향 키 포커스를 따라 한 줄씩 넘긴다. 상자 밖으로 넘어간 칸은 그리지 않고 탭도 받지 않는다. Inkbound 덱 보기가 이것으로 옮겨졌다.
- `view.expand`: 휴대폰 세로·가로처럼 창 비율이 view 와 다르면 검은 띠 대신 view 둘레의 월드·배경을 더 그린다 (2D, 보이기만). HUD 는 가까운 화면 가장자리에 붙는다. Soft Landing 이 켠다.
- `ctx.flow(from, to)`: 흐름장 길 찾기. `nav` 의 칸마다 목표까지 거리를 한 번 구해 두고 엔티티는 지금 향할 쪽만 읽는다 (목표가 곧장 보이면 똑바로). 한 목표로 가는 수천 엔티티가 함께 써서 `ctx.path` 를 엔티티마다 부르지 않아도 된다.
- 빌트인 `separate`: 겹친 엔티티를 서로 밀어낸다 (`strength`, 무게 `mass`, `walk` 면 `nav` 의 걸을 수 있는 칸 안에 머문다).
- `nearGrid`·`forEachNear` (`engine/sim/spatial.ts`): 열 배열에서 바로 읽는 둘레 찾기 격자 (수천 엔티티가 틱마다 이웃을 찾을 때).
- 파티클 상한이 기기에 맞춰 스스로 오르내린다 (4000 에서 시작, 1000~16000). 2D 씬에서 화면 밖 멀리서 난 이벤트는 파티클을 내지 않고, 짧은 틈에 겹친 같은 효과음은 한 번만 낸다.
- 새 샘플 Warhost (`games/warhost`): 수백 명씩 묶인 부대를 이끌어 해골 군세와 맞붙는 실시간 전술 전투.
월드 스트리밍: 씬 `stream { cell, range }` 를 적으면 처음 배치(initial·타일맵 프리팹) 중 `camera.follow` 엔티티 둘레 칸의 것만 State 에 올린다. 멀어진 것은 내리고 다시 가면 정의에서 새로 만든다 (게임이 지운 것은 다시 생기지 않는다). 올린 엔티티는 빌트인 컴포넌트 `streamed` 를 갖는다. 진행 저장 형식이 2 로 올랐다 (옛 저장은 그대로 읽힌다. 저장을 쓰는 씬에 `stream` 을 새로 적으면 그 씬의 옛 저장은 빈 슬롯이 된다).
- 엔진 수학 `wrapAngle(deg)`: 각도를 -180 초과 180 이하로 접는다 (두 방향의 차이는 `wrapAngle(b - a)`). 모듈·게임이 손으로 짜던 각도 접기를 옮겼다.
- 기능 모듈 `chase` 파라미터 `speed`: 속력으로 읽을 숫자 필드 (예: `car.speed`). 전에는 `car.speed` 를 이름으로 읽었다 (Neon Rush 는 `speed: "car.speed"` 를 적는다).

## 1.16.0
- 2D 카메라 손맛 (game.json·씬 `camera`): `deadzone`(화면 가운데 상자 안에서는 서 있다), `speed`(따라가는 빠르기, 숫자나 숫자 vars 이름), `lookdown`(떨어질 때 아래를 더), `offset`, `rooms`(따라가는 엔티티가 든 방 안에만 머문다), `fit`(follow 엔티티 여럿을 모두 보이게 줌을 줄이고, 다 못 담으면 번호가 가장 작은 엔티티를 화면 안에), `focus`(문자열 변수로 따라갈 컴포넌트를 바꾼다, 3D 도).
- 2D 카메라는 follow 컴포넌트를 가진 엔티티 모두를 감싼 가운데를 따라간다 (하나면 전과 같다).
- 샘플: Arona Run 보스 등장 연출(focus·speed), Gloomspire 대회랑 층별 방과 아래 보기, Ember Crypt 보스전에서 주인공과 보스를 함께 잡는 줌.
- 계속 나오는 파티클: 빌트인 `emitter { particles, rate, x, y, w, h }` 를 가진 엔티티가 제 자리의 상자 안에서 그 파티클을 1초에 `rate` 개씩 낸다 (불씨·연기·꼬리·비). 파티클 `count` 는 `fx` 로 터뜨릴 때만 필수. 예: Ember Crypt 횃불·차원문·화염구.
- game.json `tags`: 게임 목록 카드에 보이는 플레이어용 태그 3~6개 (스팀 태그처럼 장르·시점·그림체·분위기·길이·인원). 공용 어휘(`engine/sim/game-tags.ts`)에서만 고른다. 게임 목록 카드는 엔진 기능 대신 이 태그를 보여 주고, 엔진 기능 목록은 llms.txt 로 옮겼다. 적지 않은 게임은 그대로 돈다.
- 성능: 3D 그리기 목록이 같은 입체를 `mesh` 명령 하나에 모은다 (입체 5만 개의 그리기 목록 만들기 17 → 7ms, 프레임마다 만들던 객체 5만 개가 없어진다). 게임 쪽에서 바꿀 것은 없다.
- `shoot` 의 `downAction`·`diagonalDown`·`downSkipIf`: `upAction`·`diagonalUp`·`upSkipIf` 와 같은 방식으로 아래 (둘 다 누르면 위가 먼저). 예: 공중에서만 아래로 쏘기는 `downSkipIf` 에 땅에서 숙인 필드.
- Iron Rumble: 공중 4방향 조준 자세와 아래로 쏘기, 탑승 전차.
- `npm run sim -- <game> --profile`: 시스템마다 걸린 시간을 틱당 ms 표로 낸다 (엔진 몫·그리기 목록 포함, 결과·해시는 그대로).
- 스프라이트 색 바꾸기와 번쩍임: `look` 에 `tint`(색)·`mix`(0~1) 로 그림 색을 그만큼 그 색으로 바꾼다 (모양·투명도는 그대로). 빌트인 `flash { ticks, color }` 는 ticks > 0 동안 한 색 실루엣 (맞았을 때 하얗게). 그리기 명령 rect·circle·line·tri·sprite 에 `tint`·`mix`. 예: Ember Crypt 적 피격.

## 1.15.0
- 변경 조각: PR 은 버전·CHANGELOG.md 를 고치지 않고 `changes/<이름>.md` (첫 줄 major·minor·patch, 다음 줄부터 변경 로그 글)를 더한다. release PR 의 `npm run release` 가 가장 큰 단계로 버전을 올리고 CHANGELOG.md 에 항목을 넣은 뒤 조각을 지운다. `npm run api` 는 버전 대신 이 PR 의 조각 단계를 본다.
- `api.lock.json` 에서 `version` 을 뺐다 (표면 이름만).

## 1.14.0
마우스 휠 입력과 그림자 없는 글. 덱빌딩 샘플 잉크바운드. 옛 게임은 그대로 돈다.
- 액션 `mouse` 에 `wheelUp`·`wheelDown`: 휠 한 칸마다 한 번 새로 눌린다 (칸 사이에 빈 틱, 트랙패드도 칸으로 나눈다. 목록 넘기기).
- 빌트인 컴포넌트 `label.shadow`·HUD `text` 의 `shadow`: `false` 면 글 그림자를 끈다 (밝은 바탕의 어두운 글).

## 1.13.0
2D 어둠과 빛.
- game.json·씬 `dark` (색): 월드 층에 곱하는 어둠. HUD 는 그대로.
- 빌트인 컴포넌트 `glow` (`r`·`color`): 어두운 씬에서 엔티티 둘레를 밝히는 빛. `unlit`: 어둠 위에 그리는 엔티티 (키트 프리팹 `ui_*` 은 모두 가진다). 그리기 명령 `shade` (어둠 색 + 빛 목록)를 렌더러가 빛 지도로 그려 화면에 곱한다.

슬라이더: 숫자 변수를 바꾸는 UI.
- 빌트인 컴포넌트 `slider` (`var`·`min`·`max`·`step`·`fill`·`pad`·`held`, `button` 과 함께): `focus` 가 포커스된 슬라이더에서 left/right·누르기·끌기로 숫자 변수를 바꾸고, 값만큼 채워 그린다. 값이 바뀌면 `button.emit` 이벤트.
- game.json `ui.slider` (`fill`·`pad`): 슬라이더 채움 색과 여백.
- 키트 프리팹 `ui_slider`, 위젯 `{ "slider": { "var", "text", "min", "max", "step", "emit", "w" }, "x", "y" }`.

## 1.12.0
엔티티끼리 막는 충돌. 적지 않은 게임은 그대로 돈다.
- `moveAndCollide` 의 `obstacles`: 그 컴포넌트를 가진 엔티티가 solid 타일처럼 사방에서 막는다 (위에 서기·실려 가기, 움직이는 벽이 밀어내기, `tag` 와 같은 컴포넌트면 서로 막기). 누가 누구에게 막히는지는 줄마다 고른다.
- `moveAndCollide` 의 `pushables`·`pushAxes`: `tag` 엔티티가 밀 수 있는 막는 엔티티 (상자). 타일·다른 막는 엔티티에 닿으면 미는 쪽도 멈춘다. `pushAxes: "x"` 면 옆으로만 민다.
- 빌트인 컴포넌트 `pass` (`ticks`): 그동안은 막는 엔티티에 막히지도 막지도 않는다 (돌진·구르기).

## 1.11.0
- game.json `drawOrder: "y"`: 같은 프리팹 z 안에서 발 자리(pos.y + h/2)가 위쪽인 엔티티부터 그린다 (아래쪽이 앞을 가린다).

## 1.10.0
타일맵 여러 층·오토타일·애니메이션 타일. 옛 게임은 그대로 돈다.
- game.json `tilemap.layers` (`rows`·`z`·`parallax`): 그림만 그리는 타일 층. `z` < 0 은 본 층 뒤, 0 이상은 엔티티와 z 로 섞이는 전경. 충돌·마커는 지금처럼 본 층 `rows` 만.
- game.json `tilemap.legend.*.autotile` (`join`·`rules[].if`·`rules[].sprite`): 이웃 4칸·8칸 모양으로 그림을 고른다.
- 타일 `sprite` 에 애니메이션 이름을 쓸 수 있다 (그 씬의 시계로 돈다).
- Tiled 가져오기: 사용자 속성 `z` 가 있는 타일 층은 `layers` 한 층 (parallaxx → `parallax`). Tiled 타일 애니메이션은 이유와 함께 오류.

## 1.9.0
진행 저장: 판 전체(엔티티·깔린 씬·vars)를 슬롯에 저장하고 불러온다. 슬롯을 쓰지 않는 게임은 그대로 돈다.
- game.json `save.slots`(슬롯 수)·`save.version`(올리면 옛 저장을 빈 슬롯으로 본다).
- `ctx.save(슬롯)`: 이번 틱이 끝난 판(씬 전환도 끝난 뒤)을 슬롯에 담는다. `ctx.load(슬롯)`: 그 판으로 바꿔 이어 간다 (`save.vars` 변수는 지금 값이 남는다).
- `state.saves`(`ctx.game.saves`): 슬롯마다 저장된 판의 vars 사본, 빈 슬롯은 null. 고정 이벤트 `save`·`load`·`loaded`(불러온 판의 첫 틱에 시스템이 읽는다).
- 저장 데이터는 형식 버전(`SAVE_FORMAT`)을 갖고, 읽을 때 지금 게임 정의에 맞춘다 (없어진 컴포넌트·필드·변수는 버리고 새것은 기본값, `engine/sim/save.ts`). 브라우저는 localStorage, 헤드리스·시나리오 테스트는 그 판 안의 메모리 저장소를 쓴다.
- 브라우저에서 불러온 판은 시작 상태를 가진 새 판으로 기록된다 (리플레이 재현). 플레이 기록의 판에 시작할 때의 슬롯 요약 `slots` 가 더해졌다.
- `runHeadless` 의 `ticks` 는 돌린 틱 수다 (진행 저장을 불러오면 `state.tick` 은 저장한 때로 돌아간다).
- Ember Crypt: 타이틀의 이어하기, Esc 쉼터의 저장하기·불러오기.

## 1.8.0
오디오 파일 재생. 옛 게임은 그대로 돈다 (신스 소리·음표 곡은 그대로).
- 게임 폴더 `audio/<이름>.ogg·mp3·wav`: 조립이 game.json `audio` (생성물, data URI) 에 넣어 단일 HTML 에 들어간다.
- `sounds.<이름>` 에 파일 효과음 `{ file, volume? }`, `music.<이름>` 에 파일 곡 `{ file, bpm?, offset?, loop?, loopStart?, loopEnd?, volume? }` (반복 구간은 이음매 없이).
- game.json `musicVolume`·`sfxVolume`: 음악·효과음만의 소리 크기 vars 이름 (`volume` 과 곱한다).
- `ctx.music` (음악 시계): bgm 이 바뀐 틱부터 센 `seconds`, bpm 이 있으면 `beat`·`onBeat(every)`. 틱으로 세므로 결정론적이고, 브라우저가 파일 곡의 재생 위치를 이 시계에 맞춘다. 상태에 `music` (곡 이름·시작 틱) 이 생겨 음악이 있는 게임의 상태 해시가 바뀐다.
- `shoot` 에 `everyBeats` (곡 박자마다 자동 사격, `everyTicks` 대신).

## 1.7.0
새 샘플 Gloomspire (고딕 메트로배니아, Gothicvania CC0 에셋).
- 기능 모듈 `dash`: dash 액션으로 바라보는 쪽으로 잠깐 내달린다 (공중은 착지 전 한 번, 잔상·onlyIf/skipIf). Iron Rumble 의 게임 시스템을 모듈로 올렸다.
- `jump.airJumps`: 엔티티의 숫자 필드 값만큼 공중에서 더 뛴다 (이단 점프 능력).

## 1.6.0
9분할 그림: 패널·버튼 그림 하나로 어느 크기든.
- game.json `sprites.*.slice` `[왼, 위, 오른, 아래]` (PNG 조각·픽셀아트): 테두리는 그대로 두고 가운데만 늘린다. 이 그림을 쓴 엔티티는 collider 상자를 채운다.
- game.json `ui.button.sprite`·`ui.panel.sprite`: 키트 버튼·패널·대화창의 바탕 그림 (slice 그림). 색을 적은 패널 위젯은 그림 없이 색 상자다.

## 1.5.0
glTF 가져오기 (M8 셋째 단계).
- `games/<id>/models/<이름>.glb` (또는 `.gltf` 와 그 `.bin`·그림 파일): 조립이 정의의 `models` (생성물: `.glb` data URI·클립 길이·크기)로 넣는다.
- 스프라이트 `{ "model", "scale" }`: 가져온 모델을 3D 씬의 엔티티 그림으로 쓴다. 메시·재질(바탕색·바탕 텍스처)·뼈대(스킨)·모프 타깃을 읽는다.
- 애니메이션 `{ "model", "clip", "loop", "speed" }`: 모델을 glTF 에 든 클립으로 움직인다 (뼈대 애니메이션·모프). 그리기 명령 `mesh` 에 `pose` (클립과 시간).

## 1.4.0
3D 지형과 단순 3D 충돌 (M8 둘째 단계).
- game.json `terrain` (`cell`·`heights`·`color`·`bands`·`side`, 게임·씬별): 높이맵 지형. 그림과 충돌이 같은 면을 쓴다. `null` 이 낀 칸은 땅이 없다.
- 빌트인 시스템 `move3d`: `height` 엔티티를 높이까지 움직이며 지형과 상자(`blocks`)에 부딪힌다 (서기·벽·턱·천장·내리막 붙기).
- 빌트인 시스템 `standOnTerrain`: 엔티티의 발을 땅 높이에 둔다.
- `gravity`·`jump` 에 `axis: "z"` (3D 의 위아래, `height.vz`). 빌트인 컴포넌트 `height` 에 `vz`.
- `overlap`: 둘 다 `height` 가 있으면 높이 구간도 겹쳐야 닿는다.
- 문서: 타일맵·2D 물리 설명을 `docs/rules/game-tiles.md` 로 나눴다 (3D 게임을 만들 때는 읽지 않는다).

## 1.3.0
3D 그리기 (M8 첫 단계). 2D 게임은 그대로 돈다 (깊이 버퍼·멀티샘플은 3D 그림이 있는 게임에만 붙는다).
- game.json `sprites.<이름>.solids`: 도형(상자·공·원기둥·원뿔)을 쌓아 만든 3D 그림. 엔티티 `sprite` 로 쓴다.
- game.json `camera.orbit` (`distance`·`pitch`·`yaw`·`fov`): 있으면 그 씬을 3D 로 그린다. 값은 숫자나 숫자 vars 이름.
- game.json `light` (`from`·`ambient`·`fog`, 게임·씬별): 3D 빛과 안개.
- 빌트인 컴포넌트 `height` (`z`·`tall`): 높이는 붙인 엔티티만 갖는다. x·y 는 바닥 평면 그대로다.
- 그리기 명령 `mesh` 와 3D 카메라 계산 `orbitView`·`projectPoint`·`viewAxes` (`engine/sim/camera.ts`).
- 문서: `docs/rules/game-3d.md`, 생성 문서 `schema/systems-3d.md`·`schema/game-3d.schema.md`. 문서 예산은 작업 묶음(2D 게임·3D 게임)마다 3만 토큰으로 잰다.

## 1.2.0
온라인 멀티플레이 (M7). 게임 코드는 그대로이고 game.json 에 한 줄을 적으면 켜진다.
- game.json `online`: 이 이벤트가 나면 브라우저가 온라인 방 화면을 띄우고 두 기기를 WebRTC 로 직접 잇는다 (초대 코드·응답 코드, 공개 STUN 만 사용). 기기마다 한 플레이어.
- 넷플레이 세션: 입력 지연 + 예측 + 롤백 (rollback 0 이면 락스텝). 다시 돌린 틱의 같은 이벤트는 다시 내지 않는다.
- `__engine.online()`: 온라인 판의 상태 (내 번호·틱·확정 해시).
- `npm run smoke:online`: 브라우저 두 쪽을 이어 같은 State 인지 확인한다.

## 1.1.0
여러 플레이어 (M7 첫 단계). 플레이어가 하나인 게임은 그대로 돈다.
- game.json `players` (`count`·`vars`·`keys`)와 씬의 `players.vars`: 입력이 플레이어마다 따로 들어온다 (2번부터 토큰 앞에 `2:`).
- `ctx.player(n)`: 한 플레이어의 입력. `ctx.input`·`pressed`·`released` 는 누구든 누른 것이다.
- 빌트인 컴포넌트 `pawn`: 조작 모듈(`inputMove`·`jump`·`followPointer`·`shoot`)이 그 플레이어의 입력만 듣는다.
- 플레이어별 값 `state.players[n - 1].vars`: 게임 코드는 `playerVars(ctx.game, n)`, 글·HUD 는 `{p1.score}`.

## 1.0.0
첫 안정 버전. 여기부터 공개 API(`api.lock.json`)와 game.json 형식(`schemaVersion` 1)에 위 규칙을 지킨다. 공개 이름은 0.1.0 의 끝과 같다.

## 0.1.0
1.0 전의 개발 버전. 형식이 바뀌면 같은 PR 에서 저장소의 모든 게임을 옮겼고, 호환을 약속하지 않았다.
- game.json 형식 버전 `schemaVersion` (지금 1)과 `npm run migrate`.
- 공개 API 표면 잠금 `api.lock.json` 과 `npm run api`.
- 기능 모듈 `language`: 이벤트마다 화면 글을 다음 언어로 바꾼다.
- 사람 플레이 기록 수집 (동의한 사람의 입력 리플레이만): `npm run records:get`, 수집 서버 `tools/records-worker.ts`.
