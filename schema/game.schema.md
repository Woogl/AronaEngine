# game.json 스키마 요약 (자동 생성: npm run schema)

표기: `키?` 선택, `T[]` 배열, `{[이름]: T}` 맵, `"a"|"b"` 열거. 전체 스키마는 game.schema.json.

```
id: string # 게임 id (= games/<id> 폴더 이름)
title: string
description: string # 게임 목록에 보이는 한두 문장 소개
thumbnail: {image?: "thumbnail.png" /*games/<id>/thumbnail.png 를 직접 쓴다 (캡처 필드와 함께 못 씀)*/, bot?: string /*자동 캡처 때 플레이할 봇 (기본: idle 이 아닌 마지막 봇)*/, seed?: number /*기본 1*/, seconds?: number /*캡처 시점(초), 기본 3*/} # 목록·og:image 썸네일. {} 면 숙련 봇 3초 플레이 화면을 자동 캡처
tickRate: number # 초당 시뮬레이션 틱 수
world: {width: number, height: number, background: string}
view?: {width: number, height: number}
camera?: {follow: string /*따라갈 엔티티의 컴포넌트 이름*/, lookahead?: number /*바라보는 쪽으로 앞을 보여줄 px*/}
actions: {[이름]: {keys: string[], pad?: string[] /*게임패드: A B X Y LB RB LT RT Back Start LS RS Up Down Left Right LStickLeft/Right/Up/Down*/, mouse?: ("left"|"middle"|"right")[]}}
vars: {[이름]: number}
components?: {[이름]: {[이름]: number|string|boolean}} # 게임 컴포넌트 선언: 이름 → { 필드: 기본값 } (기본값 타입이 필드 타입). {} 는 태그. 빌트인: blink{ticks}, jumper
sprites?: {[이름]: {pixels: string[], palette: {[이름]: string}}}
prefabs: {[이름]: {extends?: string /*이어받을 프리팹. 적은 값만 덮어쓰고 components 는 필드별로 합침*/, children?: {prefab: string, offset?: {x?: number, y?: number}, flip?: boolean /*부모 facing 이 -1 이면 오프셋 반전 (기본 true)*/}[] /*함께 생성되는 자식 (parent 컴포넌트 + followParent 로 따라감)*/, components?: {[이름]: {[이름]: number|string|boolean}} /*컴포넌트 이름 → 필드 값 (선언된 기본값을 덮어씀). {} 는 태그*/, pos?: {x?: number, y?: number}, vel?: {x?: number, y?: number}, size?: {x?: number, y?: number}, shape?: "rect"|"circle", color?: string, sprite?: string, drawSize?: {x?: number, y?: number} /*그림 크기 (충돌 박스 size 보다 크게 그릴 때)*/, facing?: -1|1 /*바라보는 방향 (없으면 vel.x 로 좌우 반전)*/}}
initial: {prefab: string, pos: {x?: number, y?: number}}[]
tilemap?: {tileSize: number, legend: {[이름]: {solid?: boolean, hazard?: boolean, color?: string, sprite?: string, prefab?: string}}, rows: string[]}
sounds?: {[이름]: {wave: "sine"|"square"|"triangle"|"sawtooth", freq: number, freqEnd?: number, duration: number, volume?: number}}
sfx?: {[이름]: string}
systems: {use: string /*시스템 이름 (schema/systems.md)*/, with?: object}[]
hud?: {text: string, x: number, y: number, align?: "left"|"center"|"right", size?: number, color?: string, icon?: string, repeat?: string /*이 변수 값만큼 icon 반복*/}[]
animations?: {[이름]: {frames: string[], fps: number, loop?: boolean}}
particles?: {[이름]: {count: number, speed: number[], life: number /*초*/, size?: number, colors: string[], gravity?: number, angle?: number /*발사 중심 각도(도), -90 = 위*/, spread?: number /*퍼짐 각도(도), 기본 360*/}}
fx?: {[이름]: string} # 이벤트 타입 → 파티클 이름
music?: {[이름]: {bpm: number, stepsPerBeat?: number, loop?: boolean, voices: {wave: "sine"|"square"|"triangle"|"sawtooth", notes: string /*C4 E4 G4 - _ (- 쉼표, _ 늘임)*/, volume?: number}[]}}
bgm?: string
scenes?: {[이름]: {world?: {width: number, height: number, background: string}, camera?: {follow: string /*따라갈 엔티티의 컴포넌트 이름*/, lookahead?: number /*바라보는 쪽으로 앞을 보여줄 px*/}, tilemap?: {tileSize: number, legend: {[이름]: {solid?: boolean, hazard?: boolean, color?: string, sprite?: string, prefab?: string}}, rows: string[]}, initial?: {prefab: string, pos: {x?: number, y?: number}}[], systems?: {use: string /*시스템 이름 (schema/systems.md)*/, with?: object}[], hud?: {text: string, x: number, y: number, align?: "left"|"center"|"right", size?: number, color?: string, icon?: string, repeat?: string /*이 변수 값만큼 icon 반복*/}[], vars?: {[이름]: number}, bgm?: string, onWin?: string, onLose?: string, result?: "won"|"lost" /*결과 화면 씬: 헤드리스는 여기서 판 종료*/, backdrop?: {sky?: string[] /*위→아래 그라데이션 색*/, layers?: {sprite: string, x?: number, y: number, scale?: number, parallax?: number /*0 고정 ~ 1 월드와 같이*/, gap?: number, drift?: number /*자동 가로 흐름 px/s*/, fillBelow?: string}[], stars?: {count: number, colors: string[], speed?: number, size?: number}}}}
startScene?: string
save?: {vars: string[]}
pointer?: boolean # 마우스/터치 위치를 ctx.pointer 로 시뮬레이션에 전달
backdrop?: {sky?: string[] /*위→아래 그라데이션 색*/, layers?: {sprite: string, x?: number, y: number, scale?: number, parallax?: number /*0 고정 ~ 1 월드와 같이*/, gap?: number, drift?: number /*자동 가로 흐름 px/s*/, fillBelow?: string}[], stars?: {count: number, colors: string[], speed?: number, size?: number}}
shake?: {[이름]: number} # 이벤트 타입 → 화면 흔들림 px
```
