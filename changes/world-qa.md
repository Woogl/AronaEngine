minor
- 월드 QA: `npm run sim -- <게임> --qa` 가 봇을 돌리며 지켜보는 엔티티(카메라 follow)가 30초 넘게 못 움직인 자리(stuck), 월드 밖으로 나간 엔티티(outside), 느린 틱(slow)을 자리와 함께 내고, 지나간 칸 지도를 그린다. stuck·outside 가 있으면 종료 코드 1.
- `runHeadless` 옵션 `onTick`: 틱마다 상태를 받는다 (QA 같은 지켜보기용).
- Bayline 순회 봇 `tour`: 도시를 16칸 격자로 나눈 들를 곳을 뱀 꼴로 차례로 몰고 간다 (`npm run sim -- bayline --bot tour --qa --seeds 1 --ticks 96000`).
