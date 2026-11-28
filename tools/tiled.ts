// Tiled 맵 가져오기: Tiled 가 내보낸 JSON 맵(타일 층·오브젝트 층) → 타일맵 { tileSize, legend, rows } (npm run assemble 이 game.gen.json 에 합친다).
//   game.json·씬의 "tilemap": { "tiled": "<이름>" } 이 games/<id>/maps/<이름>.json 을 가리킨다. 그 파일이 원본이라 같은 맵을 두 형식으로 두지 않는다.
//   타일: 타일셋 타일의 사용자 속성(solid·platform·hazard bool, slope "up"/"down"·sprite·tags(쉼표로 나눈) string, color 는 string 이나 color 형) = legend 한 칸.
//   오브젝트: type(Tiled 1.9 JSON 은 class)이 프리팹 이름, 그 중심이 든 칸에 프리팹 마커 (엔티티는 칸 중심에 생긴다).
//   지원하지 않는 것(뒤집기·회전 타일, 외부 타일셋 .tsx, base64·압축 타일 층, 무한 맵, 그룹 층, 숨긴 층, 층 오프셋, 회전한 오브젝트, 모르는 속성·형)은 오류로 알린다.
import type { TileDef, TilemapDef } from "../engine/sim/types.ts";

/** legend 문자로 쓰는 순서 (빈 칸 ' '·'.' 과 JSON 이스케이프가 필요한 '"'·'\' 는 뺀다) */
const CHARS = [...Array(94)].map((_, i) => String.fromCharCode(33 + i)).filter((c) => !`."\\`.includes(c));
const GID_MAX = 0x0fffffff; // gid 위 4비트는 뒤집기·회전 표시
const BOOL_PROPS = ["solid", "platform", "hazard"] as const;
const STRING_PROPS = ["sprite", "color"] as const;

