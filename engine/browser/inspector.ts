// 인스펙터 (브라우저 전용): 히트박스, 상태 패널(vars·아키타입·fsm·선택한 엔티티), 일시정지·한 틱씩, 되감기(타임라인), 값 고치기.
//   켜기: F2 또는 주소에 ?inspect. 켠 동안 P = 일시정지/재개, N = 한 틱 진행(일시정지 중), Alt+클릭 = 엔티티 선택.
//   되감기: 타임라인 막대를 끌면 이번 판의 그 틱 상태를 보여 준다 (멈춘다. 재개하면 거기서 이어 간다).
//   값 고치기: 이름 칸에 변수 이름(엔티티를 골랐으면 pos.x·health.hp 같은 경로), 값 칸에 값을 적고 Enter.
//   AI 는 같은 정보를 __engine.dump() 로 읽는다. 이 화면은 사람이 확인할 때 쓴다.
import { core, entities, fieldCol, numCol, viewRow } from "../sim/ecs.ts";
import { screenFrame, screenToWorld } from "../sim/camera.ts";
import { sceneDef } from "../sim/world.ts";
import type { DrawCmd } from "../sim/draw.ts";
import type { GameDef, Scalar, State, Vec } from "../sim/types.ts";

export interface InspectorHost {
  def: GameDef;
  canvas: HTMLCanvasElement;
  state(): State;
  paused(): boolean;
  setPaused(p: boolean): void;
  stepOnce(): void;
  /** 이번 판에서 지금 보고 있는 틱(at)과 기록된 틱 수(total) */
  ticks(): { at: number; total: number };
  seek(n: number): void;
  /** 값 고치기 (없는 이름·다른 타입이면 오류를 던진다) */
  setVar(name: string, value: Scalar): void;
  setField(id: number, path: string, value: Scalar): void;
}

/** 값 칸의 글 → 값: 숫자·true·false 는 그 값으로, 그 밖에는 글 그대로 */
export function parseValue(text: string): Scalar {
  const t = text.trim();
  if (t === "true" || t === "false") return t === "true";
  return t !== "" && Number.isFinite(Number(t)) ? Number(t) : text;
}

