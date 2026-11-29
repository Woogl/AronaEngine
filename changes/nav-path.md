minor
- 길 찾기: game.json `nav` (`cell`·`radius`·`blocks`·`climb`·`step`) 를 적으면 게임 시스템이 `ctx.path(from, to)` 로 걸어갈 길을 받는다. 지형의 땅 없는 칸·가파른 비탈과 처음 배치의 상자를 몸 반지름만큼 떨어져 돌아가고, 꺾이는 점만 준다 (결정론, State 에 넣는 것 없음). 쇼케이스: Pebble Peaks 의 길잡이 반딧불.
