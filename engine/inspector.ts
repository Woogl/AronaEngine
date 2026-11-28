// 인스펙터 1차 (브라우저 전용, 시뮬레이션에 영향 없음): 히트박스, 상태 패널(vars·아키타입·선택한 엔티티), 일시정지·한 틱씩.
//   켜기: F2 또는 주소에 ?inspect. 켠 동안 P = 일시정지/재개, N = 한 틱 진행(일시정지 중), Alt+클릭 = 엔티티 선택.
//   AI 는 같은 정보를 __engine.dump() 로 읽는다. 이 화면은 사람이 확인할 때 쓴다.
import { entities, dumpState } from "./ecs.ts";
import type { DrawCmd } from "./draw.ts";
import type { GameDef, State, Vec } from "./types.ts";

export interface InspectorHost {
  def: GameDef;
  canvas: HTMLCanvasElement;
  state(): State;
  cam(): Vec;
  paused(): boolean;
  setPaused(p: boolean): void;
  stepOnce(): void;
}

export function createInspector(host: InspectorHost) {
  let on = new URLSearchParams(location.search).has("inspect");
  let selected: number | undefined;
  const panel = document.createElement("pre");
  panel.id = "ruon-inspector";
  panel.style.cssText =
    "position:fixed;top:8px;right:8px;max-width:340px;max-height:90vh;overflow:auto;margin:0;padding:8px 10px;z-index:20;" +
    "background:rgba(2,6,23,0.85);color:#e2e8f0;font:11px/1.4 ui-monospace,Consolas,monospace;border:1px solid #334155;border-radius:6px;white-space:pre-wrap";
  const show = () => {
    if (on && !panel.isConnected) document.body.append(panel);
    if (!on) panel.remove();
  };
  show();

  addEventListener("keydown", (e) => {
    if (e.key === "F2") {
      on = !on;
      show();
      e.preventDefault();
    } else if (on && (e.key === "p" || e.key === "P")) host.setPaused(!host.paused());
    else if (on && (e.key === "n" || e.key === "N") && host.paused()) host.stepOnce();
  });
  // Alt+클릭: 그 자리에 있는 엔티티 선택 (게임 입력과 겹치지 않게 Alt)
  host.canvas.addEventListener("pointerdown", (e) => {
    if (!on || !e.altKey) return;
    const r = host.canvas.getBoundingClientRect();
    const cam = host.cam();
    const x = ((e.clientX - r.left) / r.width) * host.canvas.width + cam.x;
    const y = ((e.clientY - r.top) / r.height) * host.canvas.height + cam.y;
    const hit = entities(host.state())
      .filter((en) => Math.abs(en.pos.x - x) * 2 <= Math.max(en.size.x, 8) && Math.abs(en.pos.y - y) * 2 <= Math.max(en.size.y, 8))
      .pop(); // 위에 그려진(나중에 만든) 것
    selected = hit?.id;
    e.stopPropagation();
  });

  let last = 0;
  return {
    get enabled() {
      return on;
    },
    set enabled(v: boolean) {
      on = v;
      show();
    },
    /** 월드 좌표 히트박스 (충돌 크기). 선택한 엔티티는 노란색 */
    worldCmds(): DrawCmd[] {
      if (!on) return [];
      const out: DrawCmd[] = [];
      for (const e of entities(host.state())) {
        const color = e.id === selected ? "#facc15" : e.shape === "circle" ? "#22d3ee" : "#4ade80";
        const x = e.pos.x - e.size.x / 2, y = e.pos.y - e.size.y / 2, w = e.size.x, h = e.size.y;
        out.push(
          { k: "rect", x, y, w, h: 1, color },
          { k: "rect", x, y: y + h - 1, w, h: 1, color },
          { k: "rect", x, y, w: 1, h, color },
          { k: "rect", x: x + w - 1, y, w: 1, h, color },
        );
      }
      return out;
    },
    /** 패널 글 갱신 (초당 몇 번이면 충분) */
    update(now: number, renderer: string) {
      if (!on || now - last < 100) return;
      last = now;
      const d = dumpState(host.state());
      const sel = selected !== undefined ? d.entities.find((e) => e.id === selected) : undefined;
      panel.textContent = [
        `RuonEngine 인스펙터  (F2 닫기 · P ${host.paused() ? "재개" : "일시정지"} · N 한 틱 · Alt+클릭 선택)`,
        `렌더러 ${renderer} · 틱 ${d.tick} · 씬 ${d.scene || "-"} · ${d.status}${host.paused() ? " · 일시정지" : ""}`,
        `vars ${JSON.stringify(d.vars)}`,
        `엔티티 ${d.entities.length}`,
        ...d.archetypes.map((a) => `  ${a.components.join("+") || "(컴포넌트 없음)"}: ${a.count}`),
        sel ? `선택 #${sel.id}\n${JSON.stringify(sel, null, 1)}` : "선택 없음",
      ].join("\n");
    },
  };
}
