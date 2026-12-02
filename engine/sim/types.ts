// 엔진의 모든 데이터 타입. 상태(State)는 반드시 JSON 직렬화 가능해야 한다 (결정론/리플레이/해시의 기반).
import type { EcsStore, SystemTable } from "./ecs.ts";
import type { SystemDef } from "./params.ts";

export type Vec = { x: number; y: number };
export type Scalar = number | string | boolean;
/** 전역 값 (state.vars·game.json vars): 이름 → 숫자·문자열·참거짓. 게임 코드는 components.gen.ts 의 vars(ctx.game) 로 타입이 붙은 채 읽고 쓴다 */
export type Vars = Record<string, Scalar>;

/** 컴포넌트 하나의 값. 필드 이름 → 값. 필드와 타입은 game.json components (또는 빌트인 컴포넌트) 가 정한다 */
export type Component = Record<string, Scalar>;
/** 문서 주제: 그 차원의 게임을 만드는 세션만 읽는 카탈로그에 나온다 (없으면 공통) */
export type Topic = "2d" | "3d";

/** 컴포넌트 선언: 필드 기본값 + 한 줄 설명 (빌트인 컴포넌트와 시스템 전용 컴포넌트) */
export interface ComponentDecl {
  fields: Component;
  doc: string;
  /** "3d" 면 3D 문서(schema/systems-3d.md)에만 (2D 게임만 만드는 세션이 읽지 않게), "2d" 면 2D 문서(schema/systems-2d.md)에만 나온다 */
  topic?: Topic;
  /** 프리팹 이름 목록 필드 (공백으로 나눈 이름들, 예 "rock rock rock_big"). 시스템 전용 컴포넌트에만 적용: 검증기가 각 이름이 있는 프리팹인지 보고, 그 씬에서 생길 수 있는 프리팹으로 센다 */
  prefabFields?: string[];
}

/** 충돌 모양. 위치(pos)가 가운데. rect: 가로 w·세로 h, circle: w = h = 지름 */
export interface Collider {
  shape: "rect" | "circle";
  w: number;
  h: number;
}

export interface Entity {
  id: number;
  prefab: string;
  /** 컴포넌트 이름 → 값. 필드 없는 컴포넌트({})는 태그 역할 (시스템의 tag 파라미터로 고른다) */
  components: Record<string, Component>;
  pos: Vec;
  vel: Vec; // 초당 픽셀
  collider: Collider;
  color: string;
  sprite?: string; // def.sprites 또는 def.animations 의 이름. 있으면 collider 모양/color 대신 그림을 원래 크기로 그린다 (collider 의 가로 가운데·아래쪽 맞춤)
  /** 바라보는 방향 -1|1. 없으면 렌더러가 vel.x 로 좌우 반전을 정한다 (motionState·patrol 이 갱신) */
  facing?: number;
  /** moveAndCollide 가 갱신. 바닥에 서 있으면 true */
  onGround?: boolean;
  /** 현재 애니메이션을 시작한 sceneTick (sprite 가 바뀐 틱이 끝날 때 엔진이 갱신. 같은 그림을 처음부터 다시 돌리려면 시스템이 직접 sceneTick 을 쓴다) */
  animStart?: number;
}

/** 프리팹: 엔티티 기본값. components 의 각 값은 컴포넌트 기본값을 덮어쓴다 */
export interface PrefabDef {
  /** 이 프리팹을 이어받는다. 적은 값만 덮어쓰고, components 는 컴포넌트별로 필드를 합친다 */
  extends?: string;
  /** 함께 생성되는 자식들. 자식은 빌트인 parent 컴포넌트를 받고 followParent 가 부모를 따라가게 한다 */
  children?: { prefab: string; offset?: Vec; flip?: boolean }[];
  components?: Record<string, Component>;
  /** 벡터·collider 는 항목별로: 안 적은 항목은 extends 부모 값, 없으면 기본값 (pos·vel 0, collider rect 16×16) */
  pos?: Partial<Vec>;
  vel?: Partial<Vec>;
  collider?: Partial<Collider>;
  color?: string;
  sprite?: string;
  facing?: number;
  /** 그리는 순서: 클수록 위에 그린다 (기본 0, 같으면 생성 순). 그리기 전용 (시뮬레이션·해시와 무관) */
  z?: number;
}

export type Status = "playing" | "won" | "lost";

/** 카메라: 화면 좌상단의 월드 좌표 + 배율 (zoom 2 = 두 배로 크게 보임, 화면에 보이는 월드 크기는 view / zoom) */
export interface Camera {
  x: number;
  y: number;
  zoom: number;
  /** camera.rooms 를 쓰는 씬: 지금 머무는 방의 번호 (rooms 안 순서, 월드면 없음). 겹친 곳에서 이 방에 머문다 */
  room?: number;
  /** camera.orbit 이 있는 씬에서만: 3D 카메라가 바라보는 점 (따라가는 엔티티의 가운데). 그때 x·y 는 0, zoom 은 1 이다 (화면 층은 카메라 없이 화면 좌표) */
  look?: { x: number; y: number; z: number };
  /** camera.orbit.avoid 가 있는 씬에서만: 벽·땅에 막혀 당긴 눈까지의 거리 (막히지 않으면 orbit.distance) */
  reach?: number;
  /** camera.perPlayer 씬에서만: 2번부터의 플레이어 카메라 (n번은 players[n - 2]). 이 카메라는 1번 플레이어의 것이다 */
  players?: Camera[];
}

export interface GameEvent {
  tick: number;
  type: string;
  a: number; // 이벤트의 엔티티 번호 (없으면 0: 엔티티 번호는 1 부터라 ctx.alive·locate·get 이 늘 없음으로 본다)
  b: number; // 상대 엔티티 번호 (충돌·밟기 등의 짝, 없으면 0)
  x?: number; // 이벤트 위치 (a 엔티티의 위치). 파티클 등 연출용
  y?: number;
}

export interface State {
  tick: number;
  scene: string; // 현재 씬 이름 (scenes 가 없으면 ""). 씬을 올렸으면(ctx.push) 맨 위 씬
  /** 현재 씬에 들어온 뒤 지난 틱 = 씬의 시계. 아래에 깔려 멈춘 동안은 흐르지 않으므로, 씬 안의 주기(N틱마다)·시각 기록(animStart 등)은 tick 이 아니라 이것으로 센다 */
  sceneTick: number;
  /** 현재 씬 아래에 깔려 멈춘 씬들 (맨 아래부터). ctx.push 가 지금 씬을 여기에 넣고 ctx.pop 이 꺼내 이어 간다 */
  below: SceneBelow[];
  /** 화면(카메라) 좌상단 월드 좌표와 배율. 매 틱 시스템이 끝난 뒤 엔진이 camera.follow 목표와 camera.zoom 변수 값으로 부드럽게 옮기고, 씬에 들어갈 때와 씬 첫 틱이 끝날 때는 바로 맞춘다 (첫 틱에 게임 규칙이 시작 위치를 옮길 수 있다).
   *  화면에 보이는 것·화면 밖 판정·포인터 월드 좌표가 모두 이 값을 쓴다 (흔들림만 렌더 전용으로 더한다) */
  camera: Camera;
  seed: number;
  rng: number; // RNG 내부 상태 (State에 포함 → 스냅샷만으로 완전 복원)
  nextId: number;
  status: Status;
  vars: Vars;
  /** 플레이어별 값 (game.json players.vars 의 사본을 플레이어마다 하나씩, players 가 없는 게임은 빈 배열). n번 플레이어는 players[n - 1]. 게임 코드는 components.gen.ts 의 playerVars(ctx.game, n) */
  players: { vars: Vars }[];
  /** ECS 저장소 (아키타입 테이블 + 열 배열). 읽을 때는 ecs.ts 의 entities()/dumpState() */
  ecs: EcsStore;
  events: GameEvent[]; // 이번 틱에 발생한 이벤트
  held: string[]; // 지난 틱에 눌려 있던 액션 (이름 순, 2번 플레이어부터는 "2:jump" 꼴). ctx.pressed·released 를 계산한다
  /** 진입·이탈 이벤트를 쓰는 overlap 마다 지난 틱에 겹친 쌍 [a, b, a, b, …] (번호 순). 키는 "a>b>event>enterEvent>exitEvent". 씬에 들어가면 비운다 */
  touching: Record<string, number[]>;
  /** 진행 저장 슬롯마다 저장된 판의 vars 사본, 빈 슬롯은 null (game.json save.slots 개, n번 슬롯은 saves[n - 1]). 타이틀의 "이어하기"·슬롯 화면이 읽는다. ctx.save 가 채운다 */
  saves: (Vars | null)[];
  /** 지금 곡과 그 곡이 시작된 tick (씬 bgm 이 바뀐 틱에 엔진이 바꾼다, 곡이 없으면 없음. 올린 씬이 다른 곡을 틀었다 내리면 아래 곡은 처음부터). 게임 코드는 ctx.music 으로 읽는다 */
  music?: { name: string; start: number };
  /** 월드 스트리밍 (씬 stream 이 있을 때만): gone = 처음 배치 항목 중 게임이 없앤 것의 번호 (번호 순). 그 칸을 다시 올릴 때 만들지 않는다. 씬에 들어가면 비운다 */
  stream?: { gone: readonly number[] };
}

