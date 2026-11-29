major
- 타일맵 길 찾기 `findPath` (`engine/sim/tilemap.ts`) 를 지웠다. 길 찾기는 `ctx.path` 하나다: game.json(씬) `nav` 가 이제 타일맵 solid 칸도 피한다 (탑다운 벽). 옮기는 법: `nav: { cell, radius }` 를 적고 `findPath(ctx.def, from, to, radius)` 를 `ctx.path(from, to)` 로 (몸 반지름은 `nav.radius`, 이어진 길이 없으면 `undefined` 대신 가장 가까이 가는 길). 봇은 `botPath(def, from, to)` (`engine/sim/headless.ts`, Policy 가 받은 def).
