// 시스템 파라미터 정의 DSL. 한 번 적으면 세 가지가 나온다:
//   1) TS 타입 (system() 의 run 이 받는 p 의 타입)
//   2) game.json 검증 (validateDef 가 systems[].with 를 실행 전에 검사, 이름 참조도 확인)
//   3) 문서 (SYSTEM_DOCS 한 줄 요약, JSON Schema 자동완성)
// 예: system({ tag: ref("tag"), speed: num(), margin: opt(num(), 32) }, "설명", (ctx, p) => { p.margin ... })
import type { Ctx } from "./types.ts";

type Json = Record<string, unknown>;

/** 파라미터 값이 가리키는 이름의 종류. validateDef 가 실제로 있는 이름인지 확인한다. */
export type RefKind = "component" | "field" | "numberField" | "prefab" | "scene" | "action" | "picture" | "var" | "event";
export interface Ref {
  kind: RefKind | "emits";
  name: string;
  path: string;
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
/** 이 시스템이 발생시키는 이벤트 이름 (onEvent 가 받을 수 있게 된다) */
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
      // 모양이 더 가까운(오류가 적은) 쪽의 자세한 오류를 함께 보여 준다
      const near = ra.errors.length <= rb.errors.length ? ra : rb;
      r.errors.push(`${path}: ${a.hint} 또는 ${b.hint} 이어야 함 (실제 ${show(v)})`, ...(typeOf(v) === "object" ? near.errors : []));
    },
  };
}

/** 재귀 정의용 (Op 안의 Op[]). 처음 검사할 때 만든다. 스키마는 $defs/<defName> 를 가리킨다 */
export function lazy<T>(f: () => Param<T>, defName: string): Param<T> {
  let p: Param<T> | undefined;
  return {
    hint: defName,
    schema: () => ({ $ref: `#/$defs/${defName}` }),
    check: (v, path, r) => (p ??= f()).check(v, path, r),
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

function checkFields(shape: Shape, o: Record<string, unknown>, path: string, r: Report, skip?: string) {
  for (const [k, p] of Object.entries(shape)) {
    if (o[k] === undefined) {
      if (!p.optional) r.errors.push(`${path}.${k}: 필수 파라미터`);
    } else p.check(o[k], `${path}.${k}`, r);
  }
  for (const k of Object.keys(o))
    if (!Object.hasOwn(shape, k) && k !== skip) r.errors.push(`${path}.${k}: 모르는 파라미터 (가능: ${Object.keys(shape).join(", ") || "없음"})`);
}

function shapeSchema(shape: Shape, extra: Json = {}, extraRequired: string[] = []): Json {
  return {
    type: "object",
    properties: { ...extra, ...Object.fromEntries(Object.entries(shape).map(([k, p]) => [k, p.schema()])) },
    required: [...extraRequired, ...Object.entries(shape).filter(([, p]) => !p.optional).map(([k]) => k)],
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

type Variants<K extends string, M extends Record<string, Shape>> = { [C in keyof M & string]: Simplify<{ [_ in K]: C } & InferShape<M[C]>> }[keyof M & string];

/** key 값으로 모양이 갈리는 객체 (예: Op 의 "op") */
export function variant<K extends string, M extends Record<string, Shape>>(name: string, key: K, cases: M): Param<Variants<K, M>> & { cases: M } {
  return {
    hint: name,
    cases,
    schema: () => ({ oneOf: Object.entries(cases).map(([c, s]) => shapeSchema(s, { [key]: { const: c } }, [key])) }),
    check(v, path, r) {
      if (typeOf(v) !== "object") return void r.errors.push(`${path}: 객체여야 함 (실제 ${show(v)})`);
      const o = v as Record<string, unknown>;
      const c = o[key];
      if (typeof c !== "string" || !Object.hasOwn(cases, c)) return void r.errors.push(`${path}.${key}: 없는 ${name} ${show(c)} (가능: ${Object.keys(cases).join(", ")})`);
      checkFields(cases[c], o, path, r, key);
    },
  };
}

/** variant 의 각 경우를 한 줄로 (문서용): destroy{target} addVar{var, value} ... */
export function variantDocs(v: { cases: Record<string, Shape> }): string {
  return Object.entries(v.cases)
    .map(([c, s]) => `${c}${Object.keys(s).length ? `{${Object.entries(s).map(([k, p]) => fieldHint(k, p)).join(", ")}}` : ""}`)
    .join(" ");
}

export interface SystemDef<T> {
  /** game.json 의 with 검사기 */
  readonly params: Param<unknown>;
  readonly shape: Shape;
  readonly doc: string;
  /** 기본값을 채운 파라미터를 받는다 */
  run(ctx: Ctx, p: T): void;
}

/** 시스템 하나를 정의한다. 파라미터 타입·검증·문서가 shape 하나에서 나온다. */
export function system<S extends Shape>(shape: S, doc: string, run: (ctx: Ctx, p: Resolved<S>) => void): SystemDef<Resolved<S>> {
  return { params: obj(shape), shape, doc, run };
}

/** game.json 의 with 에 기본값을 채운다 (검증을 통과한 값이라고 가정). */
export function withDefaults(shape: Shape, w: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = { ...w };
  for (const [k, p] of Object.entries(shape)) if (p.hasDefault && out[k] === undefined) out[k] = p.default;
  return out;
}

/** SYSTEM_DOCS 한 줄: "{tag, speed, margin?=32} 설명" */
export const systemDoc = (s: { shape: Shape; doc: string }) => `{${Object.entries(s.shape).map(([k, p]) => fieldHint(k, p)).join(", ")}} ${s.doc}`;
