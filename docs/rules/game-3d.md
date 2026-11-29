# game.json 3D 기능

> 3D 씬(입체 그림·3D 카메라·빛·높이)을 쓸 때 읽는다. 필드는 `schema/game-3d.schema.md`, 3D 시스템·컴포넌트는 `schema/systems-3d.md` (생성물). 폴더 구조·새 게임은 [game.md](game.md), 씬·UI 는 [game-flow.md](game-flow.md), 핵심 원칙은 [AGENTS.md](../../AGENTS.md). 2D 게임만 만들 때는 이 문서를 읽지 않는다.

- **좌표:** 2D 의 `pos`(x·y)가 그대로 **바닥 평면**이고 높이 z 만 더한다 (위가 +). x 는 오른쪽, y 는 카메라 쪽, 단위는 2D 와 같은 월드 px. 그래서 입력·이동·충돌·겹침 같은 2D 장치와 조작 모듈([game-2d.md](game-2d.md))을 바닥 평면에서 그대로 쓴다. 각도도 2D 와 같다: 위에서 보아 시계 방향, 0 = +x.
- **높이는 선택 컴포넌트:** 빌트인 `height { z, tall }` (발 높이, 몸 높이)를 붙인 엔티티만 높이를 갖고, 없으면 바닥(z 0)이다. `pos` 는 가운데지만 `height.z` 는 발이다.
- **3D 씬 = `camera.orbit` 이 있는 씬:** `"camera": { "follow": "player", "orbit": { "distance": 640, "pitch": 38, "yaw": -90, "fov": 40 } }`. `follow` 엔티티의 가운데를 `distance` 만큼 떨어져 `pitch` 도 내려다보며 부드럽게 따라간다 (없으면 월드 가운데). `yaw` 는 보는 방향이고 기본 -90 은 2D 화면처럼 -y 쪽을 본다. `distance`·`pitch`·`yaw` 는 숫자나 **숫자 vars 이름**이라 게임 시스템이 변수를 바꾸면 카메라가 돈다 (예: `games/pebble-peaks` 타이틀). 씬마다 `camera` 를 따로 적어 2D 씬과 3D 씬을 섞는다. `lookahead`·`zoom` 은 2D 카메라 전용.
- **3D 그림(입체)은 스프라이트의 한 종류:** `sprites/<이름>.json` 에 `{ "solids": [{ "shape": "box"|"ball"|"cylinder"|"cone", "size": [x, y, z], "at": [x, y, z], "turn": [x축, y축, z축], "color" }] }`. 도형을 쌓아 나무·바위·캐릭터를 만든다. `size` 는 감싼 상자 크기 (공은 타원체, 원기둥·원뿔은 z 로 선다), `at` 은 조각 가운데, `turn` 은 조각을 가운데 둘레로 돌리는 각도(도, x → y → z 축 순서). 원점은 **엔티티의 발**, 앞은 **+x** 다. 프리팹 `sprite` 로만 쓰고 (타일·HUD 아이콘·배경 층·뼈대 조각은 안 된다) 3D 씬에서만 보인다: 2D 씬에서는 그려지지 않는다 (처음 엔티티는 검증기가 막는다). `animations.frames` 에 입체를 차례로 넣으면 모양이 바뀐다 (2D 그림과 섞지 않는다).
- **모습:** `look.angle` 은 z 축 둘레로 돌리기(`faceVelocity` 가 움직이는 쪽으로 돌린다), `look.scale` 은 발 기준 배율, `look.alpha` 는 비치기. 프리팹 `color` 는 입체에 **곱하는 색**이다 (기본 `#fff` = 그대로). `tween` 은 `look.angle`·`height.z` 같은 필드를 그대로 움직이고 `blink` 도 2D 와 같다. 입체 엔티티에 붙인 `label` 등 UI 는 그리지 않는다.
- **화면 층:** 3D 씬에서 입체가 아닌 엔티티(버튼·글자·패널)와 HUD 는 카메라 없이 **화면 좌표** 그대로 입체 위에 그리고, 포인터도 화면 좌표다 (`state.camera` 의 x·y 는 0, 바라보는 점은 `camera.look`). `backdrop` 은 입체 뒤에 그린다. 타일맵 그림은 그리지 않는다.
- **빛:** `"light": { "from": [x, y, z], "ambient": 0~1, "fog": { "color", "start", "end" } }` (게임·씬별). `from` 은 빛이 오는 쪽, `ambient` 는 등진 면의 밝기, `fog` 는 카메라에서 `start` 부터 흐려져 `end` 에서 그 색이 된다. 그림자는 아직 없다.
- **그리기 계약 (엔진 코드를 고칠 때):** 3D 는 그리기 명령 `mesh` 하나다 (`engine/sim/draw.ts`). 눈과 화면에 비친 자리는 sim 이 계산하고 (`orbitView`·`projectPoint`, 결정론 수학) 렌더러(`engine/browser/render-mesh.ts`)는 깊이 버퍼로 그리기만 한다. 새 3D 그림도 `mesh` 로 낸다.
- **확인:** `npm run smoke -- <game>` 스크린샷을 직접 본다. 헤드리스·봇·리플레이는 2D 와 같다.
