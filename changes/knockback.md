major
- 기능 모듈 `knockback` (시스템 `knockback`·`knocked`): 맞은 엔티티를 맞힌 쪽 반대(`push` away·facing·travel)로 `speed` × 맞은 쪽 `resist` 필드 × 맞힌 쪽 `power` 필드로 밀고 `ticks` 동안 경직시킨다 (`knock.ticks`). 밀리는 속도는 `knocked` 가 조종·AI 뒤에 덮어쓰며 0 으로 고르게 준다. `axes x`(옆에서 보는 판)와 `lift`(위로 튕기기). Gloomspire(주인공·적)·Last Lantern(적)이 각자 짜던 밀려남·경직을 옮겼다.
- 기능 모듈 `hurt` 의 `knockback`(위로만 튕기기)을 지웠다: `knockback` 모듈의 `on` 에 hurt 의 `event` 를 적고 `lift` 를 준다 (`speed` 0 이면 밀지 않고 튕기기만). game.json `schemaVersion` 5: `npm run migrate` 가 옛 `hurt` 의 `knockback` 을 그렇게 옮긴다.
