minor
- `npm run verify [-- <id>]`: 검사 전체(`check`) + 바뀐 게임 브라우저 스모크 + 열어 볼 스크린샷 목록을 한 번에.
- 개발 서버(`npm run dev`)는 열린 페이지가 없으면 늘 스스로 꺼진다 (`ARONA_EXIT_WHEN_CLOSED` 없앰). 켠 뒤 10분 동안 페이지가 안 열려도 꺼진다.
- 브라우저 스모크: `right` 액션이 있는데 시작 화면을 지난 뒤 `player` 엔티티가 없으면 실패한다.
