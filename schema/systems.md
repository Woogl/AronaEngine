# 빌트인 시스템 카탈로그 (자동 생성: npm run schema)

game.json `systems: [{ use, with }]` 에 순서대로 적는다. 파라미터 표기: `키?` 선택, `=값` 기본값, `:component`·`:field`("컴포넌트.필드", `numberField` 는 숫자 필드)·`:prefab`·`:scene`·`:action`·`:picture`·`:var` 는 그 이름이 실제로 있어야 함(검증됨), `:event` 는 이 시스템이 발생시키는 이벤트. 키 이름과 종류가 같으면 생략(`{scene}` = `scene:scene`). 원본은 src/engine/systems.ts 의 system() 정의.

- **controlVelocity** `{tag:component, speed}` 액션 left/right/up/down 으로 tag 엔티티 속도 설정
- **move** `{tag?:component, exceptTag?:component}` 엔티티 pos += vel*dt (타일 충돌 없음)
- **clampToWorld** `{tag:component}` tag 컴포넌트 엔티티를 월드 안에 가둠
- **despawnOutside** `{tag:component, margin?=32, event?}` 월드 밖으로 나간 엔티티 제거 (+이벤트)
- **spawner** `{prefab, prefabs?:prefab[], everyTicks, minEveryTicks?=1, rampPerSpawn?=0, y?, speedY?:[num,num], speedX?:[num,num]}` 상단 랜덤 x에 주기적 스폰(prefabs 가 있으면 그중 랜덤), 스폰할 때마다 간격이 rampPerSpawn 씩 줄어듦
- **collide** `{a:component, b:component, event, skipIf?:numberField}` 컴포넌트 a·b 를 가진 엔티티가 겹치면 event(a.id, b.id). skipIf: a 의 컴포넌트.필드 > 0 이면 무시 (무적 시간)
- **onEvent** `{event, do:Op[]}` 이벤트마다 Op 실행
- **everyTicks** `{every, do:Op[]}` N틱마다 Op 실행
- **loseWhen** `{var, lte, unlessTag?:component}` vars[var] <= lte 이면 패배. unlessTag 엔티티가 남아 있으면 기다림 (사망 연출)
- **gravity** `{tag:component, g, maxFall?}` 아래로 가속 (px/s²)
- **platformerControl** `{tag:component, speed, jump, accel?, decel?, airControl?=0.65, coyoteTicks?=6, bufferTicks?=6, jumpCut?}` 좌우 이동(accel 있으면 가감속, decel 기본 accel)과 점프. 코요테 타임·점프 버퍼 내장, jumpCut(0~1) 이면 일찍 떼면 낮게 점프. 'jump' 이벤트
- **moveAndCollide** `{tag:component, hazardEvent?:event, fallEvent?:event, landEvent?:event}` solid 타일과 충돌하며 이동, onGround 갱신. hazard 타일 닿으면 hazardEvent, 월드 아래로 떨어지면 fallEvent, 세게 착지하면 landEvent. 이 태그는 move 에서 exceptTag 로 빼야 함
- **winWhen** `{var, gte}` vars[var] >= gte 이면 승리 (씬에 onWin 이 있으면 그 씬으로 전환)
- **animate** `{tag:component, idle:picture, run?:picture, jump?:picture, fall?:picture, minSpeed?=1}` 움직임에 따라 sprite 를 애니메이션/스프라이트 이름으로 바꿈, facing 갱신(좌우 반전). 이동 시스템 뒤에 둔다
- **gotoOnAction** `{action:action|action[], scene, minTicks?=20}` 씬에 들어온 지 minTicks 이후 action 을 누르면 scene 으로 전환 (타이틀/메뉴 화면)
- **gotoAfter** `{ticks, scene}` 씬에 들어온 지 ticks 틱 후 scene 으로 전환 (스플래시/컷신)
- **followPointer** `{tag:component, speed, action?, deadZone?=4}` 포인터(마우스/터치) 쪽으로 speed 로 이동. action 이 있으면 누르는 동안만. game.json 에 pointer: true 필요
- **patrol** `{tag:component, speed, turnAtLedge?=true}` 좌우 순찰. 벽이나 (바닥 위일 때) 낭떠러지에서 돌아섬. facing 사용. gravity/moveAndCollide 앞에 둔다
- **stomp** `{a:component, b:component, stompEvent:event, hitEvent:event, bounce, skipIf?:numberField}` a 가 떨어지며 b 위를 밟으면 a 를 튕기고 stompEvent(a,b), 아니면 hitEvent(a,b). skipIf: a 의 컴포넌트.필드 > 0 이면 hitEvent 없음 (무적)
- **followParent** `{orphan?:"destroy"|"keep"="destroy"}` parent 컴포넌트(id, ox, oy, flip)를 가진 엔티티를 부모 위치 + 오프셋에 두고 부모 속도를 따라감. flip 이면 부모 facing 이 -1 일 때 ox 를 뒤집고 facing 도 따라감. 부모가 사라지면 orphan=destroy 면 함께 삭제. 이동·충돌 시스템 뒤에 둔다. 부모 번호가 자식보다 크면(실행 중에 parent.id 를 바꾼 경우) 한 틱 늦게 따라감
- **countdown** `{tag:component, field:numberField, destroyAtZero?, event?}` 매 틱 field(컴포넌트.필드) 를 1씩 줄임 (무적 시간·수명). 0 이 되면 event / 제거

Op (onEvent·everyTicks 의 do, a/b 는 이벤트의 두 엔티티, 값 자리에 Expr): destroy{target:"a"|"b"} addVar{var, value:Expr} setVar{var, value:Expr} max{var, from:var} setStatus{value:"playing"|"won"|"lost"} spawn{prefab, at?:"a"|"b", pos?:{x?:Expr, y?:Expr}, vel?:{x?:Expr, y?:Expr}} goto{scene} restart setField{target:"a"|"b", field, value:num|str|bool|Expr} if{cond:Cond, then:Op[], else?:Op[]}

Expr: 숫자 | {var} | {field:"컴포넌트.필드", of:a|b} | {prop:x|y|vx|vy|facing, of:a|b} | {state:tick|sceneTick} | {add|mul|min|max:[..]} | {sub|div|mod|atan2|rand:[a,b]} | {neg|abs|floor|sqrt|sin|cos:Expr} (각도는 도, 0 으로 나누면 0, mod 는 JS 나머지라 음수가 나올 수 있음, 결과가 무한/NaN 이면 0. facing 이 없으면 1). Cond: {gt|gte|lt|lte|eq|ne:[a,b]} | {and|or:[..]} | {not:Cond} | {chance:확률} | {has:컴포넌트, of:a|b}

빌트인 컴포넌트 (선언 없이 사용): blink{"ticks":0} ticks > 0 동안 렌더러가 깜빡여 그림 (무적 시간). countdown 으로 줄인다 / jumper{"coyote":0,"jumpBuf":0,"held":false} platformerControl 내부 상태 (자동으로 붙음) / parent{"id":0,"ox":0,"oy":0,"flip":true} 부모 엔티티 번호, 오프셋, flip(부모 facing 이 -1 이면 ox 반전·facing 따라감). 프리팹 children 이 붙이고 followParent 가 부모를 따라가게 한다
