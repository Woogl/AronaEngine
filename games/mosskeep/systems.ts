// Moss Keep 전용 시스템: 한 칸씩 걷기, 줍기, 말 걸기, 메뉴, 대화의 분기. 수치·이름은 game.json 의 with.
import { has } from "../../engine/sim/components.ts";
import { core, fieldCol, numCol } from "../../engine/sim/ecs.ts";
import { emits, num, ref, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import { tileAt } from "../../engine/sim/tilemap.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { C, F, V } from "./components.gen.ts";

const DIRS: [string, number, number][] = [
  ["left", -1, 0],
  ["right", 1, 0],
  ["up", 0, -1],
  ["down", 0, 1],
];

/** 한 칸씩 걷기: 칸 가운데에 서 있을 때 방향을 누르면 그쪽을 보고, 막히지 않았으면 옆 칸으로 간다 */
const gridWalk = system(
  { tag: ref("component"), speed: num(), blocker: ref("component"), stepEvent: emits() },
  "tag 엔티티(step 컴포넌트)가 칸 가운데에 서 있을 때 누르고 있는 방향(left·right·up·down)을 보고(step.dx·dy), 그 칸이 solid 타일도 blocker 엔티티 자리도 아니면 목표(step.tx·ty)로 삼아 stepEvent. 매 틱 목표 쪽으로 speed px 씩 간다 (칸 크기는 타일 크기)",
  (ctx, p) => {
    const cell = ctx.def.tilemap?.tileSize ?? 1;
    const blocked = (x: number, y: number) =>
      tileAt(ctx.def, Math.floor(x / cell), Math.floor(y / cell)).solid === true || ctx.rows(p.blocker).some(({ t, row }) => core(t).x[row] === x && core(t).y[row] === y);
    for (const t of ctx.tables(p.tag, C.step)) {
      const c = core(t);
      const tx = numCol(t, F.step.tx), ty = numCol(t, F.step.ty), dx = numCol(t, F.step.dx), dy = numCol(t, F.step.dy), ready = fieldCol(t, F.step.ready);
      if (!tx || !ty || !dx || !dy || !ready) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (ready[r] !== true) (tx[r] = c.x[r]), (ty[r] = c.y[r]), (ready[r] = true);
        const dir = c.x[r] === tx[r] && c.y[r] === ty[r] ? DIRS.find(([a]) => ctx.input.has(a)) : undefined;
        if (dir) {
          (dx[r] = dir[1]), (dy[r] = dir[2]);
          if (dir[1] !== 0) c.facing[r] = dir[1];
          const nx = c.x[r] + dir[1] * cell, ny = c.y[r] + dir[2] * cell;
          if (!blocked(nx, ny)) (tx[r] = nx), (ty[r] = ny), ctx.emit(p.stepEvent, t.ids[r]);
        }
        c.x[r] += Math.max(-p.speed, Math.min(p.speed, tx[r] - c.x[r]));
        c.y[r] += Math.max(-p.speed, Math.min(p.speed, ty[r] - c.y[r]));
      }
    }
  },
);

/** 줍기: 등불에 닿으면 가방에 넣는다 */
const collect = system({ pickup: ref("event") }, "pickup 이벤트(b=등불)마다 등불을 지우고 lantern 을 1 로", (ctx, p) => {
  for (const { b } of ctx.events(p.pickup)) {
    if (b === undefined || !ctx.alive(b)) continue;
    ctx.destroy(b);
    ctx.game.vars[V.lantern] = 1;
  }
});

/** 말 걸기: 바라보는 옆 칸의 npc 에게 action 을 누르면 누구인지 적고 대화 씬을 올린다 */
const interact = system(
  { action: ref("action"), tag: ref("component"), npc: ref("component"), scene: ref("scene") },
  "tag 엔티티가 칸 가운데에 서서 action 을 새로 누르면, 바라보는 옆 칸(step.dx·dy)에 npc 엔티티가 있을 때 talk 에 그 npc.who 를 적고 scene 을 올린다 (ctx.push)",
  (ctx, p) => {
    if (!ctx.pressed.has(p.action)) return;
    const cell = ctx.def.tilemap?.tileSize ?? 1;
    for (const { t, row } of ctx.rows(p.tag, C.step)) {
      const c = core(t);
      if (c.x[row] !== numCol(t, F.step.tx)?.[row] || c.y[row] !== numCol(t, F.step.ty)?.[row]) continue;
      const x = c.x[row] + (numCol(t, F.step.dx)?.[row] ?? 0) * cell, y = c.y[row] + (numCol(t, F.step.dy)?.[row] ?? 0) * cell;
      const npc = ctx.rows(p.npc).find((n) => core(n.t).x[n.row] === x && core(n.t).y[n.row] === y);
      if (!npc) continue;
      ctx.game.vars[V.talk] = numCol(npc.t, F.npc.who)?.[npc.row] ?? 0;
      ctx.push(p.scene);
    }
  },
);