/** 음악 시계 (ctx.music, 상태가 아니라 상태에서 계산한 값): 지금 곡이 시작된 뒤 흐른 시간. 시뮬레이션 틱으로 세므로 결정론적이고, 브라우저가 곡 재생 위치를 이것에 맞춘다 */
export interface MusicClock {
  name: string;
  seconds: number; // 곡이 시작된 뒤 지난 시간 (반복해도 계속 는다)
  /** bpm 이 있는 곡이면 지난 박 수 ((seconds - offset) × bpm / 60, 첫 박 전이면 음수). 정수를 넘는 틱이 박자 */
  beat?: number;
  /** 이번 틱에 every 박(기본 1, 0.5 면 반 박)마다의 박자가 왔나: 첫 박(beat 0)부터, 그 박을 처음 넘은 틱 하나에서만 true. bpm 이 없는 곡이면 늘 false */
  onBeat(every?: number): boolean;
}

/** 다른 씬 아래에 깔려 멈춘 씬 하나: 올리는 순간의 값 그대로 (엔티티·카메라·겹침 기억). vars·status·rng 는 씬끼리 함께 쓴다 */
export interface SceneBelow {
  scene: string;
  sceneTick: number;
  camera: Camera;
  ecs: EcsStore;
  touching: Record<string, number[]>;
  held: string[]; // 멈추는 틱에 눌려 있던 액션. 이어 갈 때 멈춘 동안 뗀 키가 released 로 나게 한다 (점프를 누른 채 멈췄다 떼고 돌아오면 뗀 것으로)
  stream?: { gone: readonly number[] };
}

export interface SystemRef {
  use: string; // 시스템 이름 (빌트인 또는 게임 전용)
  with?: Record<string, unknown>; // 시스템 파라미터
}

/** UI 스타일: 키트 프리팹(ui_button 등)과 widgets 의 모양. 안 적은 값은 엔진 기본값 */
export interface UiStyle {
  text?: { size?: number; color?: string }; // 버튼 글자
  button?: { w?: number; h?: number; color?: string; sprite?: string; outline?: string; gap?: number }; // sprite: 바탕 그림 (slice 그림, color 대신), outline: 포커스 테두리 색, gap: 메뉴에서 버튼 사이
  panel?: { color?: string; sprite?: string }; // 패널 바탕 (sprite: slice 그림, color 대신)
  slider?: { fill?: string; pad?: number }; // 슬라이더(ui_slider)의 채움 색, 채움과 가장자리 사이
  tip?: { w?: number; h?: number }; // 설명 상자(ui_tip) 크기 (바탕은 panel)
}

/** 버튼 위젯: 글 + 고르면 할 일 (goto·push·pop·emit 중 하나) */
export interface WidgetButton {
  text: string; // HUD text 처럼 {변수}·{@문자열 키}
  goto?: string; // 이 씬으로 간다
  push?: string; // 이 씬을 위에 올린다
  pop?: boolean; // 이 화면(올린 씬)을 내린다
  emit?: string; // 이 이벤트를 낸다 (a=버튼). 게임 시스템이 읽어 처리한다
  w?: number; // 너비 (기본: ui.button.w)
  focused?: boolean; // 처음 포커스 (menu 는 첫 버튼)
  tip?: string; // 포커스된 동안 설명 상자(ui_tip)에 보일 글 ({변수}·{@문자열 키})
}

/** 슬라이더 위젯: 숫자 변수 하나를 left/right·누르기·끌기로 바꾼다 (소리 크기 등) */
export interface WidgetSlider {
  var: string; // 바꿀 숫자 변수
  text?: string; // 위에 쓸 글 ({변수}·{@문자열 키})
  min?: number; // 기본 0
  max?: number; // 기본 100
  step?: number; // 한 번에 바뀌는 양 (기본 10)
  emit?: string; // 값이 바뀌면 내는 이벤트 (a=슬라이더)
  w?: number; // 너비 (기본: ui.button.w)
  focused?: boolean; // 처음 포커스
  tip?: string; // 포커스된 동안 설명 상자(ui_tip)에 보일 글
}

/** 목록 위젯: 게임이 만든 칸(자식 엔티티)을 줄지어 넘기는 상자 (키트 ui_list, 빌트인 list 컴포넌트·시스템) */
export interface WidgetList {
  w: number; // 보이는 상자 크기
  h: number;
  cols?: number; // 한 줄 칸 수 (기본 1)
  gap?: number; // 칸 사이 (기본 8)
  pad?: number; // 가장자리와 칸 사이 (기본 8)
}

/** 위젯: 키트 프리팹을 한 줄로 놓는다 (x, y = 가운데, 월드 좌표). panel·button·menu·slider·list 중 하나 */
export interface WidgetDef {
  x: number;
  y: number;
  panel?: { w: number; h: number; color?: string }; // 색 상자 (color 를 주면 스타일 대신 그 색: 화면을 어둡게 덮을 때)
  button?: WidgetButton;
  menu?: WidgetButton[]; // 버튼 세로 목록: 첫 버튼이 (x, y), 아래로 이어진다
  slider?: WidgetSlider;
  list?: WidgetList;
}

export interface HudItem {
  text?: string; // 글. "{score}" 는 vars 값, "{@title}" 은 locale.strings 의 지금 언어 글. text·repeat·bar 중 하나
  x: number;
  y: number;
  align?: "left" | "center" | "right";
  size?: number; // 글자 크기 px, 기본 16
  color?: string; // 기본 #fff
  shadow?: boolean; // 글자 그림자, 기본 true (밝은 바탕의 어두운 글은 false)
  icon?: string; // 글자 앞에 그릴 스프라이트 (글자 크기에 맞춤)
  repeat?: string; // 이 vars 값만큼 icon 을 반복해서 그림 (하트 목숨 등)
  /** 막대 (남은 시간·체력): x,y 가 왼쪽 위, 너비 w 중 vars[value]/vars[max] 만큼 color 로 채움. back: 빈 부분 색 (없으면 안 그림). vars[max] 가 0 이하면 막대 전체를 그리지 않는다 */
  bar?: { value: string; max: string; w: number; h: number; back?: string };
}

/** 배경 (렌더 전용). 하늘 그라데이션 + 시차(parallax) 스크롤 레이어 + 별 */
export interface BackdropDef {
  sky?: string[]; // 위→아래 그라데이션 색 (1개면 단색)
  layers?: {
    sprite: string;
    x?: number; // 첫 그림의 화면 x 오프셋 (px), 기본 0
    y: number; // 화면 y (px)
    scale?: number; // 스프라이트 확대 배율, 기본 1
    parallax?: number; // 카메라 대비 이동 비율 0(고정)~1(월드와 같이), 기본 0.5
    gap?: number; // 반복 간격 px
    drift?: number; // 자동 가로 흐름 px/s (구름)
    fillBelow?: string; // 레이어 아래를 채울 색 (언덕 아래 땅)
  }[];
  stars?: { count: number; colors: string[]; speed?: number; size?: number }; // speed: 세로 흐름 px/s
}

/** 방향 액션: 터치 이동 조작(touch.move)이 누르는 이름 (게임패드 D-패드·스틱도 같은 이름에 자동 매핑된다) */
export const DIR_ACTIONS: readonly string[] = ["left", "right", "up", "down"];

export interface ActionDef {
  keys: string[]; // 키보드 KeyboardEvent.key
  /** 게임패드 버튼: A B X Y LB RB LT RT Back Start LS RS Up Down Left Right, 스틱: LStickLeft/Right/Up/Down.
   *  left/right/up/down 액션은 지정하지 않으면 D-패드 + 왼쪽 스틱이 자동 매핑된다 */
  pad?: string[];
  /** 마우스 버튼 (left|middle|right) 또는 휠 한 칸 (wheelUp|wheelDown: 굴린 틱에 한 번 눌린다). 터치 화면에서는 캔버스 터치가 left 다 */
  mouse?: string[]; // "left" | "middle" | "right" | "wheelUp" | "wheelDown"
  /** 키 설정 화면에 보일 이름 ({@문자열 키} 를 쓸 수 있다). 없으면 액션 이름 */
  label?: string;
}

/** 모바일 터치 조작 (터치 기기·?touch=1 에서만 보인다). 누르면 그 액션 이름이 입력에 들어간다 (키보드와 같은 길) */
export interface TouchDef {
  /** 이동: stick = 조이스틱 (모양은 stick), dpad = 고정 방향키, sides = 아래 양쪽 모퉁이의 왼쪽·오른쪽 버튼 (좌우만 움직이는 게임), none = 없음 (캔버스 탭·끌기만). 둘 다 8방향으로 left/right/up/down 을 누른다 (조이스틱은 아날로그 ~x,y 도).
   *  없으면 방향 액션이 있고 pointer 게임이 아닐 때 stick */
  move?: "stick" | "dpad" | "sides" | "none";
  /** 조이스틱 모양: floating = 왼쪽 아래 아무 데나 대면 그 자리에 생기고 멀리 끌면 따라온다 (기본), fixed = 왼쪽 아래 늘 같은 자리 (받침 둘레를 대야 잡힌다) */
  stick?: "fixed" | "floating";
  /** 오른쪽 아래 버튼으로 둘 액션 (첫 번째가 구석의 큰 버튼, 나머지는 둘레). 이름은 액션 label. 없으면 방향도 마우스도 아닌 액션 모두 */
  buttons?: string[];
  /** 왼쪽 아래 버튼으로 둘 액션 (buttons 의 거울 자리: 첫 번째가 구석의 큰 버튼). move 가 "none" 일 때만 (왼쪽 아래가 비어 있을 때). 없으면 없음 */
  leftButtons?: string[];
}

