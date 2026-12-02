// 컴포넌트: 엔티티에 붙는 타입 있는 데이터. game.json components 에 { 필드: 기본값 } 으로 선언하고,
// 기본값의 타입(number|string|boolean)이 필드 타입이다. 필드 없는 {} 는 태그. 검증기가 이름·필드·타입을 실행 전에 확인한다.
import type { Component, ComponentDecl, GameDef, SystemRegistry } from "./types.ts";

/** 엔진이 쓰는 컴포넌트 (선언 없이 쓸 수 있음, 게임이 같은 이름을 선언할 수 없음) */
export const BUILTIN_COMPONENTS: Record<string, ComponentDecl> = {
  button: {
    fields: { focused: false, outline: "#ffd166", goto: "", push: "", pop: false, emit: "", tip: "", px: -1, py: -1 },
    doc: "버튼: focus 시스템이 포커스(focused, outline 색 테두리)를 두고, 고르면 적은 할 일 goto·push·pop·emit(a=버튼) 중 하나를 한다. tip: 포커스된 동안 설명 상자(tooltip)에 보일 글 ({변수}·{@키}). px·py: focus 가 기억하는 지난 틱의 포인터 자리 (-1 = 모름, 직접 쓰지 않는다) (docs/reference/game-flow.md)",
  },
  list: {
    fields: { cols: 1, gap: 8, pad: 8, scroll: 0 },
    doc: "목록 상자 (키트 ui_list): 빌트인 시스템 list 가 자식(parent.id 가 이 번호)을 collider 상자 안에 cols 칸씩 gap 간격, 가장자리 pad 안쪽에 늘어놓고 scroll(px)만큼 위로 민다. 상자 밖으로 넘어간 칸은 그리지 않는다 (docs/reference/game-flow.md)",
  },
  tooltip: { fields: {}, doc: "설명 상자 (키트 ui_tip): focus 가 포커스된 버튼의 button.tip 을 이 엔티티의 label 에 쓰고 그 버튼 오른쪽(자리가 없으면 왼쪽·아래·위)에 놓는다. tip 이 없으면 look.alpha 0 으로 숨긴다. widgets 의 버튼에 tip 이 있으면 엔진이 하나 만들고, 게임 프리팹 버튼에만 tip 을 줄 때는 씬 initial 에 ui_tip 을 놓는다" },
  blink: { fields: { ticks: 0 }, doc: "ticks > 0 동안 렌더러가 깜빡여 그림 (보이기만 한다. 피격 무적은 hurt 모듈). countdown 으로 줄인다" },
  fsm: { fields: { state: "", ticks: 0 }, doc: "상태 머신: 지금 상태(state)와 그 상태로 지난 틱 수(ticks, 엔진이 늘림). 바꾸기는 ctx.setFsm 으로만. 프리팹에 처음 상태를 둔다" },
  emitter: { fields: { particles: "", rate: 10, x: 0, y: 0, w: 0, h: 0 }, doc: "파티클을 계속 낸다: 엔티티 자리에서 (x, y) 만큼 옮긴 w×h 상자 안 아무 데서나 particles(game.json particles 이름)를 1초에 rate 개 (연기·불씨·비·발밑 먼지). rate 를 ctx.setField·tween 으로 바꿔 켜고 끈다 (0 = 쉼). 보이기만 한다: 브라우저 전용, 시뮬레이션·해시와 무관 (docs/reference/game-art.md)" },
  flash: { fields: { ticks: 0, color: "#ffffff" }, doc: "번쩍임: ticks > 0 동안 그림을 color 한 색 실루엣으로 그린다 (맞았을 때 하얗게). countdown 으로 줄인다. 보이기만 한다. 3D 입체·모델은 빛을 받기 전 색이 color 가 된다" },
  glow: { fields: { r: 96, color: "#ffffff" }, doc: "빛: 2D 는 어두운 씬(game.json dark)에서 이 엔티티 자리(pos, collider 가운데)부터 반지름 r(월드 px)까지 color 빛으로 밝힌다 (가운데가 가장 밝고 가장자리로 갈수록 흐려진다. 겹치면 더 밝고, look.alpha 만큼 약해진다). 3D 씬(camera.orbit)에서는 점광원: 몸 가운데(발 + tall/2)에서 r 안의 입체 면을 color 로 비춘다 (바라보는 점에서 가까운 16개까지). r 은 tween·ctx.setField 로 바꿔 일렁이게 (docs/reference/game-art.md)" },
  screen: { fields: {}, doc: "화면에 붙는다 (2D 씬): 카메라가 움직이거나 배율이 바뀌어도 pos 를 view 좌표(왼쪽 위 0, 0)로 보고 HUD 위에 그린다 (스크롤하는 판 위의 알림·떠 있는 패널). 그리기만 그렇고 충돌·판정은 월드 좌표 그대로라 화면 엔티티끼리만 쓴다. 아직 button 과 함께 못 쓴다. 3D 씬의 그림 없는 엔티티는 원래 화면 층이다" },
  unlit: { fields: {}, doc: "빛·어둠을 받지 않는다: 2D 는 어두운 씬(dark)에서 이 엔티티를 어둠 위에 그린다 (빛도 받지 않고 제 색 그대로, unlit 끼리는 z 순). 키트 프리팹(ui_*)은 모두 가진다. 어둠 속에서도 또렷해야 하는 표지·말풍선에 붙인다. 3D 씬에서는 입체를 빛(light·glow) 없이 제 색으로 그린다 (네온·불빛·화면, 안개는 받는다)" },
  height: { fields: { z: 0, vz: 0, tall: 0 }, doc: "높이: 발 높이 z(위가 +), 위쪽 속도 vz, 몸 높이 tall. 없는 엔티티는 바닥(z 0). 2D 그림은 z 만큼 위에 그린다 (그리는 순서·충돌은 바닥 pos 그대로, height 없는 자식 그림자는 바닥에: 벨트스크롤에서 띄운 적)" },
  crossfade: { topic: "3d", fields: { seconds: 0.15, prev: "", prevStart: 0 }, doc: "모델 애니메이션 넘기기: 그림(sprite)을 같은 모델의 다른 클립 애니메이션으로 바꾸면 seconds 초 동안 앞 자세에서 새 자세로 부드럽게 섞는다 (툭 끊기지 않게). prev·prevStart 는 엔진이 쓴다 (앞 애니메이션 이름과 그 시작 sceneTick). 섞는 도중에 또 바꾸면 바로 앞 클립에서 다시 섞는다. 보이기만 하고 sim 의 클립 시계(animStart)는 바꾼 틱부터 센다" },
  layer: {
    topic: "3d",
    fields: { sprite: "", bone: "", fade: 0.15, shown: "", start: 0, stop: -1, startMix: 0 },
    doc: "모델 애니메이션 겹치기 (상·하체 나눠 섞기): sprite 에 같은 모델의 클립 애니메이션 이름을 두면 뼈 bone 과 그 아래만 그 애니메이션으로 덮는다 (다리는 그림대로 걷고 상체는 다른 동작). 켤 때와 \"\" 로 끌 때 fade 초 동안 섞는다 (섞는 중에 바꾸면 그때의 비중에서 이어 섞는다). 같은 애니메이션을 처음부터 다시 하려면 한 틱 이상 끈다. shown·start·stop·startMix 는 엔진이 쓴다 (보이는 애니메이션, 켠·끈 sceneTick (안 끄면 -1), 켤 때의 비중). 애니메이션하는 모델(sprite 가 클립 애니메이션)에서만 보이고, 보이기만 한다",
  },
  tilt: { topic: "3d", fields: { x: 0, y: 0, z: 0, w: 1 }, doc: "3D 자세 (쿼터니언 x·y·z·w, 기본은 안 돌린 0·0·0·1): 입체를 몸 가운데(발에서 height.tall 의 절반 위) 둘레로 아무 축으로나 돌려 그린다 (구르는 상자·비탈의 차). 있으면 look.angle 대신 쓴다. rigid3d 가 매 틱 쓰고, 손으로 적을 때는 길이가 1 이어야 한다 (z 축 둘레 a 도 = 0·0·sin(a/2)·cos(a/2))" },
  tether: { fields: { on: false, x: 0, y: 0, z: 0, length: 0 }, doc: "줄: 시스템 tether 의 고정점 (x, y, z, 2D 는 z 무시)·길이 length·걸림 on. 게임이 쓴다 (length 를 조금씩 줄이면 끌어올린다)" },
  label: { fields: { text: "", size: 16, color: "#fff", align: "center", wrap: false, shadow: true }, doc: "글자: 엔티티 자리에 text({변수}·{@키}, 줄바꿈 \\n)를 그린다. align 은 collider 의 그 변, wrap 이면 collider 폭에서 줄을 바꾼다, shadow 가 false 면 그림자 없이 (밝은 바탕의 어두운 글) (docs/reference/game-flow.md)" },
  look: { fields: { angle: 0, scale: 1, alpha: 1, blend: "normal", tint: "#ffffff", mix: 0 }, doc: "그리는 모습: 그림 가운데를 중심으로 angle 도(시계 방향)·scale 배·alpha(0~1)·blend(normal·add·multiply·screen). mix(0~1) 만큼 그림 색을 tint 색으로 바꾼다 (모양·투명도는 그대로: 독·얼음 물들이기, 1 이면 한 색 실루엣. 3D 입체·모델은 빛을 받기 전 색을 바꾼다: 보는 물건 강조). 좌우 반전 뒤에 돌리고, 보이기만 하며 글자(label)는 돌지 않는다 (docs/reference/game-art.md)" },
  lifespan: { fields: { ticks: 0 }, doc: "수명: 남은 틱. countdown { field: lifespan.ticks, destroyAtZero: true } 로 줄이고 0 이면 지운다 (잠깐 남는 시체·연기·폭발)" },
  tween: { fields: { ticks: 0 }, doc: "트윈 시계: 시작한 뒤 지난 틱 수 (엔진이 매 틱 끝에 1씩 늘림). tween 시스템 줄들이 이 시계로 필드를 바꾼다. 다시 시작은 ctx.setField(id, \"tween.ticks\", 0)" },
  slider: {
    fields: { var: "", min: 0, max: 100, step: 10, fill: "#ffd16680", pad: 4, held: false },
    doc: "슬라이더 (button 과 함께, 키트 ui_slider): focus 가 숫자 변수 var 를 min~max 에서 step 씩 바꾸고 (모두 정수), 값만큼 가장자리 pad 안쪽을 fill 색으로 채워 그린다. held 는 누른 채 끄는 중 (focus 가 쓴다)",
  },
  streamed: { fields: { entry: 0 }, doc: "월드 스트리밍(씬 stream)이 올린 엔티티: 처음 배치의 몇 번째 항목(entry)에서 왔는지. 엔진이 붙이고 읽는다 (직접 붙이지 않는다)" },
  pass: { topic: "2d", fields: { ticks: 0 }, doc: "ticks > 0 동안 moveAndCollide 의 obstacles·pushables 에 막히지도 막지도 않는다 (돌진·구르기). 끝날 때 겹쳐 있으면 밀려난다. countdown 으로 줄인다" },
  pawn: { fields: { player: 1 }, doc: "조종 대상·주인: 조작 모듈(inputMove·jump·followPointer·shoot)이 이 엔티티를 player 번 플레이어의 입력(ctx.player)으로만 움직인다 (없으면 누구의 입력이든). camera.perPlayer·playerVars 시스템은 그 플레이어의 것으로 본다 (없으면 1번) (docs/reference/game-2d.md)" },
  parent: { fields: { id: 0, ox: 0, oy: 0, flip: true }, doc: "부모 엔티티 번호, 오프셋, flip(부모 facing 이 -1 이면 ox 반전·facing 따라감). 프리팹 children 이 붙이고 followParent 가 부모를 따라가게 한다" },
};

