minor
- 강체 물리: 기능 모듈 `rigid` (Rapier 2D 결정론 빌드). 물리 세계 엔티티 `space { gx, gy }` 와 `body { kind, angle, spin, bounce, friction, density, turn }` 엔티티가 collider 모양대로 쌓이고 구르고 튕기며, 닿기 시작하면 `hitEvent`. 물리 세계 스냅샷이 State 에 들어 있어 되감기·저장·리플레이에서 같은 결과다. 켠 게임만 WASM 을 싣는다.
- 게임 번들이 ES 모듈(`<script type="module">`)이 됐다 (WASM 을 올리는 최상위 await 때문).
- 새 샘플 Soft Landing (물리 퍼즐, Kenney Physics Assets).
- 첫 런타임 의존 패키지 `@dimforge/rapier2d-deterministic-compat` (Apache-2.0). `npm run deps` 는 `modules/rigid` 가 이 패키지를 쓰는 것만 허용한다 (`MODULE_PACKAGES`).