/** 씬: 게임 정의의 일부를 덮어쓴다. 씬에 들어갈 때 엔티티를 새로 만들고 vars 를 덮어쓴다.
 *  다른 씬 위에 올린 씬(ctx.push)은 아래 씬 화면 위에 덧그린다: 바탕색은 칠하지 않고 backdrop·tilemap·hud 는 이 씬에 직접 적은 것만 그린다 */
export interface SceneDef {
  world?: GameDef["world"];
  camera?: GameDef["camera"];
  tilemap?: TilemapDef;
  initial?: GameDef["initial"];
  systems?: SystemRef[];
  hud?: HudItem[];
  widgets?: WidgetDef[];
  vars?: Vars; // 씬 진입 시 이 값들로 덮어씀 (나머지 vars 는 이어짐)
  players?: { vars?: Vars }; // 씬 진입 시 모든 플레이어의 값을 이 값들로 덮어씀
  bgm?: string; // music 이름. 없으면 게임의 bgm (다른 씬 위에 올린 씬이면 아래 씬의 음악이 이어진다)
  onWin?: string; // status 가 won 이 되면 이 씬으로 (없으면 게임 승리로 종료). 다른 씬 위에 올린 씬에서는 보지 않는다
  onLose?: string; // status 가 lost 가 되면 이 씬으로 (없으면 게임 패배로 종료). 다른 씬 위에 올린 씬에서는 보지 않는다
  /** 이 씬에서 플레이어 조작이 먹기 시작하는 sceneTick (출발 카운트다운처럼 처음 readyTicks 틱은 일부러 입력에 반응하지 않는다고 알린다. 기본 0). 게임 시스템이 읽어 그동안 조작을 막고, 브라우저 스모크 검사는 이만큼 기다린 뒤 입력 반응을 본다 */
  readyTicks?: number;
  /** 이 씬에서만 마우스 쓰는 법을 바꾼다 (없으면 게임의 값). 1인칭 게임(mouseLook)의 메뉴·키패드 씬은 "mouseLook": false, "pointer": true 로 마우스를 풀고 버튼을 누른다 */
  mouseLook?: boolean;
  pointer?: boolean;
  /** 결과 화면 씬. 헤드리스/봇/sim 은 이 씬에 들어가면 판이 끝난 것으로 보고 이 값을 status 로 보고한다 */
  result?: "won" | "lost";
  backdrop?: BackdropDef;
  /** 이 씬의 어둠 색 (없으면 게임의 dark, #fff 면 어둠 없음) */
  dark?: string;
  light?: LightDef;
  /** 3D 지형 (높이맵, camera.orbit 씬) */
  terrain?: TerrainDef;
  /** 이 씬의 길 찾기 (없으면 게임의 nav) */
  nav?: NavDef;
  /** 이 씬의 월드 스트리밍 (없으면 게임의 stream) */
  stream?: StreamDef;
  transition?: TransitionDef; // 이 씬에 들어올 때의 화면 전환 (없으면 게임의 transition)
  /** 이 씬에서 이벤트가 나면 틀 화면 전환 (없으면 게임의 transitionOn) */
  transitionOn?: Record<string, TransitionDef>;
  /** 이 씬의 후처리: 게임의 post 를 통째로 바꾼다 ({} = 끔). 올린 씬은 화면 전체에 걸고, 올린 씬에 없으면 아래 씬의 것이 이어진다 */
  post?: PostDef;
  /** 이 씬의 터치 조작 (없으면 게임의 touch. 버튼 위젯이 있는 씬은 없음: 탭으로 고른다) */
  touch?: TouchDef;
  /** 이 씬의 마우스 커서 (없으면 게임의 cursor) */
  cursor?: CursorDef;
}

/** 마우스 커서 (렌더 전용, 시뮬레이션·해시와 무관): 브라우저 화살표 대신 그림을 포인터 자리에 화면 맨 위로 그린다. 터치·마우스 잠금(mouseLook) 중에는 그리지 않는다 */
export interface CursorDef {
  sprite: string; // 기본 그림 (sprites 이름, 원래 크기). 그림의 anchor 가 포인터 끝 (없으면 왼쪽 위)
  over?: Record<string, string>; // 컴포넌트 → 그림: 포인터가 그 컴포넌트를 가진 엔티티(충돌 상자) 위면 그 그림 (적은 순서대로 먼저 맞는 것, 예: { "button": "hand", "enemy": "sword" })
}

/** 화면 전환 효과 (렌더 전용, 시뮬레이션·해시와 무관). 씬이 바뀌면 앞 절반 동안 지난 화면을 덮고, 뒤 절반 동안 새 씬을 연다 (같은 씬을 다시 시작할 때도).
 *  transitionOn 의 이벤트로 틀면 앞 절반도 지금 화면 위에서 덮는다 (게임이 그 사이에 자리를 옮긴다) */
export interface TransitionDef {
  /** fade: color 로 어두워졌다 밝아짐, wipe: color 막이 왼쪽에서 덮고 오른쪽으로 빠짐, iris: 원이 닫혔다 열림 (이벤트로 틀면 그 위치로 닫힌다),
   *  pixelate: 화면이 굵은 픽셀로 뭉개지며 color 로, dissolve: 작은 칸들이 흩어지듯 color 로 덮였다 걷힘 */
  kind: "fade" | "wipe" | "iris" | "pixelate" | "dissolve";
  seconds?: number; // 전체 길이, 기본 0.5
  color?: string; // 기본 #000
}

/** 애니메이션: 그림을 차례로 바꾸는 프레임 애니메이션, 또는 뼈대 그림(rig)의 뼈를 움직이는 뼈대 애니메이션 */
export type AnimDef = FrameAnimDef | RigAnimDef | ModelAnimDef;

/** 모델 애니메이션: 모델 그림(sprites 의 model)을 그 glTF 에 든 클립 clip 으로 움직인다 (뼈대 애니메이션·모프 타깃) */
export interface ModelAnimDef {
  model: string; // sprites 의 모델 그림 이름
  clip: string; // glTF 애니메이션 이름
  loop?: boolean; // 기본 true. false 면 끝에서 멈춤
  speed?: number; // 빠르기 배율 (기본 1)
}

export interface FrameAnimDef {
  frames: string[]; // sprites 이름들
  /** 프레임 하나를 보여 주는 시간 (ms). 숫자면 모든 프레임이 같고, 배열이면 프레임마다 (frames 와 같은 길이, Aseprite 의 프레임별 길이) */
  frameMs: number | number[];
  loop?: boolean; // 기본 true. false 면 마지막 프레임에서 멈춤
}

/** 뼈대 애니메이션: rig(뼈대 그림)의 뼈마다 angle(도)·x·y 를 쉬는 자세에 더한다. 키는 [시간(0..1, seconds 에 대한 비율), 값] 쌍들, 키 사이는 ease 곡선 (기본 inOutSine) */
export interface RigAnimDef {
  rig: string; // sprites 의 뼈대 그림 이름
  seconds: number; // 한 바퀴 길이
  loop?: boolean; // 기본 true. false 면 마지막 키에서 멈춤
  ease?: string; // 키 사이 곡선 (tween 의 ease 이름)
  bones: Record<string, RigKeys>;
}

/** 뼈 하나의 키: [시간(0..1), 값] 쌍들 (시간 순). 루프는 1 의 값을 0 과 같게 두면 매끈하다 */
export interface RigKeys {
  angle?: number[][];
  x?: number[][];
  y?: number[][];
}

export interface ParticleDef {
  count?: number; // 한 번에 터지는 수 (fx 로 터뜨릴 때 필수, emitter 는 안 본다)
  speed: number[]; // [min, max] px/s
  lifespan: number; // 초
  size?: number; // px, 기본 4
  colors: string[];
  gravity?: number; // px/s²
  angle?: number; // 발사 중심 각도(도), 기본 -90(위). spread 와 함께
  spread?: number; // 퍼짐 각도(도), 기본 360
  blend?: Blend; // 섞는 방식, 기본 normal. add 면 겹칠수록 밝게 (불꽃·빛)
  stretch?: number; // 3D 씬에서 날아가는 쪽으로 size 의 몇 배 길이로 늘인다 (꼬리·궤적), 기본 1
  solid?: boolean; // 부딪히는 조각: solid 타일·강체(rigid·rigid3d 의 몸)·3D 바닥과 지형에 부딪혀 튀고 구르다 멈추고, 수명 끝에만 흐려진다 (파편·탄피·돌 부스러기). 화면 연출 전용이라 State·해시와 무관, 조각끼리는 부딪히지 않는다
  bounce?: number; // solid 조각의 탄성 (0 이면 안 튀고 1 이면 그대로), 기본 0.35
}

/** 섞는 방식: normal 덮기 (기본), add 더하기 (빛·네온, 겹칠수록 밝다), multiply 곱하기 (그림자·물감, 겹칠수록 어둡다), screen 스크린 (부드러운 빛) */
export type Blend = "normal" | "add" | "multiply" | "screen";

/** 배경음악: 음표로 적은 신스 곡(voices) 또는 오디오 파일 곡(file) */
export type MusicDef = SynthMusicDef | FileMusicDef;

