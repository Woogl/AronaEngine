minor
- 엔진 수학 `wrapAngle(deg)`: 각도를 -180 초과 180 이하로 접는다 (두 방향의 차이는 `wrapAngle(b - a)`). 모듈·게임이 손으로 짜던 각도 접기를 옮겼다.
- 기능 모듈 `chase` 파라미터 `speed`: 속력으로 읽을 숫자 필드 (예: `car.speed`). 전에는 `car.speed` 를 이름으로 읽었다 (Neon Rush 는 `speed: "car.speed"` 를 적는다).
