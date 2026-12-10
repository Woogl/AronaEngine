# AronaEngine — 에이전트 작업 규칙

이 저장소는 **AI가 100% 작성·검증하는** 브라우저 게임 엔진이다.

## 핵심 원칙
1. **게임 데이터는 `games/<분류>/<id>/game.json` + 항목 폴더, 규칙은 TS.** 프리팹·시스템 순서·HUD 는 game.json 에 둔다. 조정할 수치를 `with`·`vars` 에 두면 코드를 고치지 않고 밸런스를 맞출 수 있다.
2. **시뮬레이션은 결정론적이다.** 난수는 `ctx.rng`, 시간은 틱 (`npm run deps` 가 막고 대신 쓸 것을 알려 준다).
3. **State 는 JSON 직렬화·해시 가능하다.** 함수·클래스·Map/Set 을 넣지 않는다 (엔티티 `state.ecs`, 전역 값 `state.vars`).
4. **시뮬레이션과 렌더링을 분리한다.** 렌더러는 State 를 읽기만 한다.
5. **검증을 약화해서 통과시키지 않는다.** 실패하면 코드를 고친다.

## 읽을 문서
| 언제 | 문서 |
|---|---|
| 게임을 만들거나 고칠 때 | [docs/rules/game.md](docs/rules/game.md) + [docs/rules/code.md](docs/rules/code.md) |
| engine·tools 코드를 고칠 때 | [docs/rules/engine.md](docs/rules/engine.md) + [docs/rules/code.md](docs/rules/code.md) |
| PR 을 열고 머지할 때 | [docs/rules/merge.md](docs/rules/merge.md) |

그 밖(기능 쓰는 법, 시스템·필드·`ctx` 목록)은 필요할 때만 [game.md](docs/rules/game.md) 끝의 찾아보기 표에서 연다. 어디를 볼지 모르면 `npm run map`.

## 확인
바꾼 뒤 `npm run verify` 가 통과할 때까지 고친다. 규칙은 문서 대신 오류 메시지가 알려 준다. 끝에 모아 보이는 경고는 실패가 아니다: 읽어 보고 일부러 그런 것이면 둔다. 끝에 출력한 스크린샷은 직접 열어 본다.
