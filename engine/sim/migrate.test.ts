// game.json 형식 버전: 옛 버전을 한 버전씩 올리고, 올릴 수 없는 정의는 이유와 함께 거부한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MIGRATIONS, migrateDef, SCHEMA_VERSION } from "./migrate.ts";

test("지금 버전의 정의는 그대로 돌려준다", () => {
  const def = { schemaVersion: SCHEMA_VERSION, id: "t" };
  const r = migrateDef(def);
  assert.deepEqual(r.errors, []);
  assert.equal(r.def, def);
  assert.equal(r.from, SCHEMA_VERSION);
});

test("옛 버전은 한 버전씩 차례로 올리고 schemaVersion 을 지금 버전으로 적는다", () => {
  const steps = {
    0: (d: Record<string, unknown>) => ({ ...d, a: 1 }),
    1: (d: Record<string, unknown>) => ({ ...d, b: Number(d.a) + 1 }),
  };
  const r = migrateDef({ schemaVersion: 0, id: "t" }, steps, 2);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.def, { schemaVersion: 2, id: "t", a: 1, b: 2 });
  assert.equal(r.from, 0);
  assert.deepEqual(migrateDef({ schemaVersion: 1, id: "t", a: 5 }, steps, 2).def, { schemaVersion: 2, id: "t", a: 5, b: 6 });
});

test("버전이 없거나 엔진보다 새것이거나 올릴 길이 없으면 거부한다", () => {
  assert.match(migrateDef({ id: "t" }).errors[0], /schemaVersion: 정수 필요/);
  assert.match(migrateDef({ schemaVersion: "1" }).errors[0], /정수 필요/);
  assert.match(migrateDef({ schemaVersion: 1.5 }).errors[0], /정수 필요/);
  assert.match(migrateDef({ schemaVersion: SCHEMA_VERSION + 1 }).errors[0], /까지만 읽는다/);
  assert.match(migrateDef({ schemaVersion: 0 }, {}, 1).errors[0], /0 → 1 마이그레이션이 없다/);
});

test("MIGRATIONS 는 버전 1 부터 지금 버전 바로 전까지 빠짐없이 있다 (1.0 이후의 모든 옛 버전을 올릴 수 있다)", () => {
  assert.deepEqual(Object.keys(MIGRATIONS).map(Number).sort((a, b) => a - b), Array.from({ length: SCHEMA_VERSION - 1 }, (_, i) => i + 1));
});

test("1 → 2: 키트 대화창(widgets 의 dialogue, ui_choice·ui_dialogue·ui_speaker, ui.dialogue)을 같은 모양의 게임 프리팹과 initial 로 옮긴다", () => {
  const old = {
    schemaVersion: 1,
    ui: { text: { size: 20, color: "#eee" }, button: { h: 40 }, dialogue: { w: 300, h: 100, tag: "#123", choiceW: 150 } },
    prefabs: { dialogue_box: { color: "#000" }, mine: { extends: "ui_dialogue" }, sign: { components: { label: { text: "ui_choice" } } } },
    scenes: {
      talk: {
        initial: [{ prefab: "face", pos: { x: 1, y: 2 } }],
        widgets: [{ dialogue: true, x: 200, y: 200 }],
        systems: [{ use: "dialogue", with: { advance: "ok", endEvent: "end", choice: "ui_choice" } }],
      },
    },
  };
  const { def, errors } = migrateDef(structuredClone(old), MIGRATIONS, 2);
  assert.deepEqual(errors, []);
  const talk = (def.scenes as Record<string, Record<string, unknown>>).talk;
  assert.equal(talk.widgets, undefined, "대화창만 있던 widgets 는 지운다");
  assert.deepEqual(talk.initial, [
    { prefab: "face", pos: { x: 1, y: 2 } },
    { prefab: "dialogue_box_2", pos: { x: 200, y: 200 } },
    { prefab: "dialogue_speaker", pos: { x: 125, y: 132.5 } },
  ], "키트처럼 이름표는 대화창 왼쪽 위 (글자 20 → 150×35)");
  assert.deepEqual((talk.systems as { with: Record<string, unknown> }[])[0].with.choice, "dialogue_choice");
  const prefabs = def.prefabs as Record<string, Record<string, unknown>>;
  assert.equal(prefabs.mine.extends, "dialogue_box_2", "이미 있는 이름은 피한다");
  assert.deepEqual(prefabs.sign, { components: { label: { text: "ui_choice" } } }, "화면 글은 바꾸지 않는다");
  assert.deepEqual(prefabs.dialogue_box_2, { extends: "ui_panel", collider: { w: 300, h: 100 }, components: { dialogue: {}, label: { size: 20, color: "#eee", align: "left", wrap: true } } });
  assert.deepEqual(prefabs.dialogue_speaker, { collider: { w: 150, h: 35 }, color: "#123", z: 1, components: { speaker: {}, label: { size: 17, color: "#eee" }, unlit: {} } });
  assert.deepEqual(prefabs.dialogue_choice, { extends: "ui_button", collider: { w: 150, h: 40 } });
  assert.deepEqual(def.ui, { text: { size: 20, color: "#eee" }, button: { h: 40 } });
  const plain = migrateDef({ schemaVersion: 1, ui: { dialogue: {} }, prefabs: { a: {} } }, MIGRATIONS, 2).def;
  assert.deepEqual([plain.ui, plain.prefabs], [undefined, { a: {} }], "대화창을 안 쓰던 게임은 프리팹을 더하지 않는다");
});

