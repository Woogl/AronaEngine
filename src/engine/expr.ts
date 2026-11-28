// Op 수식(Expr)과 조건(Cond). JSON 으로 적고 실행 전에 검증된다. 반복문·함수는 없다 (그 이상은 systems.ts).
//   Expr: 숫자 | {var} | {field, of} | {prop, of} | {state} | {add:[..]} {sub:[a,b]} {mul:[..]} {div:[a,b]} {mod:[a,b]}
//         {min:[..]} {max:[..]} {neg} {abs} {floor} {sqrt} {sin:도} {cos:도} {atan2:[y,x]}(도) {rand:[min,max]}
//   Cond: {gt|gte|lt|lte|eq|ne:[a,b]} {and:[..]} {or:[..]} {not} {chance:확률} {has:컴포넌트, of}
// of 는 이벤트의 엔티티 "a"|"b" (onEvent 에서만 의미가 있고, 없으면 0/false).
// 결정론: 삼각함수는 Math.sin 대신 사칙연산만 쓰는 다항식이라 브라우저·Node 어디서나 같은 값이 나온다.
import { fieldCol, core } from "./ecs.ts";
import type { Param, Report } from "./params.ts";
import type { Ctx } from "./types.ts";

export type Who = "a" | "b";
export type Expr =
  | number
  | { var: string }
  | { field: string; of: Who }
  | { prop: "x" | "y" | "vx" | "vy" | "facing"; of: Who }
  | { state: "tick" | "sceneTick" }
  | { add: Expr[] }
  | { sub: [Expr, Expr] }
  | { mul: Expr[] }
  | { div: [Expr, Expr] }
  | { mod: [Expr, Expr] }
  | { min: Expr[] }
  | { max: Expr[] }
  | { neg: Expr }
  | { abs: Expr }
  | { floor: Expr }
  | { sqrt: Expr }
  | { sin: Expr }
  | { cos: Expr }
  | { atan2: [Expr, Expr] }
  | { rand: [Expr, Expr] };

export type Cond =
  | { gt: [Expr, Expr] }
  | { gte: [Expr, Expr] }
  | { lt: [Expr, Expr] }
  | { lte: [Expr, Expr] }
  | { eq: [Expr, Expr] }
  | { ne: [Expr, Expr] }
  | { and: Cond[] }
  | { or: Cond[] }
  | { not: Cond }
  | { chance: Expr }
  | { has: string; of: Who };

// ---------- 결정론 삼각함수 (도 단위) ----------
const PI = 3.141592653589793;
const RAD = PI / 180;

/** sin(도). [-90, 90] 로 줄인 뒤 테일러 급수 (오차 < 1e-12) */
export function dsin(deg: number): number {
  let x = deg % 360;
  if (x > 180) x -= 360;
  else if (x < -180) x += 360;
  if (x > 90) x = 180 - x;
  else if (x < -90) x = -180 - x;
  if (x === 90 || x === -90) return x / 90; // 정확한 값 (탄막 각도가 딱 맞게)
  const r = x * RAD;
  const r2 = r * r;
  let t = 1;
  for (let k = 10; k >= 1; k--) t = 1 - (r2 / ((2 * k) * (2 * k + 1))) * t; // 테일러 급수 (Horner)
  return r * t;
}
export const dcos = (deg: number) => dsin(deg + 90);

/** atan(x) 라디안, |x| <= 1. 반각 공식 두 번 + 급수 */
function atanSmall(x: number): number {
  let y = x / (1 + Math.sqrt(1 + x * x)); // atan(x) = 2 atan(y)
  y = y / (1 + Math.sqrt(1 + y * y)); // 한 번 더: atan(x) = 4 atan(y), |y| <= 0.199
  const y2 = y * y;
  let s = 0;
  for (let k = 12; k >= 0; k--) s = 1 / (2 * k + 1) - y2 * s;
  return 4 * y * s;
}
/** atan2(y, x) 를 도 단위로 (-180, 180] */
export function datan2(y: number, x: number): number {
  if (x === 0 && y === 0) return 0;
  const ax = Math.abs(x), ay = Math.abs(y);
  let a = ay <= ax ? atanSmall(ay / ax) : PI / 2 - atanSmall(ax / ay);
  if (x < 0) a = PI - a;
  return (y < 0 ? -a : a) / RAD;
}

