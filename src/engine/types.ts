// 엔진의 모든 데이터 타입. 상태(State)는 반드시 JSON 직렬화 가능해야 한다 (결정론/리플레이/해시의 기반).

export type Vec = { x: number; y: number };
export type Scalar = number | string | boolean;

export interface Entity {
  id: number;
  prefab: string;
  tags: string[];
  pos: Vec;
  vel: Vec; // 초당 픽셀
  size: Vec; // rect: w/h, circle: x = 지름
  shape: "rect" | "circle";
  color: string;
  sprite?: string; // def.sprites 또는 def.animations 의 이름. 있으면 shape/color 대신 그림을 size 크기로 그린다
  data: Record<string, Scalar>; // 엔진 예약 키: onGround, facing(-1|1), animStart(애니메이션 시작 틱)
}

export type Status = "playing" | "won" | "lost";

export interface GameEvent {
  tick: number;
  type: string;
  a?: number;
  b?: number;
  x?: number; // 이벤트 위치 (a 엔티티의 위치). 파티클 등 연출용
  y?: number;
}

export interface State {
  tick: number;
  scene: string; // 현재 씬 이름 (scenes 가 없으면 "")
  sceneTick: number; // 현재 씬에 들어온 뒤 지난 틱
  seed: number;
  rng: number; // RNG 내부 상태 (State에 포함 → 스냅샷만으로 완전 복원)
  nextId: number;
  status: Status;
  vars: Record<string, number>;
  entities: Entity[];
  events: GameEvent[]; // 이번 틱에 발생한 이벤트
}

export interface SystemRef {
  use: string; // 시스템 이름 (빌트인 또는 게임 전용)
  with?: Record<string, unknown>; // 시스템 파라미터
}

export interface HudItem {
  text: string; // "{score}" 같은 vars 템플릿
  x: number;
  y: number;
  align?: "left" | "center" | "right";
  size?: number; // 글자 크기 px, 기본 16
  color?: string; // 기본 #fff
}

export interface ActionDef {
  keys: string[]; // 키보드 KeyboardEvent.key
  /** 게임패드 버튼: A B X Y LB RB LT RT Back Start LS RS Up Down Left Right, 스틱: LStickLeft/Right/Up/Down.
   *  left/right/up/down 액션은 지정하지 않으면 D-패드 + 왼쪽 스틱이 자동 매핑된다 */
  pad?: string[];
  /** 마우스 버튼 (left|middle|right). 터치 화면에서는 캔버스 터치가 left 다 */
  mouse?: string[]; // "left" | "middle" | "right"
}

/** 씬: 게임 정의의 일부를 덮어쓴다. 씬에 들어갈 때 엔티티를 새로 만들고 vars 를 덮어쓴다 */
export interface SceneDef {
  world?: GameDef["world"];
  camera?: GameDef["camera"];
  tilemap?: TilemapDef;
  initial?: GameDef["initial"];
  systems?: SystemRef[];
  hud?: HudItem[];
  vars?: Record<string, number>; // 씬 진입 시 이 값들로 덮어씀 (나머지 vars 는 이어짐)
  bgm?: string; // music 이름. 없으면 게임의 bgm
  onWin?: string; // status 가 won 이 되면 이 씬으로 (없으면 게임 승리로 종료)
  onLose?: string; // status 가 lost 가 되면 이 씬으로 (없으면 게임 패배로 종료)
}

export interface AnimDef {
  frames: string[]; // sprites 이름들
  fps: number;
  loop?: boolean; // 기본 true. false 면 마지막 프레임에서 멈춤
}

export interface ParticleDef {
  count: number;
  speed: number[]; // [min, max] px/s
  life: number; // 초
  size?: number; // px, 기본 4
  colors: string[];
  gravity?: number; // px/s²
  angle?: number; // 발사 중심 각도(도), 기본 -90(위). spread 와 함께
  spread?: number; // 퍼짐 각도(도), 기본 360
}

