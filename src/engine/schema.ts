// game.json 의 JSON Schema. 에디터 자동완성/검증용 (`npm run schema` 로 schema/game.schema.json 생성).
// types.ts 의 GameDef 를 바꾸면 여기도 같이 바꾼다. schema.test.ts 가 샘플 게임으로 어긋남을 잡는다.
type S = Record<string, unknown>;
const num = { type: "number" };
const str = { type: "string" };
const bool = { type: "boolean" };
const vec = { type: "object", properties: { x: num, y: num }, additionalProperties: false };
const obj = (properties: S, required: string[] = []): S => ({ type: "object", properties, required, additionalProperties: false });
const map = (value: S): S => ({ type: "object", additionalProperties: value });
const arr = (items: S): S => ({ type: "array", items });

export const gameSchema: S = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "RuonEngine game definition",
  ...obj(
    {
      $schema: str,
      id: { ...str, description: "게임 id (= games/<id> 폴더 이름)" },
      title: str,
      description: str,
      tickRate: { ...num, description: "초당 시뮬레이션 틱 수" },
      world: obj({ width: num, height: num, background: str }, ["width", "height", "background"]),
      view: obj({ width: num, height: num }, ["width", "height"]),
      camera: obj({ follow: { ...str, description: "따라갈 엔티티 태그" } }, ["follow"]),
      actions: map(obj({ keys: arr(str) }, ["keys"])),
      vars: map(num),
      sprites: map(obj({ pixels: arr(str), palette: map(str) }, ["pixels", "palette"])),
      prefabs: map(
        obj({
          tags: arr(str),
          pos: vec,
          vel: vec,
          size: vec,
          shape: { enum: ["rect", "circle"] },
          color: str,
          sprite: str,
          data: map({ type: ["number", "string", "boolean"] }),
        }),
      ),
      initial: arr(obj({ prefab: str, pos: vec }, ["prefab", "pos"])),
      tilemap: obj(
        {
          tileSize: num,
          legend: map(obj({ solid: bool, hazard: bool, color: str, sprite: str, prefab: str })),
          rows: arr(str),
        },
        ["tileSize", "legend", "rows"],
      ),
      sounds: map(
        obj(
          { wave: { enum: ["sine", "square", "triangle", "sawtooth"] }, freq: num, freqEnd: num, duration: num, volume: num },
          ["wave", "freq", "duration"],
        ),
      ),
      sfx: map(str),
      systems: arr(obj({ use: str, with: { type: "object" } }, ["use"])),
      hud: arr(obj({ text: str, x: num, y: num, align: { enum: ["left", "center", "right"] } }, ["text", "x", "y"])),
    },
    ["id", "title", "tickRate", "world", "actions", "vars", "prefabs", "initial", "systems"],
  ),
};

/** 이 스키마가 쓰는 부분집합만 지원하는 작은 검증기 (의존성 없이 테스트용) */
export function checkSchema(schema: S, value: unknown, path = "$"): string[] {
  const errs: string[] = [];
  const t = schema.type as string | string[] | undefined;
  const typeOf = (v: unknown) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v);
  if (t && !(Array.isArray(t) ? t : [t]).includes(typeOf(value))) return [`${path}: ${t} 이어야 함 (실제 ${typeOf(value)})`];
  if (schema.enum && !(schema.enum as unknown[]).includes(value)) errs.push(`${path}: ${JSON.stringify(schema.enum)} 중 하나여야 함`);
  if (typeOf(value) === "array" && schema.items) (value as unknown[]).forEach((v, i) => errs.push(...checkSchema(schema.items as S, v, `${path}[${i}]`)));
  if (typeOf(value) === "object") {
    const o = value as Record<string, unknown>;
    const props = (schema.properties ?? {}) as Record<string, S>;
    for (const r of (schema.required ?? []) as string[]) if (!(r in o)) errs.push(`${path}.${r}: 필수`);
    for (const [k, v] of Object.entries(o)) {
      if (props[k]) errs.push(...checkSchema(props[k], v, `${path}.${k}`));
      else if (schema.additionalProperties === false) errs.push(`${path}.${k}: 스키마에 없는 필드`);
      else if (typeof schema.additionalProperties === "object") errs.push(...checkSchema(schema.additionalProperties as S, v, `${path}.${k}`));
    }
  }
  return errs;
}
