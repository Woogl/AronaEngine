# game.json 3D 기능

> 3D 씬을 쓸 때만 읽는다. 필드는 `schema/game-3d.schema.md`, 3D 시스템·컴포넌트는 `schema/systems-3d.md` (생성물). 폴더 구조는 [game.md](game.md), 씬·UI 는 [game-flow.md](game-flow.md).

- **좌표:** 2D 의 `pos`(x·y)가 그대로 **바닥 평면**이고 높이 z 만 더한다 (위가 +, y 는 카메라 쪽, 단위는 월드 px). 그래서 입력·이동·겹침 같은 2D 장치([game-2d.md](game-2d.md))를 바닥 평면에서 그대로 쓴다. 각도도 2D 와 같다: 위에서 보아 시계 방향, 0 = +x.
- **높이는 선택 컴포넌트:** 빌트인 `height` 를 붙인 엔티티만 높이를 갖고, 없으면 바닥(z 0)이다. `pos` 는 가운데지만 `height.z` 는 발이다.
- **3D 씬 = `camera.orbit` 이 있는 씬:** `"camera": { "follow": "player", "orbit": { "distance": 640, "pitch": 38 } }`. `distance`·`pitch`·`yaw`·`fov` 는 숫자나 숫자 vars 이름이라 게임 시스템이 변수를 바꾸면 카메라가 돌고 시야가 넓어진다 (차 뒤를 따라가는 카메라: `yaw` 를 차가 향한 쪽으로, `fov` 를 속력에 맞춰. 예: `games/parcel-dash`). 씬마다 `camera` 를 따로 적어 2D 씬과 3D 씬을 섞는다. `lookahead`·`zoom`·`deadzone`·`rooms`·`fit` 은 2D 전용 (`focus`·`speed` 는 3D 도 쓴다).
- **입체(`solids`)는 스프라이트의 한 종류:** 공은 타원체, 원기둥·원뿔은 z 로 서고, `turn` 은 x → y → z 축 순서다. 프리팹 `sprite` 로만 쓰고 (타일·HUD 아이콘·배경 층·뼈대 조각은 안 된다) 3D 씬에서만 보인다 (2D 씬의 처음 엔티티는 검증기가 막는다). `animations.frames` 에 입체를 차례로 넣으면 모양이 바뀐다 (2D 그림과 섞지 않는다).
- **가져온 모델(glTF):** `models/<이름>.glb` (또는 `.gltf` 와 그 `.bin`·그림 파일)를 두고 `sprites/<이름>.json` 에 `{ "model": "<이름>", "scale": 0.7 }`. 메시·재질(바탕색·텍스처, 불투명·한 면)·뼈대·모프 타깃을 읽는다 (압축 확장은 조립 오류). 쓰는 곳·원점은 입체와 같고 모델의 앞(+Z)이 +x 다. 클립은 모델 애니메이션을 `sprite`·`animate` 로 고른다. 자세는 그림일 뿐 충돌과 무관하다. 예: `games/parcel-dash` 의 행인. 출처는 [docs/credits.md](../credits.md) 에.
- **모습:** `look.angle` 은 z 축 둘레로 돌리기(`faceVelocity` 가 움직이는 쪽으로), `look.scale` 은 발 기준 배율, `look.alpha` 는 비치기. 프리팹 `color` 는 입체에 **곱하는 색**이다 (기본 `#fff`). `tween`(`height.z` 도)·`blink` 는 2D 와 같다. 입체 엔티티에 붙인 `label` 등 UI 는 그리지 않는다.
- **기울기:** 빌트인 `tilt` (쿼터니언, 몸 가운데 = 발 + `tall`/2 둘레)를 붙이면 `look.angle` 대신 이 방향으로 그린다 (비탈에 선 차, 구르는 상자). 보통 `rigid3d` 가 쓰고, 고정된 경사로는 프리팹에 직접 적는다.
- **화면 층:** 3D 씬에서 입체가 아닌 엔티티(버튼·글자·패널)와 HUD 는 카메라 없이 **화면 좌표** 그대로 입체 위에 그리고, 포인터도 화면 좌표다 (`state.camera` 의 x·y 는 0, 바라보는 점은 `camera.look`). `backdrop` 은 입체 뒤에 그린다. 타일맵은 그리지 않는다.
- **지형·이동:** `terrain` 높이맵은 그림과 충돌이 같은 면을 쓴다 (`null` 칸은 구멍·섬 가장자리). `move3d` 가 `height` 엔티티를 지형과 상자(`blocks`) 위에서 움직이고, 중력·점프는 `gravity`·`jump` 에 `"axis": "z"`. 나무·바위는 `standOnTerrain`. `overlap` 은 높이도 본다 (뛰어넘으면 닿지 않는다). 빛과 안개는 `light`, 둘레를 비추는 점광원은 빌트인 `glow` (가로등·전조등), 빛을 받지 않고 제 색으로 빛나는 네온·화면은 빌트인 `unlit` (후처리 `post.bloom` 과 함께 쓰면 번진다).
- **길 찾기:** `nav` 를 적으면 게임 시스템이 `ctx.path(from, to)` 로 걸어갈 길(차례로 지나갈 점들, 마지막이 도착점)을 받는다. `climb`·`step` 은 `move3d` 와 같게. 매 틱 불러 첫 점으로 가면 된다 (저장할 것 없음). 이어진 길이 없으면 가장 가까이 가는 길이라, 닿는지는 마지막 점이 목표와 가까운지로 본다. 움직이는 장애물·뛰어야 닿는 곳은 모른다. 예: `games/parcel-dash` 의 `stroll` (광장 관중).
- **강체 물리·차:** 쌓이고 구르고 넘어지는 몸, 바퀴로 달리는 차가 필요할 때만 기능 모듈 `rigid-3d` 를 켠다 (Rapier 3D 결정론 빌드, 켠 게임만 WASM 3MB 를 싣는다. 걷는 캐릭터는 `move3d` 로 충분하다). 씬에 `space3d` 엔티티 하나(중력)와 `body3d` 엔티티들(`height` 필수)을 두고 `systems` 에 `{ "use": "rigid3d", "with": { "hitEvent": "bump" } }`. 쓰는 법은 2D `rigid` ([game-tiles.md](game-tiles.md)) 와 같고 필드는 `schema/systems-3d.md`.
  - 모양은 `collider` × `height.tall` (네모는 상자, 원은 선 원기둥, `ball` 이면 공), 처음 방향은 `tilt` (없으면 `look.angle`), 땅은 `terrain` (없으면 z 0 평면)이다. 그 뒤로는 물리가 `pos`·`vel`·`height`·`tilt` 를 쓴다.
  - 차: dynamic `body3d` 에 `car` 를 붙이면 네 바퀴로 달린다. 게임 시스템이 `rigid3d` 앞에서 `car.gas`·`steer`(+ 가 시계 방향)·`brake` 만 쓰고 `car.speed`(후진은 −)·`car.wheels`(땅에 닿은 바퀴 수)를 읽는다. 차체 `friction` 을 0 으로 두면 벽·턱에 걸리지 않고 미끄러진다.
  - 물리 세계는 통째로 State 에 있다 (`space3d_state.snap`, 동네 하나에 약 220KB·틱당 2ms). 서로 닿아 쌓인 몸이 1000개를 넘으면 스냅샷이 MB 단위가 되니 먼저 잰다. 관절·오목한 모양은 아직 없다. 예: `games/parcel-dash`.
- **그리기 계약 (엔진 코드를 고칠 때):** 3D 는 그리기 명령 `mesh` 하나다 (`engine/sim/draw.ts`): 같은 그림·색·자세의 입체를 한 명령에 모아 자리를 `at` (Float32Array, 하나에 `MESH_STRIDE` 칸: 자리·배율·비치기·방향 쿼터니언) 에 담는다. 눈과 화면에 비친 자리는 sim 이 계산하고 (`orbitView`·`projectPoint`) 렌더러(`engine/browser/render-mesh.ts`)는 그리기만 한다 (모델은 `gltf.ts`·`gltf-pose.ts`).