export interface MusicDef {
  bpm: number;
  stepsPerBeat?: number; // 음표 한 칸 = 1/stepsPerBeat 박, 기본 2
  loop?: boolean; // 기본 true
  voices: { wave: SoundDef["wave"]; notes: string; volume?: number }[]; // notes: "C4 E4 G4 - _ ..." (- 쉼표, _ 앞 음 늘이기)
}

export interface GameDef {
  $schema?: string; // 에디터용 JSON Schema 경로
  id: string;
  title: string;
  description?: string;
  tickRate: number;
  world: { width: number; height: number; background: string };
  actions: Record<string, ActionDef>; // 액션 이름 → 키보드/게임패드/마우스
  vars: Record<string, number>;
  prefabs: Record<string, Partial<Omit<Entity, "id" | "prefab">>>;
  initial: { prefab: string; pos: Vec }[];
  systems: SystemRef[]; // 매 틱 이 순서대로 실행
  hud?: HudItem[];
  /** 캔버스(화면) 크기. 없으면 world 크기. world 보다 작으면 camera 로 스크롤 */
  view?: { width: number; height: number };
  camera?: { follow: string }; // 이 태그를 가진 첫 엔티티를 따라감
  sprites?: Record<string, SpriteDef>;
  tilemap?: TilemapDef;
  sounds?: Record<string, SoundDef>;
  /** 이벤트 타입 → 사운드 이름. 브라우저에서만 재생 (시뮬레이션에 영향 없음) */
  sfx?: Record<string, string>;
  animations?: Record<string, AnimDef>;
  particles?: Record<string, ParticleDef>;
  /** 이벤트 타입 → 파티클 이름. 이벤트 위치에서 터진다. 브라우저에서만 (시뮬레이션에 영향 없음) */
  fx?: Record<string, string>;
  music?: Record<string, MusicDef>;
  bgm?: string; // 기본 배경음악 (music 이름)
  scenes?: Record<string, SceneDef>;
  startScene?: string; // scenes 가 있으면 필수
  /** 브라우저 localStorage 에 저장할 vars (최고 점수 등). 다음 판 시작 시 이 값으로 시작 */
  save?: { vars: string[] };
  /** true 면 마우스/터치 위치가 ctx.pointer 로 시뮬레이션에 들어간다 (월드 좌표) */
  pointer?: boolean;
}

/** 픽셀아트를 문자열로 정의. 각 문자는 palette 의 색, "." 은 투명. AI가 텍스트로 직접 그릴 수 있다 */
export interface SpriteDef {
  pixels: string[];
  palette: Record<string, string>;
}

export interface TileDef {
  solid?: boolean; // 통과 불가
  hazard?: boolean; // 닿으면 moveAndCollide 가 hazardEvent 발생
  color?: string;
  sprite?: string;
  prefab?: string; // 스폰 마커: 시작 시 이 칸 중앙에 프리팹 스폰, 타일 자체는 빈 칸
}

/** rows 의 각 문자가 legend 의 타일. " " 과 "." 은 빈 칸 */
export interface TilemapDef {
  tileSize: number;
  legend: Record<string, TileDef>;
  rows: string[];
}

/** 간단한 신스 효과음 */
export interface SoundDef {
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

export interface Ctx {
  def: GameDef;
  state: State;
  input: ReadonlySet<string>; // 이번 틱에 눌린 액션 이름
  pointer?: Vec; // def.pointer 일 때 마우스/터치 월드 좌표 (입력 토큰 "@x,y" 에서 파싱)
  rng: Rng;
  dt: number;
  spawn(prefab: string, overrides?: Partial<Entity>): Entity;
  destroy(id: number): void;
  emit(type: string, a?: number, b?: number): void;
  byTag(tag: string): Entity[];
  get(id: number): Entity | undefined;
  goto(scene: string): void; // 이번 틱이 끝나면 씬 전환
}

export type System = (ctx: Ctx, params: any) => void;
export type SystemRegistry = Record<string, System>;