export interface SynthMusicDef {
  bpm: number;
  stepsPerBeat?: number; // 음표 한 칸 = 1/stepsPerBeat 박, 기본 2
  loop?: boolean; // 기본 true
  voices: { wave: SynthSoundDef["wave"]; notes: string; volume?: number }[]; // notes: "C4 E4 G4 - _ ..." (- 쉼표, _ 앞 음 늘이기)
}

/** 오디오 파일 곡 (audio/<file>.ogg·mp3·wav). 재생 위치는 시뮬레이션의 음악 시계(ctx.music)를 따라간다 */
export interface FileMusicDef {
  file: string;
  bpm?: number; // 있으면 ctx.music.beat 를 센다 (리듬·박자 맞추기)
  offset?: number; // 첫 박이 나오는 곡 위치 (초), 기본 0
  loop?: boolean; // 기본 true
  loopStart?: number; // 반복 구간 시작 (초), 기본 0 (전주를 한 번만 틀 때)
  loopEnd?: number; // 반복 구간 끝 (초), 기본 곡 끝
  volume?: number; // 0..1, 기본 1
}

/** image 면 그 파일, bot·seed·seconds 중 하나라도 쓰면 bot 이 seed 로 seconds 초 플레이한 화면을 캡처 (기본: idle 이 아닌 마지막 봇, 시드 1, 3초) */
export interface ThumbnailDef {
  image?: "thumbnail.png";
  bot?: string;
  seed?: number;
  seconds?: number;
}

export interface GameDef {
  $schema?: string; // 에디터용 JSON Schema 경로
  /** game.json 형식 버전 (engine/sim/migrate.ts 의 SCHEMA_VERSION). game.json 에는 필수이고 조립이 옛 버전을 지금 버전으로 올린다 */
  schemaVersion?: number;
  id: string;
  title: string;
  description: string;
  /** 만든 사람 (게임 목록 카드에 보인다). 커뮤니티 게임(games/community/<id>)은 필수, 샘플 게임은 쓰지 않는다 */
  author?: string;
  /** 게임 목록 카드의 플레이어용 태그 3~6개 (장르·시점·그림체·분위기 등, engine/sim/game-tags.ts 의 공용 어휘에서 고른다) */
  tags?: string[];
  /** 게임 목록·링크 미리보기용 썸네일. 없으면 게임 첫 화면을 찍는다. 직접 이미지(games/<분류>/<id>/thumbnail.png) 또는 봇 플레이 캡처로 바꾼다 */
  thumbnail?: ThumbnailDef;
  tickRate: number;
  world: { width: number; height: number; background: string };
  actions: Record<string, ActionDef>; // 액션 이름 → 키보드/게임패드/마우스
  /** 전역 값: 이름 → 처음 값 (숫자·문자열·참거짓). 처음 값의 타입이 그 변수의 타입이다 (씬 덮어쓰기·저장 값도 같은 타입) */
  vars: Vars;
  players?: PlayersDef;
  /** 게임 전용 컴포넌트 선언: 이름 → { 필드: 기본값 }. 값의 타입이 필드 타입이다. {} 는 태그 */
  components?: Record<string, Component>;
  prefabs: Record<string, PrefabDef>;
  initial: { prefab: string; pos: Vec; vel?: Partial<Vec>; facing?: number }[]; // vel·facing 은 프리팹 값을 덮어씀
  systems: SystemRef[]; // 매 틱 이 순서대로 실행
  hud?: HudItem[];
  /** UI 스타일 (글자·버튼·패널의 크기와 색). 키트 프리팹과 widgets 가 이 모양으로 만들어진다 */
  ui?: UiStyle;
  /** 키트로 놓는 UI (패널·버튼·메뉴·슬라이더·목록 상자). 씬에 들어갈 때 initial 다음에 엔티티로 만든다 */
  widgets?: WidgetDef[];
  /** 캔버스(화면) 크기. 없으면 world 크기. world 보다 작으면 camera 로 스크롤 */
  view?: {
    width: number;
    height: number;
    /** true 면 창 비율이 view 와 다를 때 검은 띠 대신 view 둘레의 월드·배경을 더 그린다 (2D 만, 보이기만: 판정·해시는 view 그대로). view 는 늘 다 보이는 칸이 된다. HUD 는 x·y 가 view 의 왼쪽·가운데·오른쪽(위·가운데·아래) 1/3 중 어디냐에 따라 화면 가장자리·가운데에 붙는다 */
    expand?: boolean;
  };
  /** 화면이 따라갈 대상과 따라가는 방식 (state.camera). 2D 는 follow 엔티티 모두를, 3D(orbit)는 번호가 가장 작은 것을 */
  camera?: CameraDef;
  /** 2D 어둠: 월드 층(배경·타일·엔티티·파티클)에 곱하는 색 (#000 = 캄캄, #fff = 그대로). glow 컴포넌트를 가진 엔티티 둘레만 밝다. HUD 와 unlit 컴포넌트 엔티티는 어두워지지 않는다 */
  dark?: string;
  /** 3D 그림을 비추는 빛과 안개 (camera.orbit 이 있는 씬). 없으면 기본 빛 */
  light?: LightDef;
  /** 3D 지형 (높이맵, camera.orbit 씬) */
  terrain?: TerrainDef;
  /** 길 찾기 (ctx.path): 걸을 수 있는 곳을 정하는 값 (지형 기울기·땅 없는 칸·타일맵 solid 칸·blocks 를 피한다) */
  nav?: NavDef;
  /** 월드 스트리밍: 큰 월드에서 따라가는 엔티티 둘레만 올린다 */
  stream?: StreamDef;
  sprites?: Record<string, SpriteDef>;
  /** 가져온 PNG (생성물: `npm run assemble` 이 `images/<이름>.png` 에서 채운다. game.json 에 직접 쓰지 않는다) */
  images?: Record<string, ImageDef>;
  /** 가져온 오디오 파일 (생성물: `npm run assemble` 이 `audio/<이름>.ogg·mp3·wav` 에서 채운다. game.json 에 직접 쓰지 않는다) */
  audio?: Record<string, AudioFileDef>;
  /** 가져온 3D 모델 (생성물: `npm run assemble` 이 `models/<이름>.glb` 에서 채운다. game.json 에 직접 쓰지 않는다) */
  models?: Record<string, ModelDef>;
  tilemap?: TilemapDef;
  sounds?: Record<string, SoundDef>;
  /** 이벤트 타입 → 사운드 이름. 브라우저에서만 재생 (시뮬레이션에 영향 없음) */
  sfx?: Record<string, string>;
  animations?: Record<string, AnimDef>;
  particles?: Record<string, ParticleDef>;
  /** 이벤트 타입 → 파티클 이름. 이벤트 위치에서 터진다. 브라우저에서만 (시뮬레이션에 영향 없음). 계속 내려면 emitter 컴포넌트 */
  fx?: Record<string, string>;
  music?: Record<string, MusicDef>;
  bgm?: string; // 기본 배경음악 (music 이름)
  scenes?: Record<string, SceneDef>;
  startScene?: string; // scenes 가 있으면 필수
  locale?: LocaleDef;
  /** 저장. vars: 판이 바뀌어도 남는 변수들 (최고 점수·설정, 다음 판이 이 값으로 시작하고 진행을 불러와도 지금 값이 남는다).
   *  slots: 진행 저장 슬롯 수 (ctx.save·ctx.load 가 판 전체를 슬롯에 저장하고 불러온다). version: 옛 저장을 더는 이어 갈 수 없게 게임을 바꿨을 때 올리는 정수 (기본 1, 다른 버전의 저장은 빈 슬롯이 된다).
   *  from: 이 게임의 옛 id 들 (게임 id 를 바꿨을 때): 브라우저가 처음 열 때 새 id 에 없는 저장(변수·슬롯·키 설정)을 옛 id 에서 복사한다. 브라우저는 localStorage 에 둔다 */
  save?: { vars: string[]; slots?: number; version?: number; from?: string[] };
  /** 소리 크기(0~100, 효과음·음악 전체)를 담은 vars 이름. 게임 시스템이 그 변수를 바꾸면 바로 따라간다 (설정 화면, save.vars 에 넣으면 남는다). 브라우저 전용 */
  volume?: string;
  /** 음악만의 소리 크기(0~100)를 담은 vars 이름 (volume 과 곱한다). 브라우저 전용 */
  musicVolume?: string;
  /** 효과음만의 소리 크기(0~100)를 담은 vars 이름 (volume 과 곱한다). 브라우저 전용 */
  sfxVolume?: string;
  /** 시점 감도(%, 100 = 기본, 10~400 으로 잘라 쓴다)를 담은 vars 이름: mouseLook 의 마우스·터치 끌기가 이 배율로 돈다 (설정 화면 슬라이더, save.vars 에 넣으면 남는다). 브라우저가 입력 토큰에 곱해 넣으니 리플레이는 그대로다 */
  lookSpeed?: string;
  /** 키 설정 화면을 여는 이벤트 이름 (보통 설정 메뉴 버튼의 emit). 브라우저가 화면을 띄우고 바꾼 키를 저장한다 (시뮬레이션은 멈춰 있고, 입력은 여전히 액션 이름) */
  keySettings?: string;
  /** 기록 공유: 판이 끝나면 브라우저가 "기록 공유" 버튼을 띄운다. 그 판(시드·저장값·입력)을 담은 주소를 연 사람은 같은 판을 그대로 다시 본다. text 는 함께 보내는 글 ({변수}·{@키}) */
  share?: { text?: string };
  /** 최고 기록 고스트: finish 이벤트가 난 씬에서, 씬 시작부터 가장 빨리 닿은 판의 tag 엔티티를 이 브라우저에 씬마다 남겨 다음 판에 반투명하게 함께 그린다 (보이기만, 시뮬레이션과 상관없다) */
  ghost?: { tag: string; finish: string };
  /** 온라인 방 화면을 여는 이벤트 이름 (players.count 가 2 이상인 게임만). 브라우저가 두 기기를 직접 이어 같은 판을 돌린다 (기기마다 한 플레이어) */
  online?: string;
  /** 모바일 터치 조작 (조이스틱·방향키·버튼). 없으면 actions 에서 자동으로 만든다 */
  touch?: TouchDef;
  /** true 면 마우스/터치 위치가 ctx.pointer 로 시뮬레이션에 들어간다 (월드 좌표) */
  pointer?: boolean;
  /** 마우스 커서 그림 (렌더 전용). 없으면 브라우저 기본 화살표 */
  cursor?: CursorDef;
  /** true 면 캔버스를 누를 때 마우스를 잠그고 (포인터 잠금, Esc 로 풂) 민 거리가 ctx.mouseLook 으로 들어간다. 터치는 캔버스를 끌면 같은 값이 되고 (화면 크기에 맞춰 마우스 px 로 환산) 짧게 탭하면 마우스 left 다 (1인칭 시점) */
  mouseLook?: boolean;
  /** 엔티티를 그리는 순서: 늘 프리팹 z 순이고, 같은 z 안에서 "y" 면 발 자리(pos.y + h/2)가 위쪽인 것부터 (아래쪽이 앞을 가린다: 벨트스크롤·탑다운·아이소). 없으면 같은 z 안에서 번호(생성) 순 */
  drawOrder?: "y";
  backdrop?: BackdropDef;
  /** 이벤트 타입 → 화면 흔들림 세기(px). 브라우저 전용 */
  shake?: Record<string, number>;
  /** 이벤트 타입 → 히트스톱 ms: 그 이벤트가 난 틱 뒤 시뮬레이션을 잠깐 세운다 (때린 순간의 무게. 겹치면 긴 쪽, 온라인 판은 안 한다). 브라우저 전용 */
  hitStop?: Record<string, number>;
  /** 이벤트 타입 → 진동 ms (지원하는 휴대폰만, 남의 기록을 볼 때는 안 한다). 브라우저 전용 */
  vibrate?: Record<string, number>;
  /** 씬이 바뀔 때의 화면 전환 (씬마다 덮어쓸 수 있다). 브라우저 전용 */
  transition?: TransitionDef;
  /** 이벤트 타입 → 그 이벤트가 나면 트는 화면 전환 (죽음·되살아남·스테이지 클리어). 전환 중이면 새로 틀지 않는다. 브라우저 전용 */
  transitionOn?: Record<string, TransitionDef>;
  post?: PostDef;
}

