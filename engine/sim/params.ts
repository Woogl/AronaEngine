// 시스템 파라미터 정의 DSL. 한 번 적으면 세 가지가 나온다:
//   1) TS 타입 (system() 의 run 이 받는 p 의 타입)
//   2) game.json 검증 (validateDef 가 systems[].with 를 실행 전에 검사, 이름 참조도 확인)
//   3) 문서 (schema/systems.md 한 줄 요약, JSON Schema 자동완성)
// 예: system({ tag: ref("tag"), speed: num(), margin: opt(num(), 32) }, "설명", (ctx, p) => { p.margin ... })
import type { ComponentDecl, Ctx, GameDef, Topic } from "./types.ts";

type Json = Record<string, unknown>;

/** 파라미터 값이 가리키는 이름의 종류. validateDef 가 실제로 있는 이름인지 확인한다. */
export type RefKind = "component" | "field" | "numberField" | "prefab" | "scene" | "action" | "picture" | "var" | "numberVar" | "event";
export interface Ref {
  /** entry: 모듈 데이터(of)의 항목 이름, text: 화면 글 (name 에 글 전체) */
  kind: RefKind | "emits" | "entry" | "text";
  name: string;
  path: string;
  /** entry 의 모듈 데이터 키 (game.json 최상위 항목 이름) */
  of?: string;
}
export interface Report {
  errors: string[];
  refs: Ref[];
}

export interface Param<T> {
  /** 타입 전용 (값 없음) */
  readonly __type?: T;
  readonly optional?: boolean;
  readonly hasDefault?: boolean;
  readonly default?: unknown;
  /** 문서용 짧은 타입 표기 */
  readonly hint: string;
  readonly description?: string;
  schema(): Json;
  check(v: unknown, path: string, r: Report): void;
}
type OptParam<T> = Param<T> & { readonly optional: true };
type DefaultParam<T> = OptParam<T> & { readonly hasDefault: true };

export type Shape = Record<string, Param<unknown>>;
export type Infer<P> = P extends Param<infer T> ? T : never;
type Simplify<T> = { [K in keyof T]: T[K] } & {};
type OptKeys<S> = { [K in keyof S]: S[K] extends { optional: true } ? K : never }[keyof S];
type DefKeys<S> = { [K in keyof S]: S[K] extends { hasDefault: true } ? K : never }[keyof S];
/** game.json 에 적는 모양 (선택 키는 생략 가능) */
export type InferShape<S extends Shape> = Simplify<{ [K in Exclude<keyof S, OptKeys<S>>]: Infer<S[K]> } & { [K in OptKeys<S>]?: Infer<S[K]> }>;
/** run 이 받는 모양 (기본값이 있는 키는 채워져 있음) */
export type Resolved<S extends Shape> = Simplify<
  { [K in Exclude<keyof S, Exclude<OptKeys<S>, DefKeys<S>>>]: Infer<S[K]> } & { [K in Exclude<OptKeys<S>, DefKeys<S>>]?: Infer<S[K]> }
>;

const typeOf = (v: unknown) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v);
const show = (v: unknown) => JSON.stringify(v) ?? String(v);
const desc = (s: Json, d?: string): Json => (d ? { ...s, description: d } : s);

function prim<T>(type: "number" | "string" | "boolean", hint: string, description?: string, extra?: (v: T, path: string, r: Report) => void): Param<T> {
  return {
    hint,
    description,
    schema: () => desc({ type }, description),
    check(v, path, r) {
      if (typeof v !== type || (type === "number" && !Number.isFinite(v))) r.errors.push(`${path}: ${type} 이어야 함 (실제 ${show(v)})`);
      else extra?.(v as T, path, r);
    },
  };
}

