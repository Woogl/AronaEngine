minor
- 3D 강체 물리: 기능 모듈 `rigid-3d` (시스템 `rigid3d`, Rapier 3D 결정론 빌드). 물리 세계 엔티티 `space3d { gx, gy, gz, friction }` 와 `body3d { kind, bounce, friction, density, turn, ball }` 엔티티가 `collider` × `height.tall` 모양대로 지형·평면 위에서 쌓이고 구르고 넘어지며, 닿기 시작하면 `hitEvent`. 스냅샷이 State 에 들어 있어 되감기·저장·리플레이에서 같은 결과다. 켠 게임만 WASM 을 싣는다.
- 차: `body3d` 에 `car { gas, steer, brake, power, top, stop, lock, grip, spring, wheel, ride }` 를 붙이면 네 바퀴로 달린다 (`car.speed`·`car.wheels` 를 읽는다).
- 빌트인 컴포넌트 `tilt { x, y, z, w }`: 입체를 쿼터니언 방향으로 그린다 (그리기 명령 `mesh` 의 `at` 은 각도 대신 쿼터니언을 담아 하나에 9칸, `MESH_STRIDE`).
- 새 샘플 Parcel Dash (3D 운전·배달, Kenney Car Kit·City Kit).
- 의존 패키지 `@dimforge/rapier3d-deterministic-compat` (Apache-2.0), `modules/rigid-3d` 만 쓴다 (`MODULE_PACKAGES`).