export function createInspector(host: InspectorHost) {
  let on = new URLSearchParams(location.search).has("inspect");
  let selected: number | undefined;
  let pausedByInspector = false; // 인스펙터가 멈췄으면 닫을 때 다시 돌린다 (__engine.pause() 는 그대로 둔다)
  const setOn = (v: boolean) => {
    on = v;
    if (!on && pausedByInspector && host.paused()) host.setPaused(false);
    if (!on) pausedByInspector = false;
    show();
  };
  const panel = document.createElement("div");
  panel.id = "arona-inspector";
  panel.style.cssText =
    "position:fixed;top:8px;right:8px;width:340px;max-width:90vw;max-height:90vh;overflow:auto;margin:0;padding:8px 10px;z-index:20;box-sizing:border-box;" +
    "background:rgba(2,6,23,0.85);color:#e2e8f0;font:11px/1.4 ui-monospace,Consolas,monospace;border:1px solid #334155;border-radius:6px;" +
    "user-select:text;-webkit-user-select:text;touch-action:pan-y"; // 페이지는 선택·터치 이동을 막으므로(blockPageZoom) 패널만 다시 연다
  const text = document.createElement("pre");
  text.style.cssText = "margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:inherit";
  const field = "box-sizing:border-box;background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:4px;font:inherit;padding:2px 4px;min-width:0";
  // 되감기: 이번 판의 틱을 고르는 막대
  const seekBar = document.createElement("input");
  seekBar.id = "arona-seek";
  seekBar.type = "range";
  seekBar.min = "0";
  seekBar.style.cssText = "width:100%;margin:6px 0 2px";
  seekBar.addEventListener("input", () => {
    host.seek(Number(seekBar.value));
    pausedByInspector = true;
  });
  const seekNote = document.createElement("div");
  // 값 고치기: 이름(변수 또는 고른 엔티티의 경로) + 값
  const editRow = document.createElement("form");
  editRow.id = "arona-edit";
  editRow.style.cssText = "display:flex;gap:4px;margin-top:6px";
  const editName = document.createElement("input"), editValue = document.createElement("input"), editGo = document.createElement("button");
  editName.style.cssText = field + ";flex:3";
  editValue.style.cssText = field + ";flex:2";
  editValue.placeholder = "값";
  editGo.style.cssText = field + ";cursor:pointer";
  editGo.textContent = "고치기";
  const editNote = document.createElement("div");
  editRow.append(editName, editValue, editGo);
  editRow.addEventListener("submit", (e) => {
    e.preventDefault();
    try {
      const value = parseValue(editValue.value);
      // 엔티티를 골랐어도 변수 이름을 적으면 변수를 고친다
      const name = editName.value.trim();
      if (selected === undefined || Object.hasOwn(host.state().vars, name)) host.setVar(name, value);
      else host.setField(selected, name, value);
      editNote.textContent = "고쳤다: 여기서부터 새 리플레이로 기록한다";
    } catch (err) {
      editNote.textContent = err instanceof Error ? err.message : String(err);
    }
  });
  panel.append(text, seekBar, seekNote, editRow, editNote);
  // 글 칸에 적는 동안 그 키가 게임 조작·재시작(R)·인스펙터 단축키로 가지 않게 (F2 는 닫기라 그대로).
  // 뗀 키(keyup)는 막지 않는다: 누른 채 글 칸으로 옮겨 와 떼도 게임에서 눌린 채로 남지 않게
  for (const box of [editName, editValue]) box.addEventListener("keydown", (e) => e.key !== "F2" && e.stopPropagation());
  // 막대를 놓으면 게임으로 초점을 돌린다 (막대에 남은 초점이 방향키를 가져가지 않게)
  for (const type of ["change", "pointerup"] as const) seekBar.addEventListener(type, () => host.canvas.focus());
  // "고치기" 버튼도 누른 뒤 초점을 돌린다 (버튼에 남은 초점이 Space·Enter 로 같은 고침을 또 하지 않게). 글 칸에서 Enter 로 고칠 때는 그대로 둔다
  editGo.addEventListener("pointerup", () => host.canvas.focus());
  // 게임 화면을 누르면 글 칸에서 빠져나와 다시 게임 키가 먹는다 (캔버스의 입력 처리가 기본 포커스 이동을 막는다)
  host.canvas.addEventListener("pointerdown", () => panel.contains(document.activeElement) && host.canvas.focus());
  const show = () => {
    if (on && !panel.isConnected) document.body.append(panel);
    if (!on) panel.remove();
  };
  show();

  addEventListener("keydown", (e) => {
    if (e.key === "F2") {
      setOn(!on);
      e.preventDefault();
    } else if (on && !e.repeat && (e.key === "p" || e.key === "P")) {
      host.setPaused(!host.paused());
      pausedByInspector = host.paused();
    }
    else if (on && (e.key === "n" || e.key === "N") && host.paused()) host.stepOnce();
  });
  // Alt+클릭: 그 자리에 있는 엔티티 선택. 창의 캡처 단계에서 받아 게임 입력(마우스 액션·재시작)에 닿지 않게 막는다
  addEventListener(
    "pointerdown",
    (e) => {
    if (!on || !e.altKey || e.target !== host.canvas) return;
    e.stopPropagation();
    e.preventDefault();
    const r = host.canvas.getBoundingClientRect();
    const cam = host.state().camera;
    const f = screenFrame(host.def, r.width / r.height);
    const { x, y } = screenToWorld(sceneDef(host.def, host.state().scene), cam, { x: ((e.clientX - r.left) / r.width) * f.width - f.ox, y: ((e.clientY - r.top) / r.height) * f.height - f.oy });
    const hit = entities(host.state())
      .filter((en) => Math.abs(en.pos.x - x) * 2 <= Math.max(en.collider.w, 8) && Math.abs(en.pos.y - y) * 2 <= Math.max(en.collider.h, 8))
      .pop(); // 위에 그려진(나중에 만든) 것
    selected = hit?.id;
    },
    { capture: true },
  );

  let last = 0;
  return {
    get enabled() {
      return on;
    },
    set enabled(v: boolean) {
      setOn(v);
    },
    /** 월드 좌표 히트박스 (충돌 크기). 선택한 엔티티는 노란색 */
    worldCmds(): DrawCmd[] {
      if (!on) return [];
      // 열을 바로 읽는다 (엔티티 복사본을 만들지 않게)
      const out: DrawCmd[] = [];
      for (const t of host.state().ecs.tables) {
        const c = core(t);
        for (let r = 0; r < t.ids.length; r++) {
          const color = t.ids[r] === selected ? "#facc15" : c.shape[r] === "circle" ? "#22d3ee" : "#4ade80";
          const x = c.x[r] - c.w[r] / 2, y = c.y[r] - c.h[r] / 2, w = c.w[r], h = c.h[r];
          out.push(
            { k: "rect", x, y, w, h: 1, color },
            { k: "rect", x, y: y + h - 1, w, h: 1, color },
            { k: "rect", x, y, w: 1, h, color },
            { k: "rect", x: x + w - 1, y, w: 1, h, color },
          );
        }
      }
      return out;
    },
    /** 패널 글 갱신 (초당 몇 번이면 충분) */
    update(now: number, renderer: string) {
      if (!on || now - last < 100) return;
      last = now;
      const s = host.state();
      const arche = s.ecs.tables.map((t) => `  ${t.components.join("+") || "(컴포넌트 없음)"}: ${t.ids.length}`);
      // 상태 머신(fsm): 엔티티마다 지금 상태와 그 상태로 지난 틱
      const fsms: string[] = [];
      for (const t of s.ecs.tables) {
        const name = fieldCol(t, "fsm.state"), ticks = numCol(t, "fsm.ticks");
        if (name && ticks) t.ids.forEach((id, r) => fsms.push(`#${id} ${String(name[r])} (${ticks[r]}틱)`));
      }
      const count = s.ecs.tables.reduce((n, t) => n + t.ids.length, 0);
      // 선택한 엔티티만 읽기 쉬운 JSON 으로 (전체 덤프를 만들지 않게). 사라졌으면 선택 해제
      let sel: ReturnType<typeof viewRow> | undefined;
      for (const t of s.ecs.tables) {
        const r = selected === undefined ? -1 : t.ids.indexOf(selected);
        if (r >= 0) sel = viewRow(t, r);
      }
      if (!sel) selected = undefined;
      const d = { tick: s.tick, scene: [...s.below.map((b) => b.scene), s.scene].join(" > "), status: s.status, vars: s.vars };
      const { at, total } = host.ticks();
      seekBar.max = String(total);
      if (document.activeElement !== seekBar) seekBar.value = String(at);
      seekNote.textContent = `타임라인 ${at} / ${total}틱${at < total ? " (되감음: 재개하면 여기서 이어 간다)" : ""}`;
      editName.placeholder = selected === undefined ? "변수 이름" : `#${selected} 의 pos.x · 컴포넌트.필드`;
      text.textContent = [
        `AronaEngine 인스펙터  (F2 닫기 · P ${host.paused() ? "재개" : "일시정지"} · N 한 틱 · Alt+클릭 선택)`,
        `렌더러 ${renderer} · 틱 ${d.tick} · 씬 ${d.scene || "-"} · ${d.status}${host.paused() ? " · 일시정지" : ""}`,
        `vars ${JSON.stringify(d.vars)}`,
        `엔티티 ${count}`,
        ...arche,
        ...(fsms.length ? [`상태 ${fsms.join(" · ")}`] : []),
        sel ? `선택 #${sel.id}\n${JSON.stringify(sel, null, 1)}` : "선택 없음",
      ].join("\n");
    },
  };
}
