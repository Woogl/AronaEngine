minor
- 커뮤니티 게임: 다른 사람이 `community/<id>/` 에 게임을 넣어 PR 로 올리면 게임 목록의 "커뮤니티 게임" 칸에 오른다 (CONTRIBUTING.md). `npm run new -- <id> --community --author "이름"`, 검사 `npm run community` (만든 사람·태그·에셋 출처·크기·PR 범위), 커뮤니티 코드는 동적 코드·전역 객체·네트워크 이름을 쓰지 않는다 (`npm run deps`).
- game.json `author`: 만든 사람 (커뮤니티 게임 카드에 보인다).
- 커뮤니티 게임은 격리된 iframe(sandbox, `dist/play/<id>.html`) 안에서 돈다: 사이트 저장소·바깥 페이지·팝업에 닿지 못한다 (저장은 그 탭에서만 유지).
- 게임 페이지에 콘텐츠 보안 정책(CSP): 빌드가 넣은 스크립트와 댓글 위젯만 돌고, 바깥 주소로 요청을 보내지 못한다.
