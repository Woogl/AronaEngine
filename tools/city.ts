// 도시 생성기: 도시 레시피(블록 수·구역·길 문자) → 타일맵 { tileSize, legend, rows } 과 배치(initial) (npm run assemble 이 game.gen.json 에 합친다).
//   game.json·씬의 "tilemap": { "city": "<이름>" } 이 games/<id>/maps/<이름>.json 을 가리킨다. 그 파일이 원본이고 rows 는 조립할 때마다 seed 로 똑같이 만든다 (sim 은 만들어진 rows 만 읽는다).
//   도시: 길로 둘러싸인 블록의 격자. 블록 하나는 lot 칸이고 블록 사이·둘레에 길이 한 칸씩 있다 (전체 가로 = 블록 수 × (lot 가로 + 1) + 1).
//   길 칸의 문자는 이어진 쪽으로 정한다 (roads 의 열쇠 = 이어진 쪽을 n·e·s·w 순서로 적은 것: "ew" 곧은 길, "nesw" 네거리, "esw" 북쪽이 막힌 세 갈래, "es" 굽은 길).
//   merge: 이웃한 두 블록 사이의 길을 그 확률로 없애 큰 블록을 만든다 (양 끝 갈림길에 세 갈래 이상이 남고 모든 길이 이어져 있을 때만).
//   구역(zones): 블록마다 도시 가운데에서의 거리(0 = 가운데, 1 = 가장자리, jitter 만큼 흔든다)가 within 이하인 첫 구역. 블록의 북쪽 줄은 north, 남쪽 줄은 south, 나머지는 inner 문자 가운데 하나 (같은 문자를 여러 번 적으면 그만큼 자주 나온다).
//   배치(scatter): on 문자 칸마다 chance 확률로 칸 가운데 + at 자리들에 prefab 을 놓는다 (가로등·행인·주울 것).
import type { GameDef, TileDef, TilemapDef } from "../engine/sim/types.ts";

type Loose = Record<string, unknown>;
const rec = (v: unknown): Loose => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Loose) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const whole = (v: unknown, min: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min;
const share = (v: unknown): v is number => typeof v === "number" && v >= 0 && v <= 1;

/** 길 칸의 네 쪽 (roads 열쇠의 글자 순서) 과 그쪽 이웃 칸 */
const SIDES = [["n", 0, -1], ["e", 1, 0], ["s", 0, 1], ["w", -1, 0]] as const;
/** roads 에 꼭 있어야 하는 열쇠: 곧은 길 둘, 네거리, 세 갈래 넷, 굽은 길 넷 */
const ROAD_KEYS = ["ew", "ns", "nesw", "esw", "nsw", "new", "nes", "es", "sw", "ne", "nw"];
/** 도시 한 변의 칸 수 상한 (240px 칸이면 약 5km) */
const CITY_MAX_TILES = 512;
/** 난수 갈래: 길·구역·건물·횡단보도·배치가 서로의 값을 바꾸지 않게 seed 에 섞는 수 */
const STREAMS = { merge: 1, zone: 2, lot: 3, zebra: 4, scatter: 5 };

/** seed 와 갈래로 정해지는 난수 (0 이상 1 미만, mulberry32) */
function stream(seed: number, salt: number): () => number {
  let a = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b)) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 도시 레시피를 타일맵과 배치로. 오류가 하나라도 있으면 tilemap 은 없다 */
