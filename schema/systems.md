# 빌트인 시스템 카탈로그 (자동 생성: npm run schema)

game.json `systems: [{ use, with }]` 에 순서대로 적는다. 파라미터 표기: `키?` 선택, `=값` 기본값, `:tag`·`:prefab`·`:scene`·`:action`·`:picture`·`:var` 는 그 이름이 실제로 있어야 함(검증됨), `:event` 는 이 시스템이 발생시키는 이벤트. 키 이름과 종류가 같으면 생략(`{tag}` = `tag:tag`). 원본은 src/engine/systems.ts 의 system() 정의.

- **controlVelocity** `{tag, speed}` 액션 left/right/up/down 으로 tag 엔티티 속도 설정
- **move** `{tag?, exceptTag?:tag}` 엔티티 pos += vel*dt (타일 충돌 없음)
- **clampToWorld** `{tag}` tag 엔티티를 월드 안에 가둠
- **despawnOutside** `{tag, margin?=32, event?}` 월드 밖으로 나간 엔티티 제거 (+이벤트)
- **spawner** `{prefab, prefabs?:prefab[], everyTicks, minEveryTicks?=1, rampPerSpawn?=0, y?, speedY?:[num,num], speedX?:[num,num]}` 상단 랜덤 x에 주기적 스폰(prefabs 가 있으면 그중 랜덤), 스폰할 때마다 간격이 rampPerSpawn 씩 줄어듦
- **collide** `{a:tag, b:tag, event, skipIf?}` 태그 a·b 겹치면 event(a.id, b.id). skipIf: a.data[키] > 0 이면 무시 (무적 시간)
- **onEvent** `{event, do:Op[]}` 이벤트마다 Op 실행
- **everyTicks** `{every, do:Op[]}` N틱마다 Op 실행
- **loseWhen** `{var, lte, unlessTag?:tag}` vars[var] <= lte 이면 패배. unlessTag 엔티티가 남아 있으면 기다림 (사망 연출)
- **gravity** `{tag, g, maxFall?}` 아래로 가속 (px/s²)
- **platformerControl** `{tag, speed, jump, accel?, decel?, airControl?=0.65, coyoteTicks?=6, bufferTicks?=6, jumpCut?}` 좌우 이동(accel 있으면 가감속, decel 기본 accel)과 점프. 코요테 타임·점프 버퍼 내장, jumpCut(0~1) 이면 일찍 떼면 낮게 점프. 'jump' 이벤트
- **moveAndCollide** `{tag, hazardEvent?:event, fallEvent?:event, landEvent?:event}` solid 타일과 충돌하며 이동, data.onGround 갱신. hazard 타일 닿으면 hazardEvent, 월드 아래로 떨어지면 fallEvent, 세게 착지하면 landEvent. 이 태그는 move 에서 exceptTag 로 빼야 함
- **winWhen** `{var, gte}` vars[var] >= gte 이면 승리 (씬에 onWin 이 있으면 그 씬으로 전환)
- **animate** `{tag, idle:picture, run?:picture, jump?:picture, fall?:picture, minSpeed?=1}` 움직임에 따라 sprite 를 애니메이션/스프라이트 이름으로 바꿈, data.facing 갱신(좌우 반전). 이동 시스템 뒤에 둔다
- **gotoOnAction** `{action:action|action[], scene, minTicks?=20}` 씬에 들어온 지 minTicks 이후 action 을 누르면 scene 으로 전환 (타이틀/메뉴 화면)
- **gotoAfter** `{ticks, scene}` 씬에 들어온 지 ticks 틱 후 scene 으로 전환 (스플래시/컷신)
- **followPointer** `{tag, speed, action?, deadZone?=4}` 포인터(마우스/터치) 쪽으로 speed 로 이동. action 이 있으면 누르는 동안만. game.json 에 pointer: true 필요
- **patrol** `{tag, speed, turnAtLedge?=true}` 좌우 순찰. 벽이나 (바닥 위일 때) 낭떠러지에서 돌아섬. data.facing 사용. gravity/moveAndCollide 앞에 둔다
- **stomp** `{a:tag, b:tag, stompEvent:event, hitEvent:event, bounce, skipIf?}` a 가 떨어지며 b 위를 밟으면 a 를 튕기고 stompEvent(a,b), 아니면 hitEvent(a,b). skipIf 는 a 무적 키
- **countdown** `{tag, key, destroyAtZero?, event?}` 매 틱 data[key] 를 1씩 줄임 (무적 시간·수명). 0 이 되면 event / 제거

Op (onEvent·everyTicks 의 do, a/b 는 이벤트의 두 엔티티): destroy{target:"a"|"b"} addVar{var, value} setVar{var, value} max{var, from:var} setStatus{value:"playing"|"won"|"lost"} spawn{prefab, at?:"a"|"b"} goto{scene} restart setData{target:"a"|"b", key, value:num|str|bool}