type Loose = Record<string, unknown>;
const rec = (v: unknown): Loose => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Loose) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Tiled 맵 JSON 을 타일맵으로. 오류가 하나라도 있으면 tilemap 은 없다 */
export function tiledToTilemap(raw: unknown): { tilemap?: TilemapDef; errors: string[] } {
  const errors: string[] = [];
  const map = rec(raw);
  const w = Number(map.width), h = Number(map.height), ts = Number(map.tilewidth);
  if (map.orientation !== undefined && map.orientation !== "orthogonal") errors.push(`orientation "${String(map.orientation)}": 직교(orthogonal) 맵만`);
  if (map.infinite === true) errors.push("infinite: 무한 맵은 안 된다 (맵 속성에서 끄고 크기를 정한다)");
  if (!(Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0)) errors.push("width·height: 양의 정수 필요");
  if (!(ts > 0) || map.tileheight !== map.tilewidth) errors.push(`tilewidth·tileheight: 같은 양수 필요 (${String(map.tilewidth)}×${String(map.tileheight)})`);
  if (errors.length) return { errors };

  // 타일셋: gid → TileDef (속성이 있는 타일만)
  const tiles = new Map<number, TileDef>();
  for (const [i, set] of list(map.tilesets).map(rec).entries()) {
    if (set.source !== undefined) {
      errors.push(`tilesets[${i}]: 외부 타일셋(${String(set.source)})은 안 된다 (Tiled 에서 "타일셋 포함" 으로 내보낸다)`);
      continue;
    }
    const first = Number(set.firstgid);
    for (const tile of list(set.tiles).map(rec)) {
      const where = `tilesets[${i}] 타일 ${String(tile.id)}`;
      const def: TileDef = {};
      for (const p of list(tile.properties).map(rec)) {
        const name = String(p.name), v = p.value, type = p.type ?? "string";
        if ((BOOL_PROPS as readonly string[]).includes(name) && type === "bool" && typeof v === "boolean") (def as Loose)[name] = v;
        else if ((STRING_PROPS as readonly string[]).includes(name) && type === "string" && typeof v === "string") (def as Loose)[name] = v;
        // Tiled 의 color 형은 #AARRGGBB (알파가 앞) → 엔진의 #RRGGBBAA
        else if (name === "color" && type === "color" && typeof v === "string" && /^#[0-9a-fA-F]{8}$/.test(v)) def.color = `#${v.slice(3)}${v.slice(1, 3)}`;
        else if (name === "slope" && type === "string" && (v === "up" || v === "down")) def.slope = v;
        else if (name === "tags" && type === "string" && typeof v === "string") def.tags = v.split(",").map((s) => s.trim()).filter(Boolean);
        else errors.push(`${where}: 모르는 속성 ${name}=${JSON.stringify(v)} (${String(type)} 형) (solid·platform·hazard 는 bool, slope up/down·sprite·tags 는 string, color 는 string 이나 color)`);
      }
      tiles.set(first + Number(tile.id), def);
    }
  }

  // 칸마다 legend 키 (타일 정의를 JSON 으로 묶은 것, 프리팹은 "prefab:이름")
  const cells: (string | undefined)[] = Array(w * h).fill(undefined);
  const defs = new Map<string, TileDef>();
  const put = (i: number, key: string, def: TileDef, where: string) => {
    if (cells[i] !== undefined) return void errors.push(`${where}: 칸 (${i % w}, ${Math.floor(i / w)}) 에 이미 다른 타일·오브젝트가 있다`);
    cells[i] = key;
    defs.set(key, def);
  };
  for (const [li, layer] of list(map.layers).map(rec).entries()) {
    const where = `layers[${li}] "${String(layer.name)}"`;
    if (layer.visible === false) {
      errors.push(`${where}: 숨긴 층은 안 된다 (편집기 화면과 결과가 달라진다. 지우거나 보이게)`);
      continue;
    }
    if (Number(layer.offsetx ?? 0) !== 0 || Number(layer.offsety ?? 0) !== 0) {
      errors.push(`${where}: 층 오프셋은 안 된다 (offsetx·offsety 를 0 으로)`);
      continue;
    }
    if (layer.type === "tilelayer") {
      const data = layer.data;
      if (!Array.isArray(data) || layer.encoding !== undefined || layer.compression !== undefined) {
        errors.push(`${where}: 타일 층은 CSV(숫자 배열)로 내보낸다 (base64·압축 안 됨)`);
        continue;
      }
      if (data.length !== w * h || layer.width !== w || layer.height !== h) {
        errors.push(`${where}: 크기가 맵(${w}×${h})과 다르다`);
        continue;
      }
      data.forEach((g, i) => {
        const gid = Number(g);
        if (gid === 0) return;
        if (gid > GID_MAX) return void errors.push(`${where}: 칸 (${i % w}, ${Math.floor(i / w)}) 타일을 뒤집거나 돌렸다 (안 된다)`);
        const def = tiles.get(gid);
        if (!def || !Object.keys(def).length) return void errors.push(`${where}: 칸 (${i % w}, ${Math.floor(i / w)}) 타일 gid ${gid} 에 속성이 없다 (sprite·solid 등)`);
        put(i, JSON.stringify(Object.entries(def).sort(([a], [b]) => (a < b ? -1 : 1))), def, where); // 속성 순서가 달라도 같은 칸
      });
    } else if (layer.type === "objectgroup") {
      for (const o of list(layer.objects).map(rec)) {
        const prefab = typeof o.type === "string" && o.type ? o.type : typeof o.class === "string" ? o.class : "";
        const ow = Number(o.width) || 0, oh = Number(o.height) || 0;
        const what = `${where} 오브젝트 ${String(o.id)}`;
        if (!prefab) {
          errors.push(`${what}: type(클래스)에 프리팹 이름이 없다`);
          continue;
        }
        if (o.visible === false) {
          errors.push(`${what}: 숨긴 오브젝트는 안 된다 (지우거나 보이게)`);
          continue;
        }
        if (Number(o.rotation ?? 0) !== 0) {
          errors.push(`${what}: 회전한 오브젝트는 안 된다`);
          continue;
        }
        // 중심: 점은 그 자리, 타일 오브젝트(gid)는 아래 왼쪽 기준, 사각형은 위 왼쪽 기준
        const x = Number(o.x) + ow / 2, y = o.gid !== undefined ? Number(o.y) - oh / 2 : Number(o.y) + oh / 2;
        const tx = Math.floor(x / ts), ty = Math.floor(y / ts);
        if (!(tx >= 0 && tx < w && ty >= 0 && ty < h)) {
          errors.push(`${what}: 맵 밖 (${x}, ${y})`);
          continue;
        }
        put(ty * w + tx, `prefab:${prefab}`, { prefab }, what);
      }
    } else errors.push(`${where}: 층 종류 ${String(layer.type)} 는 안 된다 (타일 층·오브젝트 층만)`);
  }

  // 처음 나온 순서대로 문자를 붙인다 (결정론)
  const chars = new Map<string, string>();
  for (const key of cells) if (key !== undefined && !chars.has(key)) chars.set(key, CHARS[chars.size] ?? "");
  if (chars.size > CHARS.length) errors.push(`타일·프리팹 종류 ${chars.size} 개: ${CHARS.length} 개까지`);
  if (errors.length) return { errors };
  const legend: Record<string, TileDef> = {};
  for (const [key, ch] of chars) legend[ch] = defs.get(key)!;
  const rows = [...Array(h)].map((_, y) => cells.slice(y * w, y * w + w).map((k) => (k === undefined ? " " : chars.get(k))).join(""));
  return { tilemap: { tileSize: ts, legend, rows }, errors };
}
