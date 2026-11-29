# 변경 로그

버전은 [semver](https://semver.org/lang/ko/) 를 따른다. 공개 API 는 `api.lock.json` 의 이름 목록이다 (`npm run api`):
ctx 멤버 · 게임이 import 하는 엔진 함수 · `__engine` · 시스템과 파라미터 · 빌트인 컴포넌트 · game.json 필드 · npm 명령.

- **major**: 공개 이름이 사라지거나 뜻이 바뀐다. game.json 형식이 바뀌면 `schemaVersion` 을 올리고 옛 게임은 `npm run migrate` 가 옮긴다.
- **minor**: 공개 이름이 생긴다 (옛 게임은 그대로 돈다).
- **patch**: 공개 이름은 그대로인 고침.

## 1.0.0
첫 안정 버전. 여기부터 공개 API(`api.lock.json`)와 game.json 형식(`schemaVersion` 1)에 위 규칙을 지킨다. 공개 이름은 0.1.0 의 끝과 같다.

## 0.1.0
1.0 전의 개발 버전. 형식이 바뀌면 같은 PR 에서 저장소의 모든 게임을 옮겼고, 호환을 약속하지 않았다.
- game.json 형식 버전 `schemaVersion` (지금 1)과 `npm run migrate`.
- 공개 API 표면 잠금 `api.lock.json` 과 `npm run api`.
- 기능 모듈 `language`: 이벤트마다 화면 글을 다음 언어로 바꾼다.
- 사람 플레이 기록 수집 (동의한 사람의 입력 리플레이만): `npm run records:get`, 수집 서버 `tools/records-worker.ts`.