// ---------- 평가 ----------
function entityId(of: Who, a?: number, b?: number) {
  return of === "a" ? a : b;
}

/** 수식 값. 결과가 NaN/Infinity 면 0 (State 가 JSON 그대로 저장·해시되도록. 노드마다 적용) */
export function evalExpr(ctx: Ctx, e: Expr, a?: number, b?: number): number {
  const v = evalRaw(ctx, e, a, b);
  return Number.isFinite(v) ? v : 0;
}

function evalRaw(ctx: Ctx, e: Expr, a?: number, b?: number): number {
  if (typeof e === "number") return e;
  const ev = (x: Expr) => evalExpr(ctx, x, a, b);
  if ("var" in e) return ctx.state.vars[e.var] ?? 0;
  if ("field" in e || "prop" in e) {
    // 이벤트 엔티티 (같은 시스템에서 destroy 됐으면 없음 → 0, 생성 대기 중이면 그 값)
    const id = entityId(e.of, a, b);
    const view = id !== undefined && ctx.alive(id) ? id : undefined;
    if (view === undefined) return 0;
    const at = ctx.locate(view);
    if ("field" in e) {
      const col = at && fieldCol(at.t, e.field);
      if (at) return Number(col?.[at.row] ?? 0);
      const [c, f] = e.field.split(".");
      return Number(ctx.get(view)?.components[c]?.[f] ?? 0);
    }
    if (at) {
      const v = core(at.t)[e.prop][at.row];
      return e.prop === "facing" ? Number(v ?? 1) : Number(v ?? 0);
    }
    const g = ctx.get(view);
    if (!g) return 0;
    return e.prop === "x" ? g.pos.x : e.prop === "y" ? g.pos.y : e.prop === "vx" ? g.vel.x : e.prop === "vy" ? g.vel.y : (g.facing ?? 1);
  }
  if ("state" in e) return ctx.state[e.state];
  if ("add" in e) return e.add.reduce((s: number, x) => s + ev(x), 0);
  if ("sub" in e) return ev(e.sub[0]) - ev(e.sub[1]);
  if ("mul" in e) return e.mul.reduce((s: number, x) => s * ev(x), 1);
  if ("div" in e) {
    const d = ev(e.div[1]);
    return d === 0 ? 0 : ev(e.div[0]) / d; // 0 으로 나누면 0 (NaN/Infinity 가 State 에 들어가지 않게)
  }
  if ("mod" in e) {
    const d = ev(e.mod[1]);
    return d === 0 ? 0 : ev(e.mod[0]) % d;
  }
  if ("min" in e) return e.min.length ? Math.min(...e.min.map(ev)) : 0;
  if ("max" in e) return e.max.length ? Math.max(...e.max.map(ev)) : 0;
  if ("neg" in e) return -ev(e.neg);
  if ("abs" in e) return Math.abs(ev(e.abs));
  if ("floor" in e) return Math.floor(ev(e.floor));
  if ("sqrt" in e) return Math.sqrt(Math.max(0, ev(e.sqrt)));
  if ("sin" in e) return dsin(ev(e.sin));
  if ("cos" in e) return dcos(ev(e.cos));
  if ("atan2" in e) return datan2(ev(e.atan2[0]), ev(e.atan2[1]));
  if ("rand" in e) return ctx.rng.range(ev(e.rand[0]), ev(e.rand[1]));
  return 0;
}

