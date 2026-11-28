// 인스펙터 1차 (브라우저 전용, 시뮬레이션에 영향 없음): 히트박스, 상태 패널(vars·아키타입·fsm·선택한 엔티티), 일시정지·한 틱씩.
//   켜기: F2 또는 주소에 ?inspect. 켠 동안 P = 일시정지/재개, N = 한 틱 진행(일시정지 중), Alt+클릭 = 엔티티 선택.
//   AI 는 같은 정보를 __engine.dump() 로 읽는다. 이 화면은 사람이 확인할 때 쓴다.
import { core, entities, fieldCol, numCol, viewRow } from "../sim/ecs.ts";
import { screenToWorld, viewSize } from "../sim/camera.ts";
import type { DrawCmd } from "../sim/draw.ts";
import type { GameDef, State, Vec } from "../sim/types.ts";

export interface InspectorHost {
  def: GameDef;
  canvas: HTMLCanvasElement;
  state(): State;
  paused(): boolean;
  setPaused(p: boolean): void;
  stepOnce(): void;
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
  const panel = document.createElement("pre");
  panel.id = "arona-inspector";
  panel.style.cssText =
    "position:fixed;top:8px;right:8px;max-width:340px;max-height:90vh;overflow:auto;margin:0;padding:8px 10px;z-index:20;" +
    "background:rgba(2,6,23,0.85);color:#e2e8f0;font:11px/1.4 ui-monospace,Consolas,monospace;border:1px solid #334155;border-radius:6px;white-space:pre-wrap;" +
    "user-select:text;-webkit-user-select:text;touch-action:pan-y"; // 페이지는 선택·터치 이동을 막으므로(blockPageZoom) 패널만 다시 연다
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
    const view = viewSize(host.def);
    const { x, y } = screenToWorld(cam, { x: ((e.clientX - r.left) / r.width) * view.width, y: ((e.clientY - r.top) / r.height) * view.height });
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
      panel.textContent = [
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
