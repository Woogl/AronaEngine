# game.json 3D 기능

> **찾아보기 문서 (필수 아님)**: 그 기능에서 막힐 때만 연다. 필드는 `schema/game-3d.schema.md`, 3D 시스템·컴포넌트는 `schema/systems-3d.md` (생성물). 폴더 구조는 [game.md](../rules/game.md), 씬·UI 는 [game-flow.md](game-flow.md).

- **좌표:** 2D 의 `pos`(x·y)가 그대로 **바닥 평면**이고 높이 z 만 더한다 (위가 +, y 는 카메라 쪽, 단위는 월드 px). 2D 장치([game-2d.md](game-2d.md))를 그대로 쓴다. 각도도 2D 와 같다: 위에서 보아 시계 방향, 0 = +x.
- **높이는 선택 컴포넌트:** 빌트인 `height` 를 붙인 엔티티만 높이를 갖고, 없으면 바닥(z 0)이다. `pos` 는 가운데지만 `height.z` 는 발이다.
- **3D 씬 = `camera.orbit` 이 있는 씬:** 값에 숫자 대신 vars 이름을 주면 게임 시스템이 카메라를 돌린다. 씬마다 `camera` 를 따로 적어 2D 씬과 3D 씬을 섞는다. `lookahead`·`zoom`·`deadzone`·`rooms`·`fit` 은 2D 전용 (`focus`·`speed` 는 3D 도 쓴다). 3인칭 카메라가 벽·언덕 뒤로 들어가지 않게 하려면 `orbit.avoid` (지형도 막는다). 1인칭은 `distance` 1 + 눈 엔티티 `follow` + `mouseLook` 과 모듈 `lookAround` (예: `games/sample/relay-nine`).
- **입체(`solids`)는 스프라이트의 한 종류:** 공은 타원체, 원기둥·원뿔은 z 로 서고, `turn` 은 x → y → z 축 순서다. 프리팹 `sprite` 로만 쓰고 (타일·HUD·배경·뼈대 조각은 안 된다) 3D 씬에서만 보인다. `animations.frames` 에 입체를 차례로 넣으면 모양이 바뀐다.
- **가져온 모델(glTF):** `models/<이름>.glb` (또는 `.gltf`)를 두고 `sprites/<이름>.json` 에 `{ "model": "<이름>", "scale": 0.7 }`. 메시·재질(불투명·한 면)·뼈대·모프 타깃을 읽는다 (압축 확장은 조립 오류). 조립의 가져오기 검증(`tools/import-check.ts` 의 `IMPORT_LIMITS`)이 깨진 값(NaN)·범위 밖 삼각형 번호·거꾸로 가는 키 시간과 상한(삼각형 5만·파일 8MB·텍스처 한 변 8192px)을 오류로 낸다. 쓰는 곳·원점은 입체와 같고 모델의 앞(+Z)이 +x 다. 클립은 모델 애니메이션을 `sprite`·`animate` 로 고르고, 빌트인 `crossfade` 로 섞는다. 빌트인 `layer` 는 한 뼈 아래만 다른 클립으로 덮고 (걸으며 상체만 마시기, Cinder Oath 회복약), 모델 그림의 `feet` 는 지형 비탈에서 발을 땅에 맞춘다 (두 뼈 IK). 자세는 그림일 뿐 충돌과 무관하다.
- **모습:** `look.angle` 은 z 축 둘레로 돌리기(`faceVelocity` 가 움직이는 쪽으로), `look.scale` 은 발 기준 배율, `look.alpha` 는 비치기. 프리팹 `color` 는 입체에 **곱하는 색**이다 (기본 `#fff`). `look.tint`·`mix` 와 `flash` 도 2D 처럼 색을 바꾼다 (빛을 받기 전 색). 입체 엔티티에 붙인 `label` 등 UI 는 그리지 않는다.
- **기울기:** 빌트인 `tilt` (보통 `rigid3d` 가 쓰고, 고정된 경사로는 프리팹에).
- **화면 층:** 3D 씬에서 입체가 아닌 엔티티(버튼·글자·패널)와 HUD 는 카메라 없이 **화면 좌표** 그대로 입체 위에 그리고, 포인터도 화면 좌표다 (`state.camera` 의 x·y 는 0, 바라보는 점은 `camera.look`). `backdrop` 은 입체 뒤에 그린다. 타일맵은 그리지 않는다.
- **지형·이동:** `terrain` 높이맵은 그림과 충돌이 같은 면을 쓴다 (`null` 칸은 구멍·섬 가장자리). `move3d` 가 `height` 엔티티를 지형과 상자(`blocks`) 위에서 움직이고, 중력·점프는 `gravity`·`jump` 에 `"axis": "z"`. `overlap` 은 높이도 본다. 빛·안개·그림자·낮밤은 `light`, 둘레를 비추는 점광원은 빌트인 `glow`, 제 색으로 빛나는 네온은 빌트인 `unlit` (`post.bloom` 과 함께면 번진다).
- **줄:** 빌트인 `tether` (중력 뒤·`move3d` 앞, 예: `games/sample/hookwing`. 활공은 그 게임 규칙 `glide`)
- **길 찾기:** `nav` 를 적으면 `ctx.path(from, to)` 가 지형·상자(·타일맵 solid 칸)를 피해 걸어갈 길을 준다 (`climb`·`step` 은 `move3d` 와 같게). 매 틱 불러 첫 점으로 간다. 닿았는지는 마지막 점으로 본다. 움직이는 장애물·뛸 곳은 모른다. 행인은 모듈 `stroll`.
- **광선 집기:** 보는 물건 고르기·히트스캔·시야 가림은 엔진 `rayHit` (몸은 `ctx.rows(...)` 를 걸러 넘긴다).
- **강체 물리·차:** 쌓이고 구르는 몸, 바퀴 달린 차가 필요할 때만 모듈 `rigid-3d` 를 켠다 (켠 게임만 WASM 3MB. 걷는 캐릭터는 `move3d`). 씬에 `space3d` 하나(중력)와 `body3d` 들(`height` 필수)을 두고 `systems` 에 `{ "use": "rigid3d", "with": { "hitEvent": "bump" } }`. 쓰는 법은 2D `rigid` ([game-tiles.md](game-tiles.md)) 와 같다.
  - 차: dynamic `body3d` + `car` (게임 시스템이 `rigid3d` 앞에서 `car.gas`·`steer`·`brake` 만 쓴다. 차체 `friction` 0 이면 벽·턱에 안 걸린다). 카메라는 모듈 `chase`, 뒤집힌 차는 그 모듈의 `upright`, 세게 부딪힌 소리는 `hitEvent` 를 모듈 `crash` 로 거른다.
  - 물리 세계는 State 에 있다 (동네 하나에 약 220KB·틱당 2ms). 몸이 1000개를 넘기 전에 잰다. 관절·오목한 모양은 없다. 예: `games/sample/parcel-dash`.
- **그리기 계약 (엔진 코드):** 눈·화면 자리는 sim(`draw.ts` 의 `mesh` 주석)이 계산하고 렌더러(`render-mesh.ts`)는 그리기만 한다.
