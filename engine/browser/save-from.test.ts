// 옛 게임 id 의 저장 옮기기 테스트
import { test } from "node:test";
import assert from "node:assert/strict";
import { migrateSaves, type SaveStorage } from "./save-from.ts";
import type { GameDef } from "../sim/types.ts";

const memory = (init: Record<string, string>): SaveStorage & { data: Record<string, string> } => {
  const data = { ...init };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
};
const def = (save: GameDef["save"]) => ({ id: "new-name", save }) as GameDef;

test("save.from: 옛 id 의 저장 변수·키 설정·진행 슬롯을 새 id 로 복사하고 옛 저장은 남긴다", () => {
  const s = memory({ "arona:old-name": '{"best":4200}', "arona:old-name:keys": '{"fire":["f"]}', "arona:old-name:slot2": '{"v":1}' });
  assert.equal(migrateSaves(def({ vars: ["best"], slots: 2, from: ["old-name"] }), s), 3);
  assert.equal(s.data["arona:new-name"], '{"best":4200}');
  assert.equal(s.data["arona:new-name:keys"], '{"fire":["f"]}');
  assert.equal(s.data["arona:new-name:slot2"], '{"v":1}');
  assert.equal(s.data["arona:new-name:slot1"], undefined, "없는 슬롯은 만들지 않는다");
  assert.equal(s.data["arona:old-name"], '{"best":4200}', "옛 저장은 그대로");
});

test("save.from: 새 id 에 이미 저장이 있으면 덮어쓰지 않고, 앞에 적은 옛 id 가 먼저다", () => {
  const s = memory({ "arona:new-name": '{"best":9}', "arona:a:keys": "A", "arona:b:keys": "B", "arona:b": '{"best":1}' });
  migrateSaves(def({ vars: ["best"], from: ["a", "b"] }), s);
  assert.equal(s.data["arona:new-name"], '{"best":9}');
  assert.equal(s.data["arona:new-name:keys"], "A");
  assert.equal(migrateSaves(def({ vars: ["best"] }), memory({ "arona:a": "x" })), 0, "from 이 없으면 아무것도 안 한다");
});