/** 컴포넌트 이름 → 필드 기본값 (빌트인 + 게임 선언). 없는 이름이면 undefined */
export function componentFields(def: GameDef, name: string): Component | undefined {
  return Object.hasOwn(BUILTIN_COMPONENTS, name) ? BUILTIN_COMPONENTS[name].fields : def.components && Object.hasOwn(def.components, name) ? def.components[name] : undefined;
}

/** 기본값 + 덮어쓸 값으로 새 컴포넌트 값 */
export function makeComponent(def: GameDef, name: string, values?: Component): Component {
  return { ...componentFields(def, name), ...values };
}

/** "컴포넌트.필드" 를 나눈다 (예: "blink.ticks") */
export function splitField(path: string): [string, string] {
  const i = path.indexOf(".");
  return i < 0 ? [path, ""] : [path.slice(0, i), path.slice(i + 1)];
}

/** 엔티티 컴포넌트 필드 값 (없으면 undefined) */
export function fieldOf(components: Record<string, Component>, path: string) {
  const [c, f] = splitField(path);
  return Object.hasOwn(components, c) && Object.hasOwn(components[c], f) ? components[c][f] : undefined;
}

/** 엔티티가 이 컴포넌트를 가졌는가 (봇·테스트용 헬퍼) */
export const has = (e: { components: Record<string, Component> }, name: string) => Object.hasOwn(e.components, name);