export const num = (description?: string) => prim<number>("number", "num", description);
export const str = (description?: string) => prim<string>("string", "str", description);
export const bool = (description?: string) => prim<boolean>("boolean", "bool", description);
/** 다른 정의의 이름 (컴포넌트·"컴포넌트.필드"·프리팹·씬·액션·스프라이트/애니메이션·변수·이벤트). 없는 이름이면 validateDef 가 거부한다. */
export const ref = (kind: RefKind, description?: string) => prim<string>("string", kind, description, (name, path, r) => void r.refs.push({ kind, name, path }));
/** 기능 모듈 데이터(dataMap) key 에 있는 항목 이름 (예: entry("dialogues") = 대사 이름). 없는 이름이면 validateDef 가 거부한다 */
export const entry = (key: string, description?: string) => prim<string>("string", key, description, (name, path, r) => void r.refs.push({ kind: "entry", name, path, of: key }));
/** 화면에 보일 글: HUD text 처럼 {변수}·{@문자열 키} 를 쓴다 (validateDef 가 있는 변수·문자열인지 본다) */
export const text = (description?: string) => prim<string>("string", "text", description, (t, path, r) => void r.refs.push({ kind: "text", name: t, path }));
/** 대상 엔티티를 고르는 tag 파라미터: 컴포넌트 이름 하나 또는 여럿(그중 하나라도 가진 엔티티). ctx.tables(p.tag)·ctx.rows(p.tag) 에 그대로 넘긴다 */
export const tags = (description?: string) => either(ref("component"), arr(ref("component")), description);
/** 이 시스템이 발생시키는 이벤트 이름 (ref("event") 로 받는 시스템의 검증이 이 이름을 찾는다) */
export const emits = (description?: string) => prim<string>("string", "event", description, (name, path, r) => void r.refs.push({ kind: "emits", name, path }));

export function scalar(description?: string): Param<number | string | boolean> {
  return {
    hint: "num|str|bool",
    description,
    schema: () => desc({ type: ["number", "string", "boolean"] }, description),
    check(v, path, r) {
      if (!["number", "string", "boolean"].includes(typeof v)) r.errors.push(`${path}: number|string|boolean 이어야 함 (실제 ${show(v)})`);
    },
  };
}

export function oneOf<const T extends readonly (string | number)[]>(values: T, description?: string): Param<T[number]> {
  return {
    hint: values.map((v) => show(v)).join("|"),
    description,
    schema: () => desc({ enum: [...values] }, description),
    check(v, path, r) {
      if (!values.includes(v as T[number])) r.errors.push(`${path}: ${values.map((x) => show(x)).join(" | ")} 중 하나여야 함 (실제 ${show(v)})`);
    },
  };
}

export function arr<T>(item: Param<T>, description?: string): Param<T[]> {
  return {
    hint: `${item.hint}[]`,
    description,
    schema: () => desc({ type: "array", items: item.schema() }, description),
    check(v, path, r) {
      if (!Array.isArray(v)) return void r.errors.push(`${path}: 배열이어야 함 (실제 ${show(v)})`);
      v.forEach((x, i) => item.check(x, `${path}[${i}]`, r));
    },
  };
}

/** [min, max] 같은 두 칸 배열 */
export function pair<T>(item: Param<T>, description?: string): Param<[T, T]> {
  return {
    hint: `[${item.hint},${item.hint}]`,
    description,
    schema: () => desc({ type: "array", items: item.schema(), minItems: 2, maxItems: 2 }, description),
    check(v, path, r) {
      if (!Array.isArray(v) || v.length !== 2) return void r.errors.push(`${path}: [a, b] 두 칸 배열이어야 함 (실제 ${show(v)})`);
      v.forEach((x, i) => item.check(x, `${path}[${i}]`, r));
    },
  };
}

/** 이름 → 값 표 (예: 상태 이름 → 그림). 키는 자유, 값은 모두 item */
export function dict<T>(item: Param<T>, description?: string): Param<Record<string, T>> {
  return {
    hint: `{이름:${item.hint}}`,
    description,
    schema: () => desc({ type: "object", additionalProperties: item.schema() }, description),
    check(v, path, r) {
      if (typeOf(v) !== "object") return void r.errors.push(`${path}: 객체여야 함 (실제 ${show(v)})`);
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) item.check(x, `${path}.${k}`, r);
    },
  };
}

/** a 또는 b (예: 액션 이름 하나 또는 배열) */
export function either<A, B>(a: Param<A>, b: Param<B>, description?: string): Param<A | B> {
  return {
    hint: `${a.hint}|${b.hint}`,
    description,
    schema: () => desc({ anyOf: [a.schema(), b.schema()] }, description),
    check(v, path, r) {
      const ra: Report = { errors: [], refs: [] };
      a.check(v, path, ra);
      if (!ra.errors.length) return void r.refs.push(...ra.refs);
      const rb: Report = { errors: [], refs: [] };
      b.check(v, path, rb);
      if (!rb.errors.length) return void r.refs.push(...rb.refs);
      r.errors.push(`${path}: ${a.hint} 또는 ${b.hint} 이어야 함 (실제 ${show(v)})`);
    },
  };
}