export function cityToTilemap(raw: unknown): { tilemap?: TilemapDef; initial: GameDef["initial"]; errors: string[] } {
  const errors: string[] = [], c = rec(raw);
  const pairOf = (name: string): [number, number] => {
    const v = list(c[name]);
    if (v.length !== 2 || !whole(v[0], 1) || !whole(v[1], 1)) errors.push(`${name}: [가로, 세로] 양의 정수 둘`);
    return [Number(v[0]) || 1, Number(v[1]) || 1];
  };
  const [bx, by] = pairOf("blocks"), [lw, lh] = pairOf("lot");
  const cols = bx * (lw + 1) + 1, lines = by * (lh + 1) + 1;
  if (!(typeof c.tileSize === "number" && c.tileSize > 0)) errors.push("tileSize: 양수 필요");
  if (!whole(c.seed, 0)) errors.push("seed: 0 이상의 정수 필요");
  if (cols > CITY_MAX_TILES || lines > CITY_MAX_TILES) errors.push(`도시가 너무 크다: ${cols}×${lines} 칸 (한 변 ${CITY_MAX_TILES} 칸까지)`);
  const legend = rec(c.legend) as Record<string, TileDef>;
  /** 타일맵 문자 하나인가 (빈 칸 ' ' 는 legend 에 없어도 된다) */
  const tile = (ch: unknown, where: string) => {
    if (typeof ch !== "string" || ch.length !== 1 || (ch !== " " && !Object.hasOwn(legend, ch))) errors.push(`${where}: legend 에 있는 문자 하나여야 한다 (${JSON.stringify(ch)})`);
    return typeof ch === "string" ? ch : " ";
  };
  /** 문자 묶음 (비어 있지 않은 문자열, 글자마다 legend 에 있다) */
  const tiles = (v: unknown, where: string): string => {
    if (typeof v !== "string" || !v.length) errors.push(`${where}: 문자를 하나 이상 적은 문자열`);
    else for (const ch of v) tile(ch, where);
    return typeof v === "string" && v.length ? v : " ";
  };
  const roads = rec(c.roads), roadOf = new Map<string, string>();
  for (const k of ROAD_KEYS) roadOf.set(k, tile(roads[k], `roads.${k}`));
  for (const k of Object.keys(roads)) if (!ROAD_KEYS.includes(k)) errors.push(`roads.${k}: 모르는 열쇠 (${ROAD_KEYS.join("·")} 만)`);
  const zebra = c.zebra === undefined ? undefined : rec(c.zebra);
  const zebraOf = zebra ? { ew: tile(zebra.ew, "zebra.ew"), ns: tile(zebra.ns, "zebra.ns"), chance: share(zebra.chance) ? zebra.chance : (errors.push("zebra.chance: 0..1 필요"), 0) } : undefined;
  const merge = c.merge === undefined ? 0 : share(c.merge) ? c.merge : (errors.push("merge: 0..1 필요"), 0);
  const jitter = c.jitter === undefined ? 0 : share(c.jitter) ? c.jitter : (errors.push("jitter: 0..1 필요"), 0);
  const zones = list(c.zones).map((z, i) => {
    const r = rec(z), last = i === list(c.zones).length - 1;
    if (last ? r.within !== undefined : !share(r.within)) errors.push(`zones[${i}].within: ${last ? "마지막 구역은 적지 않는다 (나머지 모두)" : "0..1 필요"}`);
    return { within: last ? Infinity : Number(r.within), north: tiles(r.north, `zones[${i}].north`), south: tiles(r.south, `zones[${i}].south`), inner: tiles(r.inner, `zones[${i}].inner`) };
  });
  if (!zones.length) errors.push("zones: 구역이 하나 이상 필요");
  zones.forEach((z, i) => i > 0 && !(z.within > zones[i - 1].within) && errors.push(`zones[${i}].within: 앞 구역보다 커야 한다`));
  const scatter = list(c.scatter).map((s, i) => {
    const r = rec(s), at = r.at === undefined ? [[0, 0]] : list(r.at).map((p) => list(p));
    if (typeof r.prefab !== "string" || !r.prefab) errors.push(`scatter[${i}].prefab: 프리팹 이름 필요`);
    if (!at.length || at.some((p) => p.length !== 2 || p.some((n) => typeof n !== "number" || !Number.isFinite(n)))) errors.push(`scatter[${i}].at: [x, y] 자리들 (칸 가운데에서 px)`);
    if (r.chance !== undefined && !share(r.chance)) errors.push(`scatter[${i}].chance: 0..1 필요`);
    return { prefab: String(r.prefab), on: tiles(r.on, `scatter[${i}].on`), at: at as number[][], chance: share(r.chance) ? r.chance : 1 };
  });
  for (const k of Object.keys(c)) if (!["tileSize", "legend", "seed", "blocks", "lot", "roads", "zebra", "merge", "jitter", "zones", "scatter"].includes(k)) errors.push(`${k}: 모르는 항목`);
  if (errors.length) return { initial: [], errors };

  // 길: 블록 격자의 모든 선에 길을 깔고 (road[y][x]), merge 로 블록 사이 길 조각을 없앤다
  const road = Array.from({ length: lines }, (_, y) => Array.from({ length: cols }, (_, x) => x % (lw + 1) === 0 || y % (lh + 1) === 0));
  const open = (x: number, y: number) => SIDES.filter(([, dx, dy]) => road[y + dy]?.[x + dx]).map(([s]) => s).join("");
  /** 모든 길 칸이 이어져 있는가 */
  const joined = () => {
    const seen = new Set<number>([0]), todo = [0];
    for (let at = todo.pop(); at !== undefined; at = todo.pop()) {
      for (const [, dx, dy] of SIDES) {
        const x = (at % cols) + dx, y = Math.floor(at / cols) + dy, k = y * cols + x;
        if (road[y]?.[x] && !seen.has(k)) seen.add(k), todo.push(k);
      }
    }
    return seen.size === road.flat().filter(Boolean).length;
  };
  const pickMerge = stream(c.seed as number, STREAMS.merge);
  /** 길 조각 (갈림길 사이의 칸들) 을 없애 본다: 양 끝 갈림길에 세 갈래 이상이 남고 길이 모두 이어져 있어야 한다 */
  const drop = (cells: [number, number][], ends: [number, number][]) => {
    for (const [x, y] of cells) road[y][x] = false;
    if (ends.every(([x, y]) => open(x, y).length >= 3) && joined()) return;
    for (const [x, y] of cells) road[y][x] = true;
  };
  for (let j = 0; j < by; j++) {
    for (let i = 0; i < bx; i++) {
      const x0 = i * (lw + 1), y0 = j * (lh + 1);
      // 이 블록의 동쪽 길 (세로 조각) 과 남쪽 길 (가로 조각). 도시 둘레의 길은 없애지 않는다
      if (i < bx - 1 && pickMerge() < merge) drop(Array.from({ length: lh }, (_, k): [number, number] => [x0 + lw + 1, y0 + 1 + k]), [[x0 + lw + 1, y0], [x0 + lw + 1, y0 + lh + 1]]);
      if (j < by - 1 && pickMerge() < merge) drop(Array.from({ length: lw }, (_, k): [number, number] => [x0 + 1 + k, y0 + lh + 1]), [[x0, y0 + lh + 1], [x0 + lw + 1, y0 + lh + 1]]);
    }
  }

  // 구역: 블록마다 가운데에서의 거리 (가로·세로 가운데 먼 쪽, 0..1) 에 jitter 를 더해 고른다
  const pickZone = stream(c.seed as number, STREAMS.zone), pickLot = stream(c.seed as number, STREAMS.lot), pickZebra = stream(c.seed as number, STREAMS.zebra);
  const zoneAt = Array.from({ length: by }, (_, j) =>
    Array.from({ length: bx }, (_, i) => {
      const far = Math.max(bx > 1 ? Math.abs(i / (bx - 1) - 0.5) : 0, by > 1 ? Math.abs(j / (by - 1) - 0.5) : 0) * 2 + (pickZone() - 0.5) * 2 * jitter;
      return zones.find((z) => far <= z.within) ?? zones[zones.length - 1];
    }),
  );
  const one = (set: string, pick: () => number) => set[Math.floor(pick() * set.length)];
  const rows: string[] = [];
  for (let y = 0; y < lines; y++) {
    let line = "";
    for (let x = 0; x < cols; x++) {
      const i = Math.min(bx - 1, Math.floor(x / (lw + 1))), j = Math.min(by - 1, Math.floor(y / (lh + 1))), zone = zoneAt[j][i];
      if (road[y][x]) {
        const key = open(x, y), straight = key === "ew" || key === "ns";
        // 횡단보도: 블록 한 변의 가운데 칸에만
        const along = key === "ew" ? x % (lw + 1) : y % (lh + 1), span = key === "ew" ? lw : lh;
        const middle = along === Math.ceil(span / 2);
        line += straight && zebraOf && middle && pickZebra() < zebraOf.chance ? zebraOf[key] : (roadOf.get(key) ?? roadOf.get(key.includes("n") || key.includes("s") ? "ns" : "ew") ?? " ");
      } else {
        // 블록 안: 북쪽 길에 붙은 줄은 north, 남쪽 길에 붙은 줄은 south, 그 밖 (합쳐진 블록의 옛 길 자리도) 은 inner
        const set = road[y - 1]?.[x] ? zone.north : road[y + 1]?.[x] ? zone.south : zone.inner;
        line += one(set, pickLot);
      }
    }
    rows.push(line);
  }

  const size = c.tileSize as number, pickScatter = stream(c.seed as number, STREAMS.scatter), initial: GameDef["initial"] = [];
  for (const s of scatter)
    for (let y = 0; y < lines; y++)
      for (let x = 0; x < cols; x++)
        if (s.on.includes(rows[y][x]) && pickScatter() < s.chance) for (const [dx, dy] of s.at) initial.push({ prefab: s.prefab, pos: { x: (x + 0.5) * size + dx, y: (y + 0.5) * size + dy } });
  return { tilemap: { tileSize: size, legend, rows }, initial, errors };
}
