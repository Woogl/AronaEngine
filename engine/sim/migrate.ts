// game.json 형식 버전(schemaVersion)과 마이그레이션: 옛 버전 정의를 한 버전씩 올려 지금 버전으로 만든다.
// 조립(`npm run assemble`)이 읽을 때마다 메모리에서 올리므로 옛 game.json 도 그대로 돈다. 파일을 고쳐 쓰는 것은 `npm run migrate`.

/** 지금 엔진이 읽는 game.json 형식 버전. 형식을 바꾸는 PR 이 1 올리고 MIGRATIONS 에 그 전 버전에서 올리는 함수를 더한다 */
export const SCHEMA_VERSION = 6;

/** 조립 전 정의(game.json + 항목 파일을 합친 것, 가져온 그림·Tiled 맵은 아직 이름만)를 한 버전 올린다. 받은 객체를 고쳐도 된다 */
export type Migration = (def: Record<string, unknown>) => Record<string, unknown>;

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** 1 → 2: 대사가 기능 모듈(engine/modules/dialogue)로 내려가며 엔진 키트의 대화창(ui_dialogue·ui_speaker·ui_choice 프리팹, widgets 의 dialogue, ui.dialogue 스타일)이 없어졌다.
 *  쓰던 게임에는 그때 키트와 같은 모양의 게임 프리팹(dialogue_box·dialogue_speaker·dialogue_choice)을 만들고, 대화창 위젯은 씬 initial 의 두 엔티티로 바꾼다 */
function dialogueKitToPrefabs(def: Record<string, unknown>): Record<string, unknown> {
  const ui = rec(def.ui), style = rec(ui.dialogue), text = rec(ui.text), button = rec(ui.button);
  const num = (v: unknown, d: number) => (typeof v === "number" ? v : d);
  const size = num(text.size, 20), textColor = typeof text.color === "string" ? text.color : "#ffffff";
  const w = num(style.w, 640), h = num(style.h, 120);
  const tagW = Math.round(size * 7.5), tagH = Math.round(size * 1.75);
  const prefabs = rec(def.prefabs);
  const free = (base: string) => {
    let n = base;
    for (let i = 2; Object.hasOwn(prefabs, n); i++) n = `${base}_${i}`;
    return n;
  };
  const names: Record<string, string> = { ui_dialogue: free("dialogue_box"), ui_speaker: free("dialogue_speaker"), ui_choice: free("dialogue_choice") };
  const used = new Set<string>();
  // 대화창 위젯 → initial 의 대화창 (x, y 가운데) + 그 왼쪽 위의 이름표
  for (const holder of [def, ...Object.values(rec(def.scenes)).map(rec)]) {
    if (!Array.isArray(holder.widgets)) continue;
    const keep: unknown[] = [];
    for (const wd of holder.widgets as unknown[]) {
      const r = rec(wd);
      if (r.dialogue !== true || typeof r.x !== "number" || typeof r.y !== "number") {
        keep.push(wd);
        continue;
      }
      used.add("ui_dialogue").add("ui_speaker");
      const initial = Array.isArray(holder.initial) ? holder.initial : (holder.initial = []);
      (initial as unknown[]).push({ prefab: names.ui_dialogue, pos: { x: r.x, y: r.y } }, { prefab: names.ui_speaker, pos: { x: r.x - w / 2 + tagW / 2, y: r.y - h / 2 - tagH / 2 } });
    }
    if (keep.length) holder.widgets = keep;
    else delete holder.widgets;
  }
  // 키트 이름을 가리키던 값(initial·extends·시스템 with 등)을 새 프리팹 이름으로. 화면 글(대사·다국어 글·HUD·label)은 그대로
  const textKeys = new Set(["dialogues", "locale", "hud", "text", "title", "description"]);
  const walk = (v: unknown): unknown => {
    if (typeof v === "string" && Object.hasOwn(names, v)) return used.add(v), names[v];
    if (Array.isArray(v)) return v.map(walk);
    if (typeof v === "object" && v !== null) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, textKeys.has(k) ? x : walk(x)]));
    return v;
  };
  const out = rec(walk(def));
  if (Object.hasOwn(ui, "dialogue")) {
    const { dialogue: _d, ...rest } = ui;
    if (Object.keys(rest).length) out.ui = rest;
    else delete out.ui;
  }
  if (!used.size) return out;
  const made: Record<string, unknown> = {
    ui_dialogue: { extends: "ui_panel", collider: { w, h }, components: { dialogue: {}, label: { size, color: textColor, align: "left", wrap: true } } },
    ui_speaker: { collider: { w: tagW, h: tagH }, color: typeof style.tag === "string" ? style.tag : "#475569", z: 1, components: { speaker: {}, label: { size: Math.round(size * 0.85), color: typeof style.tagText === "string" ? style.tagText : textColor }, unlit: {} } },
    ui_choice: { extends: "ui_button", collider: { w: num(style.choiceW, 200), h: num(button.h, 44) } },
  };
  out.prefabs = { ...rec(out.prefabs), ...Object.fromEntries([...used].map((k) => [names[k], made[k]])) };
  return out;
}

/** 2 → 3: 오늘의 도전(daily)이 없어졌다. 필드만 지운다 (게임 목록의 링크가 사라질 뿐 게임은 그대로 돈다) */
function dropDaily(def: Record<string, unknown>): Record<string, unknown> {
  const { daily: _d, ...rest } = def;
  return rest;
}