/** 여러 플레이어: 입력은 플레이어마다 따로 들어오고 (2번부터 토큰 앞에 "2:"), 조종 대상은 빌트인 컴포넌트 pawn 의 player 번호로 고른다 */
export interface PlayersDef {
  count: number; // 플레이어 수 (1~4)
  /** 플레이어별 값: 이름 → 처음 값. 플레이어마다 사본을 갖는다 (state.players[n - 1].vars). 글에서는 {p1.score}, HUD repeat·bar 에서는 "p1.lives" */
  vars?: Vars;
  /** 한 키보드로 함께 할 때 2번 플레이어부터의 키: [2번의 { 액션: 키들 }, 3번의 …]. 여기 적은 키는 actions 의 keys(1번)에 쓰지 않는다. 게임패드는 꽂힌 순서대로 1번·2번… */
  keys?: Record<string, string[]>[];
}

/** 다국어 글. 글(HUD text)에서 `{@키}` 로 쓰면 지금 언어·지금 입력 장치의 문자열이 나온다. 고른 언어는 문자열 변수(langs 의 언어 코드)다 */
export interface LocaleDef {
  langs?: string[]; // 언어 코드 (예: ["ko", "en"]). 첫 번째가 기본 언어. 없으면 언어가 하나라 글을 문자열 하나로 적는다 (var 도 함께 뺀다)
  var?: string; // 지금 언어 코드(langs 의 하나)를 담은 문자열 vars 이름. 게임 시스템이 바꾸고, save.vars 에 넣으면 다음에도 남는다
  /** 키 → 글. 글 안에 `{변수}` 를 쓸 수 있다. 입력 장치마다 다른 글(조작 안내)은 { keys, touch, pad } 로 나눈다 */
  strings: Record<string, LocaleText | DeviceText>;
}

/** 언어별 글: langs 가 있으면 langs 와 같은 순서·같은 개수의 배열, 없으면 문자열 하나 */
export type LocaleText = string | string[];

/** 입력 장치마다 다른 글: keys(키보드·마우스)는 꼭, touch·pad 가 없으면 keys 의 글 */
export interface DeviceText {
  keys: LocaleText;
  touch?: LocaleText;
  pad?: LocaleText;
}

/** 사람이 마지막으로 쓴 입력 장치: keys = 키보드·마우스, touch = 터치 화면, pad = 게임패드. 브라우저만 알고 State 에는 없다 (보이는 글만 바뀐다) */
export type InputDevice = "keys" | "touch" | "pad";

/** 그림 하나: 픽셀아트(pixels+palette), 벡터(size+shapes), 가져온 PNG 의 한 조각(image+frame), 뼈대(size+bones), 3D 입체(solids), 또는 3D 모델(model) */
export type SpriteDef = PixelSpriteDef | VectorSpriteDef | ImageSpriteDef | RigSpriteDef | SolidSpriteDef | ModelSpriteDef;

/** 3D 모델 그림: 가져온 glTF `models/<model>.glb` (또는 .gltf). 원점은 엔티티의 발, 모델의 앞(+Z)이 엔진의 앞(+x)이 된다. camera.orbit 씬의 엔티티 sprite 로만 쓴다.
 *  움직임은 animations 의 { model, clip } (모델 애니메이션) */
export interface ModelSpriteDef {
  model: string;
  /** 모델 단위 1 이 월드 px 몇인가 (기본 1) */
  scale?: number;
  /** 모델의 모든 재질의 거칠기·금속성을 이 값으로 바꾼다 (없으면 glTF 재질 값) */
  rough?: number;
  metal?: number;
  /** 발 맞추기 (IK): 발 뼈 이름들. 지형 비탈에 선 엔티티는 그리는 자세에서 발을 땅 높이에 맞추고 엉덩이를 내린다 (다리는 발의 부모·조부모 뼈, 그리기만) */
  feet?: string[];
}

/** 가져온 3D 모델 (생성물: `npm run assemble` 이 `models/` 에서 채운다. game.json 에 직접 쓰지 않는다) */
export interface ModelDef {
  /** .glb 파일 (data URI) */
  src: string;
  /** 들어 있는 애니메이션 클립 이름 → 길이(초) */
  clips: Record<string, number>;
  /** 쉬는 자세의 크기 [x, y, z] (엔진 좌표, 모델 단위) */
  size: number[];
  /** 뼈(노드) 이름들 */
  bones: string[];
}

/** 3D 그림: 도형(상자·공·원기둥·원뿔)을 쌓아 만든 입체. 좌표는 x 오른쪽·y 앞(2D 화면의 아래쪽)·z 위이고, 원점은 엔티티의 발(pos 의 바닥)이다. 앞은 +x (look.angle 0).
 *  camera.orbit 이 있는 씬에서 엔티티 sprite 로만 쓴다 */
export interface SolidSpriteDef {
  solids: SolidPart[];
}

/** 입체 조각 하나. size 는 감싼 상자 [x, y, z] 크기 (공은 타원체, 원기둥·원뿔은 z 축으로 서 있다) */
export interface SolidPart {
  shape: "box" | "ball" | "cylinder" | "cone";
  size: number[];
  at?: number[]; // 조각 가운데 [x, y, z] (기본 [0, 0, 0])
  turn?: number[]; // 조각을 가운데 둘레로 돌리는 각도 [x 축, y 축, z 축] (도, x → y → z 순서로)
  color: string;
  /** 재질: 거칠기 0..1 (기본 1, 낮을수록 빛이 또렷하게 반사된다) 와 금속성 0..1 (기본 0, 높을수록 반사가 제 색을 띠고 하늘을 비춘다) */
  rough?: number;
  metal?: number;
}

/** 카메라 (2D). follow 컴포넌트를 가진 엔티티 모두를 감싼 상자의 가운데를 부드럽게 따라간다 (하나면 그 엔티티).
 *  orbit 이 있으면 3D 카메라: follow·focus·speed·orbit 만 쓴다 */