/** 정의가 쓰는 시스템 이름 (씬 포함). 조립은 검증 전에 부르므로 모양이 틀린 값은 건너뛴다 (검증기가 따로 거부한다) */
export function usedSystems(def: GameDef): string[] {
  const names = new Set<string>();
  const scenes: unknown[] = typeof def.scenes === "object" && def.scenes !== null ? Object.values(def.scenes) : [];
  const lists: unknown[] = [def.systems, ...scenes.map((sc) => (typeof sc === "object" && sc !== null ? (sc as { systems?: unknown }).systems : undefined))];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const s of list as unknown[]) {
      const use = typeof s === "object" && s !== null ? (s as { use?: unknown }).use : undefined;
      if (typeof use === "string") names.add(use);
    }
  }
  return [...names];
}

/** 쓰는 시스템의 전용 컴포넌트(system() 의 components)를 components 에 넣은 정의. 조립(npm run assemble)과 손으로 만든 정의(테스트)가 쓴다.
 *  게임이 같은 이름을 선언했거나 두 시스템의 컴포넌트 이름이 겹치면 errors */
export function withSystemComponents(def: GameDef, systems: SystemRegistry): { def: GameDef; errors: string[] } {
  const components = { ...def.components };
  const owner = new Map<string, string>();
  const errors: string[] = [];
  for (const use of usedSystems(def)) {
    const decls = Object.hasOwn(systems, use) ? systems[use].components : undefined;
    for (const [name, decl] of Object.entries(decls ?? {})) {
      if (owner.has(name)) errors.push(`components.${name}: 시스템 ${owner.get(name)} 와 ${use} 의 전용 컴포넌트 이름이 겹친다`);
      else if (Object.hasOwn(components, name)) errors.push(`components.${name}: 시스템 ${use} 의 전용 컴포넌트다 (게임에서 선언하지 않는다)`);
      else {
        owner.set(name, use);
        components[name] = { ...decl.fields };
      }
    }
  }
  return { def: owner.size ? { ...def, components } : def, errors };
}