/** 3 → 4: spawner 는 늘 자기 상자(collider) 안에 만든다 (atSelf·"월드 위쪽" 기본 동작이 없어졌다).
 *  atSelf 스포너는 상자를 0 으로 (그 자리 그대로), 옛 기본 스포너는 월드 폭 상자로 바꾸고 그 스포너를 놓은 initial 자리를 월드 위쪽 가운데로 옮긴다 (타일맵 마커로 둔 것은 옮기지 못한다) */
function spawnerBox(def: Record<string, unknown>): Record<string, unknown> {
  const prefabs = rec(def.prefabs), width = typeof rec(def.world).width === "number" ? (rec(def.world).width as number) : 0;
  const top: string[] = [];
  for (const [name, pf] of Object.entries(prefabs)) {
    const p = rec(pf), sp = rec(rec(p.components).spawner);
    if (!Object.hasOwn(rec(p.components), "spawner")) continue;
    const self = sp.atSelf === true;
    delete sp.atSelf;
    p.collider = { ...rec(p.collider), w: self ? 0 : width, h: 0 };
    if (!self) top.push(name);
  }
  for (const holder of [def, ...Object.values(rec(def.scenes)).map(rec)]) {
    if (!Array.isArray(holder.initial)) continue;
    for (const it of holder.initial as unknown[]) if (top.includes(String(rec(it).prefab))) rec(it).pos = { x: width / 2, y: -8 };
  }
  return def;
}

/** 4 → 5: hurt 의 knockback(맞으면 위로 튕기기)이 기능 모듈 knockback 으로 옮겨 갔다.
 *  hurt 에서 지우고 바로 뒤에 hurt 의 event 를 듣는 knockback(밀지 않고 lift 만)을 둔다. tag 는 hurt 의 on 을 내는 시스템들이 고르는 것 */
function hurtLift(def: Record<string, unknown>): Record<string, unknown> {
  const holders = [def, ...Object.values(rec(def.scenes)).map(rec)].filter((h) => Array.isArray(h.systems));
  const all = holders.flatMap((h) => (h.systems as unknown[]).map((x) => rec(rec(x).with)));
  for (const holder of holders) {
    const list = holder.systems as unknown[];
    for (let i = list.length - 1; i >= 0; i--) {
      const s = rec(list[i]), w = rec(s.with);
      if (s.use !== "hurt" || typeof w.knockback !== "number") continue;
      // on 을 내는 시스템(overlap 의 a·touchHazard 의 tag)이 고르는 것을 모두. 못 찾으면 그대로 두어 검증기가 knockback 을 알린다
      const tag = [...new Set(all.filter((x) => x.enterEvent === w.on || x.event === w.on).flatMap((x) => [x.a ?? x.tag].flat()).filter((n): n is string => typeof n === "string"))];
      if (!tag.length) continue;
      const lift = w.knockback;
      delete w.knockback;
      list.splice(i + 1, 0, { use: "knockback", with: { tag: tag.length === 1 ? tag[0] : tag, on: w.event, speed: 0, ticks: 0, lift } });
    }
  }
  return def;
}

/** 5 → 6: 내는 이벤트 파라미터 이름은 `event`·`xxxEvent` 다 (npm run naming 이 검사). shop 의 buy 가 buyEvent 로 바뀌었다 */
function shopBuyEvent(def: Record<string, unknown>): Record<string, unknown> {
  for (const holder of [def, ...Object.values(rec(def.scenes)).map(rec)]) {
    if (!Array.isArray(holder.systems)) continue;
    for (const x of holder.systems as unknown[]) {
      const s = rec(x), w = rec(s.with);
      if (s.use !== "shop" || !Object.hasOwn(w, "buy")) continue;
      w.buyEvent = w.buy;
      delete w.buy;
    }
  }
  return def;
}

/** 버전 N → N+1 로 올리는 함수 (키 = N) */
export const MIGRATIONS: Readonly<Record<number, Migration>> = { 1: dialogueKitToPrefabs, 2: dropDaily, 3: spawnerBox, 4: hurtLift, 5: shopBuyEvent };

/** 정의를 target 버전까지 올린다. 이미 그 버전이면 그대로 돌려준다. 버전이 없거나 엔진보다 새것이거나 올릴 길이 없으면 errors 에 */
export function migrateDef(
  def: Record<string, unknown>,
  migrations: Readonly<Record<number, Migration>> = MIGRATIONS,
  target = SCHEMA_VERSION,
): { def: Record<string, unknown>; from: number; errors: string[] } {
  const from = def.schemaVersion;
  if (typeof from !== "number" || !Number.isInteger(from) || from < 0) {
    return { def, from: -1, errors: [`schemaVersion: 정수 필요 (지금 버전은 ${target}. 새 게임은 "schemaVersion": ${target})`] };
  }
  if (from > target) return { def, from, errors: [`schemaVersion ${from}: 이 엔진은 ${target} 까지만 읽는다 (엔진을 올린다)`] };
  let cur = def;
  for (let v = from; v < target; v++) {
    const step = Object.hasOwn(migrations, v) ? migrations[v] : undefined;
    if (!step) return { def, from, errors: [`schemaVersion ${from}: 버전 ${v} → ${v + 1} 마이그레이션이 없다`] };
    cur = { ...step(cur), schemaVersion: v + 1 };
  }
  return { def: cur, from, errors: [] };
}
