patch
- 기능 모듈 폴더를 `modules/<이름>/` 에서 `engine/modules/<이름>/` 으로 옮겼다. 엔진 핵심(sim·browser·test)은 여전히 모듈을 import 하지 못하고, 게임은 game.json 의 `use` 로만 켠다.
