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
  sprite?: string; // def.sprites 의 이름. 있으면 shape/color 대신 스프라이트를 size 크기로 그린다
  data: Record<string, Scalar>;
}

export type Status = "playing" | "won" | "lost";

export interface GameEvent {
  tick: number;
  type: string;
  a?: number;
  b?: number;
}

export interface State {
  tick: number;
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
}

export interface GameDef {
  $schema?: string; // 에디터용 JSON Schema 경로
  id: string;
  title: string;
  description?: string;
  tickRate: number;
  world: { width: number; height: number; background: string };
  actions: Record<string, { keys: string[] }>; // 액션 이름 → 키보드 키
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
  rng: Rng;
  dt: number;
  spawn(prefab: string, overrides?: Partial<Entity>): Entity;
  destroy(id: number): void;
  emit(type: string, a?: number, b?: number): void;
  byTag(tag: string): Entity[];
  get(id: number): Entity | undefined;
}

export type System = (ctx: Ctx, params: any) => void;
export type SystemRegistry = Record<string, System>;
