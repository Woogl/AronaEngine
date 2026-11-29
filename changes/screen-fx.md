minor
- 화면 전환: `transitionOn` (이벤트 타입 → 전환, 죽음·되살아남·스테이지 클리어처럼 씬 없이 덮었다 연다. iris 는 이벤트 자리로 닫힘), 새 종류 `pixelate`·`dissolve`.
- 후처리 `post`: 색 보정 `grade`(saturation·contrast·brightness·tint), `pixelate`, CRT 휘어짐 `curve`, 이벤트 화면 번쩍임 `flash`(color·strength·desaturate·seconds). 씬마다 `post` 를 바꿀 수 있다 (`{}` = 끔). 2D·3D 모두 마지막 화면에 걸린다.
- 그리기 명령 `post` (렌더러가 프레임마다 후처리 값을 읽는다).
