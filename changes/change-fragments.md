minor
- 변경 조각: PR 은 버전·CHANGELOG.md 를 고치지 않고 `changes/<이름>.md` (첫 줄 major·minor·patch, 다음 줄부터 변경 로그 글)를 더한다. main 에 머지되면 `npm run release` 가 가장 큰 단계로 버전을 올리고 CHANGELOG.md 에 항목을 넣은 뒤 조각을 지운다. `npm run api` 는 버전 대신 이 PR 의 조각 단계를 본다.
- `api.lock.json` 에서 `version` 을 뺐다 (표면 이름만).