export function evalCond(ctx: Ctx, c: Cond, a?: number, b?: number): boolean {
  const ev = (x: Expr) => evalExpr(ctx, x, a, b);
  const cv = (x: Cond) => evalCond(ctx, x, a, b);
  if ("gt" in c) return ev(c.gt[0]) > ev(c.gt[1]);
  if ("gte" in c) return ev(c.gte[0]) >= ev(c.gte[1]);
  if ("lt" in c) return ev(c.lt[0]) < ev(c.lt[1]);
  if ("lte" in c) return ev(c.lte[0]) <= ev(c.lte[1]);
  if ("eq" in c) return ev(c.eq[0]) === ev(c.eq[1]);
  if ("ne" in c) return ev(c.ne[0]) !== ev(c.ne[1]);
  if ("and" in c) return c.and.every(cv);
  if ("or" in c) return c.or.some(cv);
  if ("not" in c) return !cv(c.not);
  if ("chance" in c) return ctx.rng.next() < ev(c.chance);
  if ("has" in c) {
    const id = entityId(c.of, a, b);
    const view = id !== undefined ? ctx.get(id) : undefined;
    return !!view && Object.hasOwn(view.components, c.has);
  }
  return false;
}

// ---------- 검증용 Param ----------
const show = (v: unknown) => JSON.stringify(v) ?? String(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const UNARY = ["neg", "abs", "floor", "sqrt", "sin", "cos"] as const;
const LIST = ["add", "mul", "min", "max"] as const;
const PAIR = ["sub", "div", "mod", "atan2", "rand"] as const;
const CMP = ["gt", "gte", "lt", "lte", "eq", "ne"] as const;
const PROPS = ["x", "y", "vx", "vy", "facing"];
export const EXPR_OPS = ["var", "field", "prop", "state", ...LIST, ...PAIR, ...UNARY];
export const COND_OPS = [...CMP, "and", "or", "not", "chance", "has"];

function onlyKeys(v: Record<string, unknown>, keys: string[], path: string, r: Report) {
  for (const k of Object.keys(v)) if (!keys.includes(k)) r.errors.push(`${path}.${k}: 모르는 키 (가능: ${keys.join(", ")})`);
}
function checkWho(v: unknown, path: string, r: Report) {
  if (v !== "a" && v !== "b") r.errors.push(`${path}: "a" 또는 "b" 이어야 함 (이벤트의 엔티티, 실제 ${show(v)})`);
}

function checkExpr(v: unknown, path: string, r: Report): void {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) r.errors.push(`${path}: 유한한 숫자여야 함`);
    return;
  }
  if (!isObj(v)) return void r.errors.push(`${path}: 숫자 또는 수식 객체여야 함 (실제 ${show(v)})`);
  const op = Object.keys(v).find((k) => EXPR_OPS.includes(k));
  if (!op) return void r.errors.push(`${path}: 모르는 수식 (가능: ${EXPR_OPS.join(" ")})`);
  const x = v[op];
  const at = `${path}.${op}`;
  if (op === "var") {
    onlyKeys(v, ["var"], path, r);
    if (typeof x !== "string") r.errors.push(`${at}: 변수 이름이어야 함`);
    else r.refs.push({ kind: "var", name: x, path: at });
  } else if (op === "field") {
    onlyKeys(v, ["field", "of"], path, r);
    checkWho(v.of, `${path}.of`, r);
    if (typeof x !== "string") r.errors.push(`${at}: "컴포넌트.필드" 이어야 함`);
    else r.refs.push({ kind: "numberField", name: x, path: at });
  } else if (op === "prop") {
    onlyKeys(v, ["prop", "of"], path, r);
    checkWho(v.of, `${path}.of`, r);
    if (typeof x !== "string" || !PROPS.includes(x)) r.errors.push(`${at}: ${PROPS.join("|")} 중 하나`);
  } else if (op === "state") {
    onlyKeys(v, ["state"], path, r);
    if (x !== "tick" && x !== "sceneTick") r.errors.push(`${at}: "tick" 또는 "sceneTick"`);
  } else {
    onlyKeys(v, [op], path, r);
    if ((UNARY as readonly string[]).includes(op)) checkExpr(x, at, r);
    else if ((PAIR as readonly string[]).includes(op)) {
      if (!Array.isArray(x) || x.length !== 2) r.errors.push(`${at}: [a, b] 두 개`);
      else x.forEach((y, i) => checkExpr(y, `${at}[${i}]`, r));
    } else {
      if (!Array.isArray(x) || x.length === 0) r.errors.push(`${at}: 수식 배열 (1개 이상)`);
      else x.forEach((y, i) => checkExpr(y, `${at}[${i}]`, r));
    }
  }
}