/** 선택 파라미터. 기본값을 주면 run 은 항상 값을 받는다 (최상위 파라미터만 적용). */
export function opt<T>(p: Param<T>): OptParam<T>;
export function opt<T>(p: Param<T>, dflt: T): DefaultParam<T>;
export function opt<T>(p: Param<T>, ...dflt: [T?]): OptParam<T> {
  const has = dflt.length > 0;
  return { ...p, optional: true, hasDefault: has, default: dflt[0] };
}

function fieldHint(k: string, p: Param<unknown>): string {
  const plain = p.hint === "num" || p.hint === "str" || p.hint === "bool" || p.hint === k;
  return `${k}${p.optional ? "?" : ""}${plain ? "" : `:${p.hint}`}${p.hasDefault ? `=${show(p.default)}` : ""}`;
}

function checkFields(shape: Shape, o: Record<string, unknown>, path: string, r: Report) {
  for (const [k, p] of Object.entries(shape)) {
    if (o[k] === undefined) {
      if (!p.optional) r.errors.push(`${path}.${k}: 필수 파라미터`);
    } else p.check(o[k], `${path}.${k}`, r);
  }
  for (const k of Object.keys(o))
    if (!Object.hasOwn(shape, k)) r.errors.push(`${path}.${k}: 모르는 파라미터 (가능: ${Object.keys(shape).join(", ") || "없음"})`);
}

function shapeSchema(shape: Shape): Json {
  return {
    type: "object",
    properties: Object.fromEntries(Object.entries(shape).map(([k, p]) => [k, p.schema()])),
    required: Object.entries(shape).filter(([, p]) => !p.optional).map(([k]) => k),
    additionalProperties: false,
  };
}

export function obj<S extends Shape>(shape: S, description?: string): Param<InferShape<S>> {
  return {
    hint: `{${Object.entries(shape).map(([k, p]) => fieldHint(k, p)).join(", ")}}`,
    description,
    schema: () => desc(shapeSchema(shape), description),
    check(v, path, r) {
      if (typeOf(v) !== "object") return void r.errors.push(`${path}: 객체여야 함 (실제 ${show(v)})`);
      checkFields(shape, v as Record<string, unknown>, path, r);
    },
  };
}

/** 실행 단계: 같은 엔티티를 다루는 시스템은 이 순서로 적는다 (검증기가 막는다). 단계가 없는 시스템(게임 규칙 등)은 자유 */
export const STAGES = {
  steer: "속도를 정한다",
  move: "위치를 옮긴다",
  place: "옮긴 위치를 고친다",
  sense: "옮긴 뒤의 위치·속도를 읽는다",
} as const;
export type Stage = keyof typeof STAGES;
/** StageUse.tag 에서 "자식(프리팹 children)이 있는 엔티티" (컴포넌트 이름은 snake_case 라 겹치지 않는다) */
export const CHILDREN_TAG = "@children";
/** 시스템이 어느 단계에서 어떤 엔티티를 다루는가. tag 는 game.json 에 적은 tag 값 그대로 (컴포넌트 이름 하나·배열, undefined 면 모든 엔티티, CHILDREN_TAG) */
export interface StageUse {
  stage: Stage;
  tag: unknown;
}
/** tag 파라미터로 고른 엔티티를 그 단계에서 다루는 시스템의 stages (대부분의 시스템) */
export const stageOf = (stage: Stage) => (p: Record<string, unknown>): StageUse[] => [{ stage, tag: p.tag }];

/** 기능 모듈 데이터: 모듈이 game.json 최상위에 두는 이름 → 항목 맵 하나 (예: dialogue 모듈의 dialogues). key 가 game.json 항목 이름이자 항목 폴더 이름(<key>/<이름>.json)이다.
 *  항목 꼴은 item(파라미터 정의)이 검증·JSON Schema·문서를 만들고, check 는 꼴로 못 잡는 조건을 글로 돌려준다. 그 시스템을 쓰는 게임만 이 항목을 쓸 수 있다 */
export interface DataDecl {
  readonly key: string;
  readonly item: Param<unknown>;
  readonly doc: string;
  readonly check?: (name: string, value: unknown, def: GameDef) => string | undefined;
}
export interface DataMap<T> extends DataDecl {
  /** 정의의 이 항목 맵 (없으면 빈 맵). 검증을 통과한 정의라고 가정한다 */
  read(def: GameDef): Readonly<Record<string, T>>;
}
/** 기능 모듈 데이터를 선언한다. 시스템의 { data: [이것] } 에 넣고, run 에서 read(ctx.def) 로 읽는다 */
export function dataMap<T>(key: string, item: Param<T>, doc: string, check?: (name: string, value: T, def: GameDef) => string | undefined): DataMap<T> {
  return {
    key,
    item,
    doc,
    check: check && ((name, value, def) => check(name, value as T, def)),
    read: (def) => {
      const v = (def as unknown as Record<string, unknown>)[key];
      return typeOf(v) === "object" ? (v as Record<string, T>) : {};
    },
  };
}

