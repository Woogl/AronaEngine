# 내 게임 올리기

AronaEngine 으로 만든 게임을 올리면 [게임 목록](https://woogl.github.io/AronaEngine/)의 **커뮤니티 게임** 칸에 실린다. GitHub 계정과 Node.js 22 가 필요하다.

## 올리는 법
1. 이 저장소를 fork 하고 받은 폴더에서 `npm ci`
2. 게임 폴더 만들기: `npm run new -- <id> --community --title "제목" --author "내 이름"`
   (`<id>` 는 영어 소문자·숫자·`-`, 예: `star-hop`)
   `game.json` 의 제목(`title`)은 40자 이하, 설명(`description`)은 120자 이하의 짧은 한 문장, 태그(`tags`)는 [태그 목록](engine/sim/game-tags.ts)에서 3~6개
3. `community/<id>/` 안에서 게임을 만든다. 만드는 법은 [AGENTS.md](AGENTS.md) (AI 에게 맡기면 이 파일부터 읽게 한다)
4. `npm run check` 가 통과하는지 보고, `npm run dev` 로 직접 해 본다 (막히면 오류 메시지대로 고친다)
5. PR 을 연다 (PR 주소 끝에 `?template=community.md` 를 붙이면 확인 목록이 채워진다). 관리자가 확인하고 올린다

## 지킬 것
- `community/<id>/` 폴더 하나만 고친다
- 그림·소리·모델 파일과 `thumbnail.png` 마다 `CREDITS.md` 에 한 줄씩 적는다 (직접 만든 것도). 가져온 것은 출처 주소도:
  ```
  - images/hero.png: 직접 만듦
  - audio/theme.ogg: CC0 (Juhani Junkala, https://opengameart.org/...)
  ```
  라이선스는 이 중 하나를 그대로 쓴다: `직접 만듦` `CC0` `CC-BY 3.0` `CC-BY 4.0` `CC-BY-SA 3.0` `CC-BY-SA 4.0` `OFL` `MIT`
- 다른 게임·작품의 이름·캐릭터·그림·음악을 베끼지 않는다. 혐오·성적인 내용·광고는 받지 않는다
- 파일 하나 5MB, 게임 전체 20MB 까지

## 알아 둘 것
- 커뮤니티 게임의 저장(최고 점수·진행)은 탭을 닫으면 사라진다
- 올린 코드와 직접 만든 에셋은 MIT 라이선스로 공개된다
- 고치고 싶으면 같은 폴더를 고치는 PR 을 다시 연다
- 궁금한 점은 [이슈](https://github.com/Woogl/AronaEngine/issues)로 묻는다
