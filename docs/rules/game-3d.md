# game.json 3D 기능

> 3D 씬을 쓸 때만 읽는다. 필드는 `schema/game-3d.schema.md`, 3D 시스템·컴포넌트는 `schema/systems-3d.md` (생성물). 폴더 구조는 [game.md](game.md), 씬·UI 는 [game-flow.md](game-flow.md).

- **좌표:** 2D 의 `pos`(x·y)가 그대로 **바닥 평면**이고 높이 z 만 더한다 (위가 +, y 는 카메라 쪽, 단위는 월드 px). 그래서 입력·이동·겹침 같은 2D 장치([game-2d.md](game-2d.md))를 바닥 평면에서 그대로 쓴다. 각도도 2D 와 같다: 위에서 보아 시계 방향, 0 = +x.
- **높이는 선택 컴포넌트:** 빌트인 `height` 를 붙인 엔티티만 높이를 갖고, 없으면 바닥(z 0)이다. `pos` 는 가운데지만 `height.z` 는 발이다.
- **3D 씬 = `camera.orbit` 이 있는 씬:** `"camera": { "follow": "player", "orbit": { "distance": 640, "pitch": 38 } }`. `distance`·`pitch`·`yaw`·`fov` 는 숫자나 숫자 vars 이름이라 게임 시스템이 변수를 바꾸면 카메라가 돌고 시야가 넓어진다 (예: `games/parcel-dash` 의 차 뒤 카메라). 씬마다 `camera` 를 따로 적어 2D 씬과 3D 씬을 섞는다. `lookahead`·`zoom`·`deadzone`·`rooms`·`fit` 은 2D 전용 (`focus`·`speed` 는 3D 도 쓴다). 3인칭에서 벽·언덕 뒤로 카메라가 들어가지 않게 하려면 `orbit.avoid` 에 벽 상자 컴포넌트를 적는다 (지형도 막는다). 1인칭은 `distance` 1 + 눈 엔티티 `follow` + `mouseLook` 과 모듈 `lookAround` (예: `games/relay-nine`).
- **입체(`solids`)는 스프라이트의 한 종류:** 공은 타원체, 원기둥·원뿔은 z 로 서고, `turn` 은 x → y → z 축 순서다. 프리팹 `sprite` 로만 쓰고 (타일·HUD 아이콘·배경 층·뼈대 조각은 안 된다) 3D 씬에서만 보인다 (2D 씬의 처음 엔티티는 검증기가 막는다). `animations.frames` 에 입체를 차례로 넣으면 모양이 바뀐다 (2D 그림과 섞지 않는다).
- **가져온 모델(glTF):** `models/<이름>.glb` (또는 `.gltf` 와 그 `.bin`·그림 파일)를 두고 `sprites/<이름>.json` 에 `{ "model": "<이름>", "scale": 0.7 }`. 메시·재질(바탕색·텍스처, 불투명·한 면)·뼈대·모프 타깃을 읽는다 (압축 확장은 조립 오류). 쓰는 곳·원점은 입체와 같고 모델의 앞(+Z)이 +x 다. 클립은 모델 애니메이션을 `sprite`·`animate` 로 고르고, 빌트인 `crossfade` 를 붙이면 클립을 바꿀 때 툭 끊기지 않고 섞인다. 자세는 그림일 뿐 충돌과 무관하다. 예: `games/parcel-dash` 의 행인.
- **모습:** `look.angle` 은 z 축 둘레로 돌리기(`faceVelocity` 가 움직이는 쪽으로), `look.scale` 은 발 기준 배율, `look.alpha` 는 비치기. 프리팹 `color` 는 입체에 **곱하는 색**이다 (기본 `#fff`). `look.tint`·`mix` 와 `flash` 도 2D 처럼 색을 바꾼다 (빛을 받기 전 색: 바라보는 물건 강조, 맞은 몸 번쩍임). 입체 엔티티에 붙인 `label` 등 UI 는 그리지 않는다.
- **기울기:** 빌트인 `tilt` (보통 `rigid3d` 가 쓰고, 고정된 경사로는 프리팹에 적는다).
- **화면 층:** 3D 씬에서 입체가 아닌 엔티티(버튼·글자·패널)와 HUD 는 카메라 없이 **화면 좌표** 그대로 입체 위에 그리고, 포인터도 화면 좌표다 (`state.camera` 의 x·y 는 0, 바라보는 점은 `camera.look`). `backdrop` 은 입체 뒤에 그린다. 타일맵은 그리지 않는다.
- **지형·이동:** `terrain` 높이맵은 그림과 충돌이 같은 면을 쓴다 (`null` 칸은 구멍·섬 가장자리). `move3d` 가 `height` 엔티티를 지형과 상자(`blocks`) 위에서 움직이고, 중력·점프는 `gravity`·`jump` 에 `"axis": "z"`. 나무·바위는 `standOnTerrain`. `overlap` 은 높이도 본다 (뛰어넘으면 닿지 않는다). 빛과 안개는 `light` (`light.shadow` 를 적으면 바라보는 점 둘레 `range` 네모 안의 입체·모델·지형이 그림자를 드리운다), 둘레를 비추는 점광원은 빌트인 `glow` (가로등·전조등), 빛을 받지 않고 제 색으로 빛나는 네온·화면은 빌트인 `unlit` (후처리 `post.bloom` 과 함께 쓰면 번진다).
- **줄·활공:** 빌트인 `tether`·`glide` (중력 뒤·`move3d` 앞, 예: `games/hookwing`)
- **길 찾기:** `nav` 를 적으면 게임 시스템이 `ctx.path(from, to)` 로 지형·상자(·타일맵 solid 칸)를 피해 걸어갈 길을 받는다 (`climb`·`step` 은 `move3d` 와 같게). 매 틱 불러 첫 점으로 가면 된다 (저장할 것 없음). 닿는지는 마지막 점이 목표와 가까운지로 본다. 움직이는 장애물·뛰어야 닿는 곳은 모른다. 자리 사이를 걸어 다니는 행인은 기능 모듈 `stroll` (예: `games/hookwing`, `games/parcel-dash` 의 광장 관중).
- **광선 집기:** 보는 물건 고르기·히트스캔·시야 가림은 엔진 `rayHit` (고를 몸은 `ctx.rows(...)` 를 걸러 넘긴다). 예: `games/relay-nine` 의 조준점 사격.
- **강체 물리·차:** 쌓이고 구르고 넘어지는 몸, 바퀴로 달리는 차가 필요할 때만 기능 모듈 `rigid-3d` 를 켠다 (Rapier 3D 결정론 빌드, 켠 게임만 WASM 3MB 를 싣는다. 걷는 캐릭터는 `move3d` 로 충분하다). 씬에 `space3d` 엔티티 하나(중력)와 `body3d` 엔티티들(`height` 필수)을 두고 `systems` 에 `{ "use": "rigid3d", "with": { "hitEvent": "bump" } }`. 쓰는 법은 2D `rigid` ([game-tiles.md](game-tiles.md)) 와 같다.
  - 모양·처음 방향·땅은 `body3d` 설명대로이고, 그 뒤로는 물리가 `pos`·`vel`·`height`·`tilt` 를 쓴다.
  - 차: dynamic `body3d` + `car` (게임 시스템이 `rigid3d` 앞에서 `car.gas`·`steer`·`brake` 만 쓴다. 차체 `friction` 0 이면 벽·턱에 걸리지 않는다). 뒤를 따라가는 카메라는 모듈 `chase`, 뒤집힌 차는 같은 모듈의 `upright`, 세게 부딪힌 소리는 `hitEvent` 를 기능 모듈 `crash` 로 걸러 낸다.
  - 물리 세계는 통째로 State 에 있다 (`space3d_state.snap`, 동네 하나에 약 220KB·틱당 2ms). 서로 닿아 쌓인 몸이 1000개를 넘으면 스냅샷이 MB 단위가 되니 먼저 잰다. 관절·오목한 모양은 아직 없다. 예: `games/parcel-dash`.
- **그리기 계약 (엔진 코드를 고칠 때):** 3D 는 그리기 명령 `mesh` 하나다 (`engine/sim/draw.ts` 의 주석). 눈·화면 자리는 sim 이 계산하고 (`orbitView`·`projectPoint`) 렌더러(`engine/browser/render-mesh.ts`)는 그리기만 한다.
