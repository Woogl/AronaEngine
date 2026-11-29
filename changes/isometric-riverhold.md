minor
아이소메트릭 2D. 게임 로직은 위에서 본 바닥 좌표 그대로다.
- game.json `camera.iso` (`cell`·`tileW`·`tileH`): 바닥 cell×cell 칸을 tileW×tileH 마름모로 그린다. 같은 z 안의 순서는 `drawOrder: "y"` 로(필수) 투영한 발 자리, 포인터(`ctx.pointer`)는 바닥 좌표로 되돌려 들어온다. tilemap 과는 아직 함께 못 쓴다.
- game.json `sprites.<이름>.anchor`: 아이소 씬에서 엔티티 pos 자리에 놓을 그림 안의 점 (기본 아래 가운데).
- `isoProject` (`engine/sim/math.ts`): 바닥 좌표 → 아이소 평면 좌표.
- 샘플: 도시 건설 `riverhold`(리버홀드, Isometric Medieval Pack CC0).