function checkCond(v: unknown, path: string, r: Report): void {
  if (!isObj(v)) return void r.errors.push(`${path}: 조건 객체여야 함 (실제 ${show(v)})`);
  const op = Object.keys(v).find((k) => COND_OPS.includes(k));
  if (!op) return void r.errors.push(`${path}: 모르는 조건 (가능: ${COND_OPS.join(" ")})`);
  const x = v[op];
  const at = `${path}.${op}`;
  if (op === "has") {
    onlyKeys(v, ["has", "of"], path, r);
    checkWho(v.of, `${path}.of`, r);
    if (typeof x !== "string") r.errors.push(`${at}: 컴포넌트 이름`);
    else r.refs.push({ kind: "component", name: x, path: at });
    return;
  }
  onlyKeys(v, [op], path, r);
  if ((CMP as readonly string[]).includes(op)) {
    if (!Array.isArray(x) || x.length !== 2) r.errors.push(`${at}: [a, b] 두 개`);
    else x.forEach((y, i) => checkExpr(y, `${at}[${i}]`, r));
  } else if (op === "and" || op === "or") {
    if (!Array.isArray(x) || x.length === 0) r.errors.push(`${at}: 조건 배열 (1개 이상)`);
    else x.forEach((y, i) => checkCond(y, `${at}[${i}]`, r));
  } else if (op === "not") checkCond(x, at, r);
  else checkExpr(x, at, r); // chance
}

const EXPR_SCHEMA = { $ref: "#/$defs/Expr" };
const COND_SCHEMA = { $ref: "#/$defs/Cond" };

export function expr(description?: string): Param<Expr> {
  return { hint: "Expr", description, schema: () => (description ? { ...EXPR_SCHEMA, description } : EXPR_SCHEMA), check: checkExpr };
}
export function cond(description?: string): Param<Cond> {
  return { hint: "Cond", description, schema: () => (description ? { ...COND_SCHEMA, description } : COND_SCHEMA), check: checkCond };
}

/** game.schema.json 의 $defs (에디터 자동완성용) */
export function exprSchemaDefs(): Record<string, unknown> {
  const E = EXPR_SCHEMA, C = COND_SCHEMA;
  const who = { enum: ["a", "b"] };
  const one = (k: string, v: unknown, extra: Record<string, unknown> = {}, req: string[] = []) => ({
    type: "object",
    properties: { [k]: v, ...extra },
    required: [k, ...req],
    additionalProperties: false,
  });
  const pair = { type: "array", items: E, minItems: 2, maxItems: 2 };
  const list = { type: "array", items: E, minItems: 1 };
  return {
    Expr: {
      anyOf: [
        { type: "number" },
        one("var", { type: "string" }),
        one("field", { type: "string" }, { of: who }, ["of"]),
        one("prop", { enum: PROPS }, { of: who }, ["of"]),
        one("state", { enum: ["tick", "sceneTick"] }),
        ...LIST.map((k) => one(k, list)),
        ...PAIR.map((k) => one(k, pair)),
        ...UNARY.map((k) => one(k, E)),
      ],
    },
    Cond: {
      anyOf: [
        ...CMP.map((k) => one(k, pair)),
        one("and", { type: "array", items: C, minItems: 1 }),
        one("or", { type: "array", items: C, minItems: 1 }),
        one("not", C),
        one("chance", E),
        one("has", { type: "string" }, { of: who }, ["of"]),
      ],
    },
  };
}

export const EXPR_DOCS =
  "Expr: 숫자 | {var} | {field:\"컴포넌트.필드\", of:a|b} | {prop:x|y|vx|vy|facing, of:a|b} | {state:tick|sceneTick} | {add|mul|min|max:[..]} | {sub|div|mod|atan2|rand:[a,b]} | {neg|abs|floor|sqrt|sin|cos:Expr} (각도는 도, 0 으로 나누면 0, mod 는 JS 나머지라 음수가 나올 수 있음, 결과가 무한/NaN 이면 0. facing 이 없으면 1). " +
  "Cond: {gt|gte|lt|lte|eq|ne:[a,b]} | {and|or:[..]} | {not:Cond} | {chance:확률} | {has:컴포넌트, of:a|b}";