/** 스모크 계약의 표시 컴포넌트: 엔진 밖(브라우저 스모크)이 읽는다 (docs/reference/testing.md) */
const MARKER_COMPONENTS = ["player"];

/**
 * 안 쓰이는 게임 컴포넌트 (계약 테스트가 막는다). code 는 게임 폴더의 TS 코드(생성물 제외)를 이어 붙인 글.
 * 쓰인다 = 정의의 어느 값(시스템 with·camera.follow·HUD 등)이 그 이름이나 "이름.필드" 를 가리키거나, 게임 코드가 `C.이름`·`F.이름` 이나 문자열 "이름"·"이름.필드" 를 쓴다.
 * 값이 우연히 같은 문자열이면 쓰인 것으로 본다 (틀린 오류를 내지 않는 쪽)
 */
export function unusedComponents(def: GameDef, systems: SystemRegistry, code: string): string[] {
  const owned = new Set(usedSystems(def).flatMap((use) => Object.keys((Object.hasOwn(systems, use) ? systems[use].components : undefined) ?? {})));
  const values = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === "string") values.add(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (typeof v === "object" && v !== null) Object.values(v).forEach(walk);
  };
  walk({ ...def, images: undefined, sprites: undefined });
  const errors: string[] = [];
  for (const name of Object.keys(def.components ?? {})) {
    if (owned.has(name) || MARKER_COMPONENTS.includes(name)) continue;
    const attached = Object.values(def.prefabs).some((p) => p.components !== undefined && Object.hasOwn(p.components, name));
    // 게임 코드가 쓴다: C.이름 · F.이름(.필드) 상수, 또는 문자열 "이름" · "이름.필드" (엔진 함수는 문자열도 받는다)
    const inCode = new RegExp(`\\b[CF](?:\\.${name}\\b|\\["${name}"\\])|["'\`]${name}(?:\\.\\w+)?["'\`]`).test(code);
    const inDef = [...values].some((s) => s === name || s.startsWith(`${name}.`));
    if (!attached && !inCode) errors.push(`components.${name}: 어느 프리팹에도 붙지 않고 게임 코드도 쓰지 않는다 (지운다)`);
    else if (!inDef && !inCode) errors.push(`components.${name}: 프리팹에 붙어 있지만 어느 시스템 파라미터·게임 코드도 읽지 않는다 (지우거나, 읽는 시스템의 with 에 적는다)`);
  }
  return errors;
}