test("2 → 3: 오늘의 도전(daily) 필드를 지운다", () => {
  const r = migrateDef({ schemaVersion: 2, id: "g", title: "G", daily: true });
  assert.deepEqual(r.errors, []);
  const out = r.def as Record<string, unknown>;
  assert.equal(out.daily, undefined);
  assert.equal(out.schemaVersion, SCHEMA_VERSION);
  assert.equal(out.title, "G");
});

test("3 → 4: spawner 의 atSelf 는 상자 0 으로, 옛 위쪽 스포너는 월드 폭 상자를 월드 위쪽에", () => {
  const r = migrateDef({
    schemaVersion: 3,
    world: { width: 400, height: 300 },
    prefabs: { hatch: { components: { spawner: { prefab: "a", atSelf: true } }, collider: { w: 1, h: 1 } }, rain: { components: { spawner: { prefab: "a" } } }, a: {} },
    initial: [{ prefab: "rain", pos: { x: 0, y: 0 } }, { prefab: "hatch", pos: { x: 50, y: 60 } }],
  });
  assert.deepEqual(r.errors, []);
  const prefabs = r.def.prefabs as Record<string, { components: { spawner: Record<string, unknown> }; collider: unknown }>;
  assert.deepEqual(prefabs.hatch.components.spawner, { prefab: "a" });
  assert.deepEqual(prefabs.hatch.collider, { w: 0, h: 0 });
  assert.deepEqual(prefabs.rain.collider, { w: 400, h: 0 });
  assert.deepEqual(r.def.initial, [{ prefab: "rain", pos: { x: 200, y: -8 } }, { prefab: "hatch", pos: { x: 50, y: 60 } }]);
});

test("4 → 5: hurt 의 knockback 은 hurt 뒤 knockback 모듈의 lift 로 (tag 는 on 을 내는 시스템들이 고르는 것)", () => {
  const r = migrateDef({
    schemaVersion: 4,
    systems: [
      { use: "overlap", with: { a: "hero", b: "spike", enterEvent: "hit" } },
      { use: "overlap", with: { a: ["hero", "pet"], b: "foe", enterEvent: "hit" } },
      { use: "hurt", with: { on: "hit", invulnTicks: 60, knockback: 300, event: "hurt" } },
      { use: "move" },
    ],
    scenes: {
      two: { systems: [{ use: "touchHazard", with: { tag: "diver", event: "zap" } }, { use: "hurt", with: { on: "zap", invulnTicks: 5, knockback: 9, event: "ow" } }] },
      three: { systems: [{ use: "hurt", with: { on: "nobody", invulnTicks: 5, knockback: 9, event: "ow" } }] },
    },
  });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.def.systems, [
    { use: "overlap", with: { a: "hero", b: "spike", enterEvent: "hit" } },
    { use: "overlap", with: { a: ["hero", "pet"], b: "foe", enterEvent: "hit" } },
    { use: "hurt", with: { on: "hit", invulnTicks: 60, event: "hurt" } },
    { use: "knockback", with: { tag: ["hero", "pet"], on: "hurt", speed: 0, ticks: 0, lift: 300 } },
    { use: "move" },
  ]);
  const scenes = r.def.scenes as Record<string, { systems: unknown[] }>;
  assert.deepEqual(scenes.two.systems[2], { use: "knockback", with: { tag: "diver", on: "ow", speed: 0, ticks: 0, lift: 9 } });
  assert.deepEqual(scenes.three.systems, [{ use: "hurt", with: { on: "nobody", invulnTicks: 5, knockback: 9, event: "ow" } }], "고를 것을 못 찾으면 그대로 둬 검증기가 알린다");
});

test("5 → 6: shop 의 buy 는 buyEvent 로 (게임과 씬의 systems 모두, 다른 시스템의 buy 는 그대로)", () => {
  const r = migrateDef({
    schemaVersion: 5,
    systems: [{ use: "shop", with: { choice: "pick", buy: "bought" } }, { use: "mine", with: { buy: "keep" } }],
    scenes: { talk: { systems: [{ use: "shop", with: { buy: "paid" } }] } },
  });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.def.systems, [{ use: "shop", with: { choice: "pick", buyEvent: "bought" } }, { use: "mine", with: { buy: "keep" } }]);
  assert.deepEqual(r.def.scenes, { talk: { systems: [{ use: "shop", with: { buyEvent: "paid" } }] } });
});