export interface CameraDef {
  /** 따라갈 엔티티의 컴포넌트 이름 */
  follow: string;
  /** 문자열 vars 이름: 값이 컴포넌트 이름이면 follow 대신 그 컴포넌트를 가진 엔티티를 따라간다 (빈 글이거나 그런 엔티티가 없으면 follow). 게임 시스템이 바꾸면 카메라가 speed 로 옮겨 간다 (보스 등장·연출) */
  focus?: string;
  /** 바라보는 쪽(facing)으로 px 만큼 앞을 보여 준다 */
  lookahead?: number;
  /** 아래로 움직이는(vel.y > 0) 동안 px 만큼 아래를 더 보여 준다 (떨어질 때 착지할 곳) */
  lookdown?: number;
  /** 따라갈 점을 이만큼(월드 px) 옮긴다 (예: y 음수면 대상이 화면 아래쪽에) */
  offset?: Vec;
  /** 화면 가운데의 이 크기(화면 px) 상자 안에서는 대상이 움직여도 카메라가 서 있다. 벗어난 만큼만 따라간다 */
  deadzone?: { width: number; height: number };
  /** 따라가는 빠르기 (초당, 기본 10. 클수록 빨리 붙는다). 숫자나 숫자 vars 이름 (게임이 바꾸면 연출용으로 천천히 옮겨 갈 수 있다. 변수 값이 0 이하면 기본값, 숫자는 양수만) */
  speed?: number | string;
  /** 따라가는 엔티티가 여럿이면 모두 화면 안쪽 margin(화면 px) 안에 들도록 줌을 줄인다 (minZoom 까지, 지금 방·월드보다 넓게 보이지 않을 만큼까지. zoom 변수 값보다 크게는 안 한다). 그래도 다 못 담으면 번호가 가장 작은 엔티티(주인공)를 margin 안에 둔다 */
  fit?: { margin: number; minZoom: number };
  /** 방(월드 px 사각형) 목록: 따라가는 엔티티(여럿이면 가운데)가 들어 있는 방 안에만 카메라가 머문다 (없으면 월드). 겹친 곳에서는 지금 방에 머물고, 처음엔 앞에 적은 방. 방을 옮기면 speed 로 옮겨 간다 */
  rooms?: CameraRoom[];
  /** 배율을 담은 vars 이름 (값 2 = 두 배로 크게, 게임 시스템이 그 변수를 바꾸면 부드럽게 따라간다. 없으면 1) */
  zoom?: string;
  /** 플레이어마다 카메라 (players.count 2 이상): n번 카메라는 pawn.player 가 n 인 follow 엔티티를 따라가고 (pawn 이 없으면 1번 것), speed·zoom·orbit 의 변수 이름이 players.vars 이름이면 그 플레이어의 값을 쓴다.
   *  1번은 state.camera, 2번부터는 state.camera.players. 온라인에서는 기기마다 제 플레이어의 카메라로 그린다 (화면 밖 판정·포인터는 1번 카메라) */
  perPlayer?: boolean;
  orbit?: OrbitDef;
  iso?: IsoDef;
}

