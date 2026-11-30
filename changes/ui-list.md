minor
- 목록 상자: game.json `widgets` 의 `list` (키트 `ui_list`, 빌트인 컴포넌트·시스템 `list`) 가 게임이 만든 칸(`parent.id` 가 상자인 엔티티)을 `cols` 칸씩 늘어놓고, 휠 액션(`scrollUp`·`scrollDown`)과 방향 키 포커스를 따라 한 줄씩 넘긴다. 상자 밖으로 넘어간 칸은 그리지 않고 탭도 받지 않는다. Inkbound 덱 보기가 이것으로 옮겨졌다.
