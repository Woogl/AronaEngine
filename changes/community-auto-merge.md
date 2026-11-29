minor
- 커뮤니티 게임 PR 자동 머지: 자기 `community/<id>/` 폴더만 고치고, author 가 PR 을 연 사람(있던 게임은 처음 올린 사람)이며 CI 가 성공하면 `community-merge.yml` 이 머지하고 배포한다.
- 커뮤니티 게임 저장: 격리 틀이 최고 점수·진행 슬롯·키 설정을 그 게임 칸에만 사이트 저장소에 대신 둔다 (탭을 닫아도 남는다).
- 게시자: 커뮤니티 게임 game.json `author` 는 올린 사람의 GitHub 아이디. 게임 목록 카드와 게임 페이지 위 띠에 `@아이디` 로 보인다. `npm run new -- <id> --community --author <GitHub 아이디>`.
- 배포: 사이트 페이지는 게임 코드를 실행하지 않는 단계가 빌드한다 (`npm run build` 는 게임 코드를 import 하지 않는다).
