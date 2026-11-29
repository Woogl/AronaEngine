// 시나리오 테스트 도우미: 입력을 순서대로 주고 "N틱 안에 이 일이 난다"를 확인한다 (게임 테스트용, 별도 테스트 언어는 없다).
//   const s = scenario(game).tap("start").hold("right", 30);
//   s.within(60, (st, ev) => ev.some((e) => e.type === "coin"), "오른쪽으로 가면 1초 안에 코인을 먹는다");
//   State 는 바뀌지 않는 값이라 fork() 로 같은 지점에서 갈라 여러 갈래를 시험한다.
import { applySaves, memorySaves, type MemorySaves } from "../sim/save.ts";
import { createState, step } from "../sim/world.ts";
import type { Replay } from "../sim/headless.ts";
import type { GameDef, GameEvent, State, SystemRegistry, Vars } from "../sim/types.ts";

/** 조건: 지금 State 와 이번 틱에 난 이벤트를 본다 */
export type Check = (state: State, events: GameEvent[]) => boolean;

export interface Scenario {
  /** 지금 State */
  readonly state: State;
  /** 지금까지 난 이벤트 전부 (틱 순서) */
  readonly events: GameEvent[];
  /** 지금까지 준 입력 (npm run sim -- <game> --replay 로 그대로 재생된다) */
  readonly replay: Replay;
  /** actions 를 ticks 틱 동안 누르고 있는다 ("@x,y" 는 포인터 위치, "~x,y" 는 아날로그 스틱) */
  hold(actions: string | string[], ticks: number): Scenario;
  /** 한 틱 누르고 한 틱 뗀다 (2틱) */
  tap(action: string): Scenario;
  /** 아무것도 누르지 않고 ticks 틱 */
  wait(ticks: number): Scenario;
  /** press 를 누른 채 한 틱씩 진행하다 check 가 참이 되면 그 틱에서 멈춘다. ticks 틱 안에 안 되면 what 과 마지막 상태로 실패한다.
   *  시작할 때 이미 참이면 아무것도 확인하지 않는 것이라 실패한다 */
  within(ticks: number, check: Check, what: string, press?: string | string[]): Scenario;
  /** 지금 지점에서 갈라진 새 시나리오 (원래 것은 그대로) */
  fork(): Scenario;
}

interface At {
  state: State;
  events: GameEvent[];
  inputs: string[][];
  saves: MemorySaves; // 진행 저장 슬롯 (이 시나리오 안에서만 남는다)
}

/** 게임(또는 고친 정의)을 seed 로 시작한다. saved 는 시작할 때의 저장 데이터 (def.save) */
export function scenario(game: { def: GameDef; systems: SystemRegistry }, opts: { seed?: number; saved?: Vars } = {}): Scenario {
  const seed = opts.seed ?? 1;
  const { def, systems } = game;
  const make = (at: At): Scenario => {
    const tick = (input: string[]): GameEvent[] => {
      const live = at.state.status === "playing"; // 판이 끝나면 틱이 멈추고 지난 이벤트가 남는다
      at.state = step(def, systems, at.state, input);
      at.inputs.push(input);
      const now = live ? at.state.events : [];
      at.events.push(...now);
      if (live) at.state = applySaves(def, at.state, at.saves);
      return now;
    };
    const list = (a: string | string[]) => (typeof a === "string" ? [a] : a);
    const self: Scenario = {
      get state() {
        return at.state;
      },
      get events() {
        return at.events;
      },
      get replay() {
        return { seed, inputs: [...at.inputs], ...(opts.saved ? { saved: opts.saved } : {}) };
      },
      hold(actions, ticks) {
        for (let i = 0; i < ticks; i++) tick(list(actions));
        return self;
      },
      tap(action) {
        tick([action]);
        tick([]);
        return self;
      },
      wait(ticks) {
        return self.hold([], ticks);
      },
      within(ticks, check, what, press = []) {
        const from = at.state.tick;
        if (check(at.state, [])) throw new Error(`시나리오 실패: ${what} (틱 ${from} 시작 전에 이미 참이라 확인이 되지 않는다)`);
        for (let i = 0; i < ticks; i++) if (check(at.state, tick(list(press)))) return self;
        const s = at.state;
        const scenes = [...s.below.map((b) => b.scene), s.scene].join(">");
        throw new Error(`시나리오 실패: ${what} (틱 ${from}~${s.tick}, ${ticks}틱 안에 안 됨. 씬 ${scenes}, 상태 ${s.status}, vars ${JSON.stringify(s.vars)})`);
      },
      fork() {
        return make({ state: at.state, events: [...at.events], inputs: [...at.inputs], saves: at.saves.copy() });
      },
    };
    return self;
  };
  return make({ state: createState(def, seed, opts.saved), events: [], inputs: [], saves: memorySaves() });
}