/** 시스템들이 선언한 모듈 데이터 (key 마다 하나, 시스템 순서) */
export function dataDecls(systems: Readonly<Record<string, { readonly data?: readonly DataDecl[] }>>): DataDecl[] {
  const out = new Map<string, DataDecl>();
  for (const s of Object.values(systems)) for (const d of s.data ?? []) if (!out.has(d.key)) out.set(d.key, d);
  return [...out.values()];
}

export interface SystemDef<T> {
  /** game.json 의 with 검사기 */
  readonly params: Param<unknown>;
  readonly shape: Shape;
  readonly doc: string;
  /** true 면 game.json 에 "pointer": true 가 있어야 한다 (ctx.pointer 를 읽는다) */
  readonly pointer?: boolean;
  /** true 면 var·numberVar 파라미터에 플레이어별 값(players.vars) 이름도 받는다: 엔티티마다 그 pawn.player 의 값을 읽고 쓴다 (vars.ts 의 varsOf) */
  readonly playerVars?: boolean;
  /** 이 시스템만 쓰는 내부 상태 컴포넌트. 조립(withSystemComponents)이 이 시스템을 쓰는 게임의 components 에 넣는다.
   *  엔티티 없이 도는 기능이면 설정·상태를 가진 엔티티를 씬 initial 에 둔다. 엔티티는 씬마다 지워지므로 씬을 넘어 남을 상태만 게임이 선언한 변수를 ref("var") 파라미터로 받는다 (예: achievements 의 seen) */
  readonly components?: Record<string, ComponentDecl>;
  /** 이 시스템이 갖는 game.json 데이터 맵 (dataMap). 검증이 item 에서 나온다. 기능 모듈 데이터는 조립이 항목 폴더도 읽고 스키마·문서에 나오며, 게임 시스템 데이터는 game.json 안에 적는다 */
  readonly data?: readonly DataDecl[];
  /** 파라미터 하나하나의 타입으로는 못 잡는 조건 (파라미터끼리·game.json 과의 관계). game.json 의 with 를 그대로 받아 문제를 글로 돌려주면 검증 오류가 된다 */
  readonly check?: (p: Record<string, unknown>, def: GameDef) => string | undefined;
  /** 실행 단계 (STAGES). game.json 의 with 를 받아 단계와 다루는 엔티티를 돌려준다. 같은 엔티티를 다루는 시스템이 단계 순서와 어긋나게 적히면 검증 오류 */
  readonly stages?: (p: Record<string, unknown>) => StageUse[];
  /** "3d" 면 3D 카탈로그(schema/systems-3d.md)에만, "2d" 면 2D 카탈로그(schema/systems-2d.md)에만 나온다 */
  readonly topic?: Topic;
  /** 기본값을 채운 파라미터를 받는다 */
  run(ctx: Ctx, p: T): void;
}

/** system() 의 선택 항목 (SystemDef 의 같은 이름 필드) */
export interface SystemOptions {
  pointer?: boolean;
  playerVars?: boolean;
  components?: Record<string, ComponentDecl>;
  data?: readonly DataDecl[];
  check?: (p: Record<string, unknown>, def: GameDef) => string | undefined;
  stages?: (p: Record<string, unknown>) => StageUse[];
  topic?: Topic;
}

/** 시스템 하나를 정의한다. 파라미터 타입·검증·문서가 shape 하나에서 나온다. */
export function system<S extends Shape>(shape: S, doc: string, run: (ctx: Ctx, p: Resolved<S>) => void, options: SystemOptions = {}): SystemDef<Resolved<S>> {
  return { params: obj(shape), shape, doc, run, ...options };
}

/** game.json 의 with 에 기본값을 채운다 (검증을 통과한 값이라고 가정). */
export function withDefaults(shape: Shape, w: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = { ...w };
  for (const [k, p] of Object.entries(shape)) if (p.hasDefault && out[k] === undefined) out[k] = p.default;
  return out;
}

/** 시스템 문서 한 줄 (schema/systems.md·스키마 설명): "{tag, speed, margin?=32} 설명" */
export const systemDoc = (s: { shape: Shape; doc: string }) => `{${Object.entries(s.shape).map(([k, p]) => fieldHint(k, p)).join(", ")}} ${s.doc}`;