/** 메뉴: 고른 버튼에 붙은 컴포넌트로 할 일을 정한다 (타이틀·일시정지·설정 화면이 함께 쓴다) */
const menu = system(
  { select: ref("event"), play: ref("scene"), settings: ref("scene"), title: ref("scene"), volumeStep: num() },
  "select 이벤트(a=고른 버튼)마다 버튼의 컴포넌트를 본다: to_play 면 play 씬으로, to_title 이면 title 씬으로, to_settings 면 settings 씬을 올리고, do_close 면 이 화면을 내린다. " +
    "set_lang 은 다음 언어로, set_volume 은 volume 을 volumeStep 만큼 올리고 volumeMax 를 넘으면 0 으로",
  (ctx, p) => {
    const v = ctx.game.vars;
    for (const { a } of ctx.events(p.select)) {
      const button = a === undefined ? undefined : ctx.get(a);
      if (!button) continue;
      if (has(button, C.to_play)) ctx.goto(p.play);
      else if (has(button, C.to_title)) ctx.goto(p.title);
      else if (has(button, C.to_settings)) ctx.push(p.settings);
      else if (has(button, C.do_close)) ctx.pop();
      else if (has(button, C.set_lang)) v[V.lang] = (v[V.lang] + 1) % (ctx.def.locale?.langs.length ?? 1);
      else if (has(button, C.set_volume)) v[V.volume] = v[V.volume] + p.volumeStep > v[V.volumeMax] ? 0 : v[V.volume] + p.volumeStep;
    }
  },
);

/** 대화의 분기: 누구와 어떤 상태에서 말하는지로 대사를 고르고, 선택지와 대화 끝에 할 일을 정한다 */
const talk = system(
  {
    elderWho: num(),
    sign: ref("dialogue"),
    ask: ref("dialogue"),
    accept: ref("dialogue"),
    decline: ref("dialogue"),
    wait: ref("dialogue"),
    thanks: ref("dialogue"),
    choice: ref("event"),
    end: ref("event"),
    clear: ref("scene"),
  },
  "씬 첫 틱: talk 가 elderWho 면 부탁을 받기 전에는 ask, 받은 뒤 등불이 있으면 thanks, 없으면 wait 대사를, 그 밖에는 sign 대사를 대화창에 건다. " +
    "choice 이벤트: 첫 선택지(0)면 quest=1·accept, 아니면 decline 대사로. end 이벤트: thanks 가 끝났으면 quest=2·clear 씬으로, 아니면 대화 씬을 내린다 (ctx.pop). dialogue 뒤에 둔다",
  (ctx, p) => {
    const v = ctx.game.vars;
    const say = (box: number, id: string) => (ctx.setField(box, F.dialogue.id, id), ctx.setField(box, F.dialogue.line, 0));
    if (ctx.game.sceneTick === 0)
      for (const { t, row } of ctx.rows(C.dialogue)) say(t.ids[row], v[V.talk] !== p.elderWho ? p.sign : v[V.quest] === 0 ? p.ask : v[V.lantern] > 0 ? p.thanks : p.wait);
    for (const { a } of ctx.events(p.choice)) {
      const box = a === undefined ? undefined : ctx.get(a);
      if (!box) continue;
      if (box.components.dialogue.choice === 0) (v[V.quest] = 1), say(box.id, p.accept);
      else say(box.id, p.decline);
    }
    for (const { a } of ctx.events(p.end)) {
      const box = a === undefined ? undefined : ctx.get(a);
      if (!box) continue;
      if (box.components.dialogue.id === p.thanks) (v[V.quest] = 2), ctx.goto(p.clear);
      else ctx.pop();
    }
  },
);

export const systems: SystemRegistry = { ...builtinSystems, gridWalk, collect, interact, menu, talk };