/** 카메라가 머물 방: 왼쪽 위 (x, y) 와 크기 (월드 px). 보이는 크기보다 작은 쪽은 방의 왼쪽·위에 맞춘다 */
export interface CameraRoom {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 아이소메트릭 투영 (camera.iso): 위에서 본 바닥 평면(x·y, 게임 로직은 그대로)의 cell×cell 칸 하나를 화면에 tileW×tileH 마름모로 그린다.
 *  바닥 (x, y) 의 화면 자리 = ((x − y)·tileW/2, (x + y)·tileH/2) / cell. 포인터는 바닥 좌표로 되돌려 들어온다 */
export interface IsoDef {
  cell: number;
  tileW: number;
  tileH: number;
}

/** 3D 카메라: camera.follow 엔티티를 distance 만큼 떨어져 내려다보며 따라간다. 값은 숫자나 그 값을 담은 숫자 vars 이름 (게임이 변수를 바꾸면 카메라가 돈다) */
export interface OrbitDef {
  distance: number | string;
  pitch?: number | string; // 내려다보는 각도 (도, 0 = 수평, 90 = 바로 위에서, 기본 35)
  yaw?: number | string; // 카메라가 보는 방향 (도, look.angle 과 같은 각도: 0 = +x, -90 = 2D 화면처럼 위쪽(-y)을 본다, 기본 -90)
  fov?: number | string; // 세로 시야각 (도, 기본 40)
  /** 카메라가 뚫지 않을 상자 컴포넌트 이름: 바라보는 점과 눈 사이에 이 상자(collider × height)나 지형이 있으면 그 앞까지 당긴다 */
  avoid?: string;
}

/** 3D 지형 (높이맵). 충돌(move3d·standOnTerrain)과 그림이 같은 면을 쓴다 */
export interface TerrainDef {
  /** 칸 한 변의 길이 (월드 px) */
  cell: number;
  /** 칸 모서리의 높이 (z). 줄은 y 순서, 줄 안은 x 순서. 가로·세로가 칸 수 + 1. null 이 낀 칸은 땅이 없다 (구멍·낭떠러지) */
  heights: (number | null)[][];
  /** 땅 색 */
  color: string;
  /** 높이에 따른 색 띠: 면의 평균 높이가 above 이상이면 그 색 (above 오름차순) */
  bands?: { above: number; color: string }[];
  /** 땅 가장자리(구멍·월드 끝)의 옆면: z = to 까지 color 로 내려 그린다 (떠 있는 섬) */
  side?: { color: string; to: number };
}

/** 월드 스트리밍: 처음 배치(initial·타일맵 프리팹)를 한 변 cell 인 칸으로 나누고, camera.follow 엔티티에서 range 안에 걸친 칸의 것만 State 에 올린다 (시뮬레이션·그리기·물리가 그것만 본다).
 *  멀어진 것은 내리고 (지금 자리와 제 칸이 둘 다 range + 칸의 절반보다 멀 때), 칸이 다시 가까워지면 정의에서 새로 만든다: 옮겨진 것은 제자리·처음 값으로 돌아오고, 게임이 지운(ctx.destroy) 것은 다시 생기지 않는다.
 *  게임이 ctx.spawn 으로 만든 것은 내리지 않는다 (올린 엔티티의 자식으로 붙인 것은 부모와 함께 내린다). 프리팹 children 은 부모와 한 몸이다: 자식만 지우면 부모를 다시 올릴 때 함께 돌아온다.
 *  내린 엔티티와 겹쳐 있던 쌍은 지운 것과 같이 overlap 의 exitEvent 가 난다. 둘레는 camera.follow 엔티티 모두와 camera.focus 가 가리키는 엔티티 모두의 둘레다.
 *  올린 엔티티는 빌트인 컴포넌트 streamed 를 갖는다. 진행 저장은 항목 번호를 담으므로, 이 씬의 처음 배치를 바꾸면 save.version 을 올린다 */
export interface StreamDef {
  /** 칸 한 변 (월드 px) */
  cell: number;
  /** 따라가는 엔티티에서 이 거리(가로·세로 중 큰 쪽, 월드 px) 안에 걸친 칸을 올린다. show 가 없으면 화면에 보이는 거리보다 크게 */
  range: number;
  /** 이 거리 안에 걸친 칸은 올리지 않고도 처음 배치 그대로 그린다 (시뮬레이션·물리 없음: 멀리 보이는 건물·서 있는 차와 사람. 게임이 지운 것은 그리지 않는다). range 보다 크게, 보이는 거리(3D 안개 끝)쯤.
   *  그리기만 하므로 State·해시와 무관하다. 올라오는 순간 처음 모습 그대로 이어진다 */
  show?: number;
  /** 이 컴포넌트를 가진 처음 배치는 어디에 있든 늘 올려 둔다 (내리지 않는다): 물리 세계(space3d), 게임 규칙이 멀리서도 찾는 것(체크포인트·목적지) */
  always?: string[];
}

/** 길 찾기 (ctx.path) 가 걸을 수 있는 곳을 정하는 값. 지형(없으면 평평한 월드)에서 땅이 없거나 가파른 곳, 타일맵 solid 칸, 처음 배치의 blocks 엔티티 자리를 뺀다 */
export interface NavDef {
  /** 격자 한 칸 (월드 px): 걷는 몸 너비쯤. 작을수록 좁은 틈을 찾는다 */
  cell: number;
  /** 걷는 몸의 반지름: 벽·낭떠러지·상자에서 이만큼 떨어져 걷는다 (기본 0, 지형 쪽은 칸 단위로 올림) */
  radius?: number;
  /** 길을 막는 것: 처음 배치(initial·타일맵 프리팹)에서 이 컴포넌트를 가진 엔티티의 collider 자리 (움직이거나 나중에 생긴 것은 모른다) */
  blocks?: string[];
  /** 걸어 오르는 기울기 한도 (기본 1 = 45도, move3d 의 climb 과 같은 값을 적는다) */
  climb?: number;
  /** height.tall 이 이 값 이하인 blocks 는 막지 않는다 (기본 0, move3d 의 step 과 같은 값) */
  step?: number;
}

/** 3D 빛: 한 방향에서 오는 빛 + 고르게 밝히는 빛, 멀수록 색에 묻히는 안개 */
export interface LightDef {
  from?: number[]; // 빛이 오는 쪽 [x, y, z] (기본 [-0.4, 0.5, 0.8])
  ambient?: number; // 빛을 등진 면의 밝기 0..1 (기본 0.45)
  fog?: { color: string; start: number; end: number }; // 카메라에서 start 부터 흐려져 end 에서 color 가 된다
  /** 그림자: 바라보는 점 둘레 range(월드 px) 네모 안의 입체가 빛 반대쪽에 그림자를 드리운다. strength 0..1 (기본 0.7) 은 그림자 속에서 줄어드는 빛의 비율 */
  shadow?: { range: number; strength?: number };
  /** 빛의 색 (기본 #fff): 방향 빛과 고른 빛에 곱한다. 점광원(glow)·unlit 은 그대로라 어두운 빛에서 도드라진다 */
  color?: string;
  /** 낮밤: 숫자 변수 clock(0..1 을 돈다)의 값에 따라 이웃한 두 열쇠의 값을 섞는다 (마지막 열쇠 다음은 첫 열쇠). 시계는 게임 시스템이 돌린다 */
  cycle?: { clock: string; keys: LightKey[] };
}

/** 낮밤의 한 때: at(0 이상 1 미만, 오름차순)에서의 빛. 적지 않은 값은 light 의 값(하늘은 backdrop.sky) */
export interface LightKey {
  at: number;
  from?: number[];
  color?: string;
  ambient?: number;
  fog?: { color: string; start: number; end: number };
  /** 하늘 그라데이션 (backdrop.sky 를 대신한다. 열쇠끼리 색 수가 같아야 섞인다) */
  sky?: string[];
}

/** 뼈대(스켈레톤) 그림: size 상자 안에 뼈를 잇고, 뼈마다 조각 그림(픽셀아트·PNG·벡터)을 관절 둘레로 돌려 그린다. 뼈대 애니메이션(animations 의 rig)이 뼈를 움직인다. 엔티티 sprite 로만 쓴다 */
export interface RigSpriteDef {
  size: Vec;
  bones: RigBone[]; // 부모가 자식보다 앞에
}

export interface RigBone {
  name: string;
  parent?: string; // 없으면 뿌리: x·y 는 size 상자 좌표
  x: number; // 부모 관절에서 이 관절까지 (부모가 돌면 함께 돈다)
  y: number;
  angle?: number; // 쉬는 자세 각도 (도, 시계 방향, 부모에 더해짐)
  sprite?: string; // 이 뼈에 붙는 조각 그림 (sprites 이름, 뼈대 그림은 안 됨)
  pivot?: number[]; // 조각 그림에서 관절에 놓일 점 [x, y] (기본 가운데)
  z?: number; // 그리는 순서 (클수록 위, 같으면 bones 순서)
}

/** 가져온 오디오 파일 하나: src 는 data URI (게임은 HTML 파일 하나라 함께 싣는다) */
export interface AudioFileDef {
  src: string;
}

/** 가져온 PNG 하나: src 는 data URI (게임은 HTML 파일 하나라 함께 싣는다), 크기는 px */
export interface ImageDef {
  src: string;
  width: number;
  height: number;
}

/** PNG `images/<image>.png` 의 frame [x, y, w, h] (px) 조각. 항목 파일에서 frame 을 빼면 조립이 그림 전체로 채운다 */
export interface ImageSpriteDef {
  image: string;
  /** camera.iso 씬에서 엔티티 pos 의 화면 자리에 놓을 그림 안의 점 [x, y] px (없으면 아래 가운데). 아이소 블록·건물의 바닥 가운데 */
  anchor?: number[];
  frame: number[]; // [x, y, w, h] (game.gen.json 을 읽은 타입이 number[] 라 튜플로 좁히지 않는다. 검증기가 4개를 확인)
  /** true 면 늘리고 줄일 때 픽셀 사이를 부드럽게 섞는다 (그린 그림·고해상도 일러스트). 없으면 픽셀을 선명하게 (도트) */
  smooth?: boolean;
  /** 9분할 [왼, 위, 오른, 아래] px: 그 테두리는 그대로 두고 가운데만 늘린다. 이 그림을 쓴 엔티티는 collider 상자를 채운다 (패널·버튼). 엔티티 sprite 로만 쓰고 look.angle 로 돌리지 않는다 */
  slice?: number[];
}

/** 픽셀아트를 문자열로 정의. 각 문자는 palette 의 색, "." 은 투명. AI가 텍스트로 직접 그릴 수 있다 */
export interface PixelSpriteDef {
  pixels: string[];
  /** camera.iso 씬에서 엔티티 pos 의 화면 자리에 놓을 그림 안의 점 [x, y] px (없으면 아래 가운데). 아이소 블록·건물의 바닥 가운데 */
  anchor?: number[];
  palette: Record<string, string>;
  /** 9분할 [왼, 위, 오른, 아래] px (ImageSpriteDef.slice 와 같다) */
  slice?: number[];
}

/** 벡터 그림: size 상자(px) 좌표의 선·원·채운 다각형. 그릴 크기로 늘어나고(선 굵기도 함께) 어떤 배율에서도 매끈하다 (네온·와이어프레임·플랫·종이 공예) */
export interface VectorSpriteDef {
  size: Vec;
  /** camera.iso 씬에서 엔티티 pos 의 화면 자리에 놓을 그림 안의 점 [x, y] px (없으면 아래 가운데). 아이소 블록·건물의 바닥 가운데 */
  anchor?: number[];
  shapes: VectorShape[];
}

/** line: 꺾은선 [x1,y1,x2,y2,...] (closed 면 처음으로 닫음). circle: [cx,cy,r], width 가 있으면 고리, 없으면 채움. poly: 채운 다각형 [x1,y1,x2,y2,...] (점 3개 이상, 변이 서로 엇갈리지 않게) */
export interface VectorShape {
  line?: number[];
  closed?: boolean;
  circle?: number[]; // [cx, cy, r]
  poly?: number[];
  color: string;
  /** poly 만: 아래 색. 있으면 size 상자 위(color)에서 아래(color2)로 세로 그라데이션 (그림과 함께 돈다) */
  color2?: string;
  width?: number; // 선·고리 굵기 (size 상자 px), line 기본 1
}

/** 화면 후처리 (렌더 전용, 시뮬레이션·해시와 무관). 없으면 후처리 없이 바로 그린다 */
export interface PostDef {
  /** 밝은 부분이 번지는 빛. threshold: 이 밝기(0..1) 넘는 부분만, radius: 번짐 px */
  bloom?: { strength: number; threshold?: number; radius?: number };
  vignette?: number; // 가장자리 어둡게 0..1
  scanlines?: number; // CRT 가로줄 세기 0..1
  aberration?: number; // 색수차: 가장자리에서 RGB 가 벌어지는 px
  /** 이벤트 타입 → 그 위치에서 퍼지는 파문(화면 일그러짐) 세기 px */
  ripple?: Record<string, number>;
  /** 색 보정: 1 이 그대로. saturation 0 = 흑백, contrast 대비, brightness 밝기, tint 곱하는 색 (기본 #fff) */
  grade?: { saturation?: number; contrast?: number; brightness?: number; tint?: string };
  pixelate?: number; // 화면을 이 크기(게임 px)의 굵은 픽셀로
  curve?: number; // CRT 화면처럼 가장자리가 휘는 정도 0..1
  /** 이벤트 타입 → 화면 전체 번쩍임 (맞음·폭발). strength: color 로 덮는 정도 0..1 (기본 0.5), desaturate: 색을 빼는 정도 0..1 (기본 0), seconds 동안 사라진다 (기본 0.25) */
  flash?: Record<string, { color?: string; strength?: number; desaturate?: number; seconds?: number }>;
}

export interface TileDef {
  solid?: boolean; // 통과 불가
  /** 45° 경사: up 은 오른쪽으로 갈수록 올라감, down 은 내려감. moveAndCollide 가 표면을 따라 오르내린다 (아래·옆에서는 통과) */
  slope?: "up" | "down";
  /** 위에서만 밟히는 타일 (moveAndCollide 의 platforms 발판과 같은 규칙: 아래·옆에서는 통과, 위에서 내려오면 윗면에 착지) */
  platform?: boolean;
  hazard?: boolean; // 닿은 엔티티는 touchHazard 시스템이 이벤트로 알린다
  color?: string;
  sprite?: string; // 그림 또는 애니메이션 이름 (애니메이션 타일: 그 씬의 시계로 돈다)
  /** 이웃 칸 모양에 따라 그림을 고른다 (모서리·윗면 등). 맞는 규칙이 없으면 sprite */
  autotile?: AutotileDef;
  prefab?: string; // 스폰 마커: 시작 시 이 칸 중앙에 프리팹 스폰, 타일 자체는 빈 칸
  tags?: string[]; // 게임 규칙이 tileAt 으로 읽는 표시 (예: "water", "goal"). 엔진은 쓰지 않는다
}

/** 오토타일: rules 를 위에서부터 보고 처음 맞는 규칙의 그림을 쓴다.
 *  if 는 이웃 4칸(위·오른쪽·아래·왼쪽) 또는 8칸(위부터 시계 방향: 위·오른위·오른쪽·오른아래·아래·왼아래·왼쪽·왼위)의 모양:
 *  "1" 같은 무리, "0" 다른 칸, "*" 상관없음. 같은 무리 = 같은 문자이거나 join 에 든 문자, 맵 밖은 같은 무리로 본다 */
export interface AutotileDef {
  join?: string;
  rules: { if: string; sprite: string }[];
}

/** 그리기 전용 타일 층: 본 층(rows)과 같은 legend·tileSize 를 쓰고 충돌·마커는 없다 (autotile 은 이 층의 칸만 이웃으로 본다).
 *  z 가 0 보다 작으면 본 층 뒤, 0 이상이면 본 층 위에서 프리팹 z 가 그 이하인 엔티티를 덮는다 (전경). parallax: 0 고정 ~ 1 월드와 같이 (기본 1) */
export interface TileLayerDef {
  rows: string[];
  z: number;
  parallax?: number;
}

/** rows 의 각 문자가 legend 의 타일. " " 과 "." 은 빈 칸. rows 가 본 층(충돌·마커, 늘 모든 엔티티 아래), layers 는 그리기 전용 층 */
export interface TilemapDef {
  tileSize: number;
  legend: Record<string, TileDef>;
  rows: string[];
  layers?: TileLayerDef[];
}

/** 효과음: 신스(wave) 또는 오디오 파일(file) */
export type SoundDef = SynthSoundDef | FileSoundDef;

/** 오디오 파일 효과음 (audio/<file>.ogg·mp3·wav) */
export interface FileSoundDef {
  file: string;
  volume?: number; // 0..1, 기본 1
}

/** 간단한 신스 효과음 */
export interface SynthSoundDef {
  wave: "sine" | "square" | "triangle" | "sawtooth";
  freq: number;
  freqEnd?: number;
  duration: number; // 초
  volume?: number; // 0..1, 기본 0.2
}

export interface Rng {
  next(): number; // [0,1)
  int(min: number, max: number): number; // 양끝 포함
  range(min: number, max: number): number;
}

/** spawn 때 프리팹 값을 덮어쓸 수 있는 것 */
export interface SpawnOverrides {
  /** 이 엔티티 자리(pos·facing)에 만든다 (지우기 전에 부른다). 함께 준 pos·facing 이 이긴다 */
  at?: number;
  pos?: Partial<Vec>;
  vel?: Partial<Vec>;
  facing?: number;
}

/** 한 플레이어의 이번 틱 입력 (ctx.player(n)) */
export type PlayerInput = Pick<Ctx, "input" | "pressed" | "released" | "pointer" | "stick" | "mouseLook">;

export interface Ctx {
  def: GameDef;
  /** 이번 판의 전역 데이터 (State 의 tick·scene·sceneTick·vars·status·events 등, 순수 데이터라 스냅샷·리플레이·해시 그대로). ecs 저장소와 멈춘 씬(below)은 숨김: 엔티티는 tables·rows·get 과 spawn·destroy 로만 */
  game: Omit<State, "ecs" | "below" | "music">;
  /** 음악 시계 (지금 곡이 없으면 undefined). 박자에 맞춰 쏘기·리듬 판정은 이것으로 */
  music?: MusicClock;
  input: ReadonlySet<string>; // 이번 틱에 눌려 있는 액션 이름 (누르고 있으면 매 틱). input·pressed·released 는 누구든 누른 것 (플레이어가 여럿이면 모두 합친 것: 메뉴·일시정지), 한 플레이어의 것은 player(n)
  pressed: ReadonlySet<string>; // 이번 틱에 새로 눌린 액션 (지난 틱엔 안 눌림). 누르고 있어도 한 번 (한 칸 이동·메뉴 선택)
  released: ReadonlySet<string>; // 이번 틱에 뗀 액션 (지난 틱엔 눌림)
  pointer?: Vec; // def.pointer 일 때 마우스/터치 월드 좌표 (입력 토큰 "@x,y" 는 화면 좌표, 이번 틱 시작의 state.camera 로 월드 좌표를 만든다). pointer·stick 은 플레이어가 여럿이면 가진 플레이어 중 번호가 가장 작은 쪽 것
  /** 아날로그 스틱 (터치 조이스틱·게임패드 왼쪽 스틱을 기울인 방향과 세기, 길이 0~1, 아래가 +y). 기울이지 않았으면 undefined. 방향 액션(left/right/up/down)도 함께 눌린다 */
  stick?: Vec;
  /** def.mouseLook 일 때 이번 틱에 마우스(포인터 잠금)·터치 끌기로 민 거리 (마우스 px, 터치는 화면 짧은 변을 끌면 700, 둘 다 lookSpeed 배율. 오른쪽·아래가 +). 안 밀었으면 undefined. 1인칭 시점 돌리기 */
  mouseLook?: Vec;
  /** n번 플레이어(1부터)만의 입력. 조종 대상을 고르는 시스템은 엔티티의 pawn.player 로 이것을 읽는다 (pawn 이 없는 엔티티는 ctx 의 합친 입력). 없는 번호면 오류 */
  player(n: number): PlayerInput;
  rng: Rng;
  dt: number;
  /** 프리팹 생성. 번호는 바로 정해지고, 테이블에는 이 시스템이 끝난 뒤 들어간다 */
  spawn(prefab: string, overrides?: SpawnOverrides): number;
  /** 삭제. 자식·손자(parent.id)도 함께. 바로 get/alive 에서 사라지고, 테이블에서는 이 시스템이 끝난 뒤 빠진다 */
  destroy(id: number): void;
  /** 이벤트를 낸다. a·b 는 엔티티 번호 (안 주면 0 = 없음) */
  emit(type: string, a?: number, b?: number): void;
  /** 이번 틱에 지금까지 난 이벤트 중 이 종류들(여럿이면 난 순서대로). 시스템은 이벤트를 이것으로만 읽는다 */
  events(...types: string[]): GameEvent[];
  /** 이 컴포넌트들을 모두 가진 테이블들 (배열 인자는 "그중 하나라도", tags() 파라미터를 그대로 넘긴다). 시스템은 열(core(t).x, numCol(t, "health.hp"))을 행 번호로 순회한다.
   *  테이블 안은 번호 순, 테이블끼리는 아키타입 생성 순. 같은 시스템에서 destroy 한 행도 아직 들어 있다 (ctx.alive 로 확인) */
  tables(...components: (string | readonly string[])[]): SystemTable[];
  /** 같은 조건의 행들을 엔티티 번호(생성) 순서로. 순서가 결과를 바꾸는 시스템(충돌 쌍, 첫 번째 대상)에 쓴다 */
  rows(...components: (string | readonly string[])[]): { t: SystemTable; row: number }[];
  /** 엔티티 위치 (살아 있을 때) */
  locate(id: number): { t: SystemTable; row: number } | undefined;
  /** 읽기 쉬운 엔티티 복사본 (살아 있을 때). 고쳐도 저장소에 반영되지 않는다 */
  get(id: number): Entity | undefined;
  alive(id: number): boolean;
  /** 길 찾기 (game.json nav): from 에서 to 로 걸어가며 차례로 지나갈 점들 (마지막이 도착점, 곧장 걸어갈 수 있으면 점 하나, 이미 도착점이면 빈 목록). 못 걷는 자리는 가장 가까운 걸을 수 있는 자리로 옮겨서 찾고, 이어진 길이 없으면 to 에 가장 가까이 가는 길 */
  path(from: Vec, to: Vec): Vec[];
  /** 흐름장 (nav): to 로 가려면 from 에서 향할 쪽 (길이 1, 도착·길 없음은 0·0). 목표마다 한 번 계산 */
  flow(from: Vec, to: Vec): Vec;
  /** "컴포넌트.필드" 에 값을 쓴다. 컴포넌트가 없으면 기본값으로 붙인다 (이 시스템이 끝난 뒤 반영) */
  setField(id: number, path: string, value: Scalar): void;
  /** 컴포넌트를 붙인다 (이미 있으면 값만 덮어씀). 테이블 이동은 이 시스템이 끝난 뒤 */
  addComponent(id: number, component: string, values?: Component): void;
  /** 상태 머신: fsm.state 를 바꾸고 fsm.ticks=0, "fsm" 이벤트(a=id). 지금과 같은 상태면 아무것도 하지 않는다 (매 틱 불러도 된다). fsm 컴포넌트가 없으면 붙인다 */
  setFsm(id: number, state: string): void;
  /** 이번 틱이 끝나면 씬 전환 (아래에 깔린 씬도 모두 버린다). goto·push·pop 은 한 틱에 먼저 부른 하나만 따른다 */
  goto(scene: string): void;
  /** 이번 틱이 끝나면 지금 씬을 멈춰 둔 채 그 위에 scene 을 올린다 (일시정지·인벤토리·대화창). 올린 씬의 시스템만 돌고 아래 씬은 화면에 그대로 보인다. 이미 열려 있는 씬은 올릴 수 없다 */
  push(scene: string): void;
  /** 이번 틱이 끝나면 지금 씬(과 그 엔티티)을 버리고 바로 아래 씬을 멈춘 자리에서 이어 간다. 아래에 씬이 없으면 오류 */
  pop(): void;
  /** 진행 저장: 이번 틱이 끝난 판 전체(엔티티·깔린 씬·vars)를 슬롯(1 ~ save.slots)에 저장한다 (씬 전환도 끝난 뒤의 상태라, 일시정지 화면에서 pop 과 함께 부르면 게임 화면으로 돌아온 판이 저장된다). "save" 이벤트(a=슬롯)가 난다 */
  save(slot: number): void;
  /** 이번 틱이 끝나면 슬롯에 저장된 판으로 바꿔 거기서 이어 간다 (save.vars 변수와 슬롯 요약은 지금 값 그대로). 빈 슬롯(ctx.game.saves[slot - 1] 이 null)이면 오류.
   *  "load" 이벤트(a=슬롯)가 나고, 불러온 판의 첫 틱에는 "loaded" 이벤트(a=슬롯)가 있어 그 판의 시스템이 ctx.events 로 읽는다 (알림 띄우기 등) */
  load(slot: number): void;
}

/** 시스템 하나. params.ts 의 system() 으로 만든다 (파라미터 타입·검증·문서가 한 곳에서 나옴). */
export type System = SystemDef<unknown>;
export type SystemRegistry = Record<string, System>;
