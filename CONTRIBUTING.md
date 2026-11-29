# 내 게임 올리기 (커뮤니티 게임)

AronaEngine 으로 만든 게임을 PR 로 올리면 검사를 거쳐 [게임 목록](https://woogl.github.io/AronaEngine/)의 **커뮤니티 게임** 칸에 올라간다. 서버나 계정 신청은 필요 없고 GitHub 계정만 있으면 된다. 게임 페이지에는 샘플 게임처럼 댓글 버튼이 붙는다.

샘플 게임(`games/`)은 엔진을 보여 주는 장르별 대표 게임이라 관리자가 직접 고른다. 커뮤니티 게임(`community/`)은 아래 규칙과 검사만 통과하면 된다.

## 순서
1. 저장소를 fork 하고 받는다. Node.js 22 가 필요하다: `npm ci`
2. 빈 템플릿으로 게임 폴더를 만든다: `npm run new -- <id> --community --title "제목" --author "만든 사람"`
   → `community/<id>/` 가 생긴다. id 는 소문자·숫자·`-` (샘플·다른 커뮤니티 게임과 겹치면 안 된다).
3. 게임을 만든다. 만드는 법은 샘플과 같다: [AGENTS.md](AGENTS.md) 와 [docs/rules/game.md](docs/rules/game.md) (AI 도구에게 맡기면 AGENTS.md 를 먼저 읽게 한다). 다른 게임 폴더는 참고만 하고 고치지 않는다.
4. 확인한다: `npm run check` 가 통과하고, `npm run smoke -- <id>` 와 `npm run dev` 로 브라우저에서 직접 해 본다.
5. PR 을 연다. 본문은 [커뮤니티 게임 PR 양식](.github/PULL_REQUEST_TEMPLATE/community.md)을 채운다 (PR 주소 끝에 `?template=community.md` 를 붙이면 양식이 채워진다).

## 규칙 (CI 가 검사한다)
- **폴더 하나:** 새 게임 PR 은 `community/<id>/` 만 고친다. 엔진·검사·다른 게임을 고쳐야 하면 따로 PR(또는 이슈)을 연다.
- **폴더 구조:** 샘플 게임과 같다 (`npm run layout`). 여기에 `CREDITS.md` 가 더 필수다.
- **game.json:** `title`·`description`(짧은 한 문장)·`author`(만든 사람, 목록 카드에 보인다)·`tags`(플레이어용 태그 3~6개, `engine/sim/game-tags.ts` 어휘에서) 필수.
- **CREDITS.md:** 그림·소리·모델 파일(`images/*.png`·`audio/`·`models/`·`thumbnail.png`)마다 한 줄:
  ```
  - images/hero.png: 직접 만듦
  - audio/theme.ogg: CC0 (Juhani Junkala, https://opengameart.org/...)
  - images/tiles.png: CC-BY 4.0 (Kenney, https://kenney.nl/...)
  ```
  쓸 수 있는 라이선스: `직접 만듦`·`CC0`·`CC-BY 3.0`·`CC-BY 4.0`·`CC-BY-SA 3.0`·`CC-BY-SA 4.0`·`OFL`·`MIT`. 가져온 에셋은 출처 주소가 필요하다. "AI 학습·생성 금지" 같은 조건이 붙은 에셋은 쓰지 않는다.
- **크기:** 파일 하나 5MB, 게임 폴더 20MB 까지.
- **코드:** 게임 코드는 샘플과 같은 규칙(결정론: `ctx.rng`·`ctx.dt`, DOM 없음, 엔진 공개 API 만 import)에 더해, 다음을 쓰지 않는다: `eval`·`Function`·`this`·`constructor`·`prototype`, 전역 객체(`window`·`self`·`top`·`parent`·`globalThis` 등), 네트워크(`fetch`·`WebSocket` 등), 페이지 이동(`location`·`open(`), 동적 `import()`. 게임 테스트는 `node:test`·`node:assert` 만 쓴다 (`npm run deps`). 이 이름과 겹치는 지역 변수는 이름을 바꾼다.
- **검사:** 조립·타입·린트·결정론·리플레이·UI 감사(게임 계약 테스트), 봇 플레이(`npm run sim`), 빌드, 실제 브라우저에서 빈 화면이 아닌지(스모크·썸네일). 샘플 게임과 같은 검사다.

## 안전
커뮤니티 게임 페이지는 게임을 **격리된 iframe**(sandbox, 사이트와 다른 출처) 안에서 띄운다. 그래서 게임 코드는 사이트 저장소(다른 게임 세이브·댓글 로그인)·바깥 페이지·팝업에 닿지 못하고, 보안 정책(CSP)이 eval 과 다른 주소로의 요청을 막는다. 대신 커뮤니티 게임의 저장(최고 점수·진행 슬롯)·키 설정은 그 탭을 닫으면 사라지고, 플레이 기록도 모으지 않는다. 게임 본체(`play/<id>.html`)를 사이트에서 바로 열면 게임을 돌리지 않고 틀로 보낸다.
위의 코드 규칙은 실수를 일찍 잡는 보조 검사다. 검사는 샌드박스가 아니라 게임 테스트·봇은 CI 에서 Node 로 실행되므로 **관리자가 코드를 읽고 직접 머지한다** (자동 머지 없음).

## 내용 기준
- 다른 게임·작품의 이름·캐릭터·그림·음악을 베끼지 않는다 (장르·기법은 자유).
- 혐오·성적·폭력이 지나친 내용, 실존 인물을 겨냥한 내용, 광고·추적·외부 링크 유도는 받지 않는다.
- 코드와 `직접 만듦` 에셋은 저장소 라이선스(MIT)로 올라간다.

## 올린 뒤
- 고치고 싶으면 같은 폴더를 고치는 PR 을 다시 연다.
- 엔진이 바뀌어 게임이 깨지면 관리자가 함께 고친다. 고치기 어렵게 깨지거나 규칙을 어기면 목록에서 내려갈 수 있다.
