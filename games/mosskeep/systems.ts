// Moss Keep 전용 시스템: 한 칸씩 걷기(상자 밀기·열쇠 문), 줍기, 가방, 말 걸기, 설정, 대화의 분기. 수치·이름은 game.json 의 with.
import { core, fieldCol, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { arr, emits, num, obj, ref, str, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import { tileAt } from "../../engine/sim/tilemap.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { C, F, V, vars } from "./components.gen.ts";

const DIRS: [string, number, number][] = [
  ["left", -1, 0],
  ["right", 1, 0],
  ["up", 0, -1],
  ["down", 0, 1],
];

/** 엔티티가 차지한 칸의 가운데: 걷는 중(step)이면 가는 칸, 아니면 지금 자리 */
const cellAt = (t: SystemTable, r: number): [number, number] => {
  const tx = numCol(t, F.step.tx), ty = numCol(t, F.step.ty), ready = fieldCol(t, F.step.ready);
  return ready?.[r] === true && tx && ty ? [tx[r], ty[r]] : [core(t).x[r], core(t).y[r]];
};

/** 한 칸씩 걷기: 칸 가운데에 서 있을 때 방향을 누르면 그쪽을 보고, 막히지 않았으면 옆 칸으로 간다. 상자는 밀고, 열쇠가 있으면 문을 연다 */
const gridWalk = system(
  {
    tag: ref("component"),
    speed: num(),
    blocker: ref("component"),
    crate: ref("component"),
    gate: ref("component"),
    item: ref("component"),
    stepEvent: emits(),
    pushEvent: emits(),
    unlockEvent: emits(),
  },
  "tag 엔티티(step 컴포넌트)가 칸 가운데에 서 있을 때 누르고 있는 방향(left·right·up·down)을 보고(step.dx·dy), 그 칸이 solid 타일도 blocker 엔티티 자리도 아니면 목표(step.tx·ty)로 삼아 stepEvent. " +
    "그 칸의 blocker 가 crate 이고 그 너머 칸이 solid 타일·blocker·item 자리가 아니면 상자도 한 칸 밀고(pushEvent) 함께 간다. gate 이고 key 가 1 이상이면 key 를 하나 쓰고 문을 지운다(unlockEvent, 그 틱은 서 있다). " +
    "매 틱 tag·crate 엔티티가 목표 쪽으로 speed px 씩 간다 (칸 크기는 타일 크기)",
  (ctx, p) => {
    const cell = ctx.def.tilemap?.tileSize ?? 1;
    const wall = (x: number, y: number) => tileAt(ctx.def, Math.floor(x / cell), Math.floor(y / cell)).solid === true;
    const at = (tag: string, x: number, y: number) =>
      ctx.rows(tag).find(({ t, row }) => {
        const [cx, cy] = cellAt(t, row);
        return cx === x && cy === y;
      });
    const v = vars(ctx.game);
    for (const t of ctx.tables(p.tag, C.step)) {
      const c = core(t);
      const tx = numCol(t, F.step.tx), ty = numCol(t, F.step.ty), dx = numCol(t, F.step.dx), dy = numCol(t, F.step.dy), ready = fieldCol(t, F.step.ready);
      if (!tx || !ty || !dx || !dy || !ready) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (ready[r] !== true) (tx[r] = c.x[r]), (ty[r] = c.y[r]), (ready[r] = true);
        const dir = c.x[r] === tx[r] && c.y[r] === ty[r] ? DIRS.find(([a]) => ctx.input.has(a)) : undefined;
        if (!dir) continue;
        (dx[r] = dir[1]), (dy[r] = dir[2]);
        if (dir[1] !== 0) c.facing[r] = dir[1];
        const nx = c.x[r] + dir[1] * cell, ny = c.y[r] + dir[2] * cell;
        if (wall(nx, ny)) continue;
        const hit = at(p.blocker, nx, ny);
        if (hit && hit.t.components.includes(p.crate)) {
          const bx = nx + dir[1] * cell, by = ny + dir[2] * cell;
          if (wall(bx, by) || at(p.blocker, bx, by) || at(p.item, bx, by)) continue;
          ctx.setField(hit.t.ids[hit.row], F.step.tx, bx);
          ctx.setField(hit.t.ids[hit.row], F.step.ty, by);
          ctx.emit(p.pushEvent, hit.t.ids[hit.row]);
        } else if (hit) {
          if (hit.t.components.includes(p.gate) && v[V.key] > 0) (v[V.key] -= 1), ctx.emit(p.unlockEvent, hit.t.ids[hit.row]), ctx.destroy(hit.t.ids[hit.row]);
          continue;
        }
        (tx[r] = nx), (ty[r] = ny), ctx.emit(p.stepEvent, t.ids[r]);
      }
    }
    for (const tag of [p.tag, p.crate])
      for (const t of ctx.tables(tag, C.step)) {
        const c = core(t), tx = numCol(t, F.step.tx), ty = numCol(t, F.step.ty), ready = fieldCol(t, F.step.ready);
        if (!tx || !ty || !ready) continue;
        for (let r = 0; r < t.ids.length; r++) {
          if (ready[r] !== true) (tx[r] = c.x[r]), (ty[r] = c.y[r]), (ready[r] = true);
          c.x[r] += Math.max(-p.speed, Math.min(p.speed, tx[r] - c.x[r]));
          c.y[r] += Math.max(-p.speed, Math.min(p.speed, ty[r] - c.y[r]));
        }
      }
  },
);

/** 줍기: 등불·열쇠에 닿으면 가방에 넣는다 */
const collect = system({ pickup: ref("event") }, "pickup 이벤트(b=줍는 것)마다 그것을 지우고, key 컴포넌트면 key 를 1 올리고 아니면(등불) lantern 을 1 로", (ctx, p) => {
  for (const { b } of ctx.events(p.pickup)) {
    const e = b === undefined ? undefined : ctx.get(b);
    if (!e) continue;
    ctx.destroy(e.id);
    if (C.key in e.components) vars(ctx.game)[V.key] += 1;
    else vars(ctx.game)[V.lantern] = 1;
  }
});

/** 가방 화면: 가진 물건을 버튼 목록으로 놓고, 고른 물건의 설명을 보여 준다 */
const bag = system(
  { items: arr(obj({ var: str(), name: str(), desc: str(), icon: ref("prefab") })), x: num(), y: num(), gap: num(), iconX: num(), text: ref("prefab"), textY: num(), empty: str() },
  "씬 첫 틱: items 중 vars[var] 가 1 이상인 것마다 (x, y) 부터 gap 간격으로 아래로 ui_button(글: name ×개수, emit: var)과 그 왼쪽 iconX 만큼에 icon 프리팹을 만들고, (x, textY) 에 text 프리팹(label)을 하나 만든다. 다음 틱에 포커스를 첫 물건으로 옮긴다. " +
    "매 틱 포커스가 있는 버튼의 desc 를 text 의 label 에 쓴다 (가진 것이 없으면 empty). focus 뒤에 둔다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const owned = p.items.filter((it) => (v[it.var as keyof typeof v] as number) > 0);
    if (ctx.game.sceneTick === 0) {
      owned.forEach((it, i) => {
        const y = p.y + i * p.gap;
        const b = ctx.spawn("ui_button", { pos: { x: p.x, y } });
        ctx.setField(b, F.label.text, `${it.name} ×{${it.var}}`);
        ctx.setField(b, F.button.emit, it.var);
        ctx.spawn(it.icon, { pos: { x: p.x - p.iconX, y } });
      });
      ctx.spawn(p.text, { pos: { x: p.x, y: p.textY } });
    }
    // 다음 틱에 만든 버튼이 생기면 포커스를 첫 물건으로 (focus 가 씬 첫 틱에 위젯 버튼(닫기)에 포커스를 준다)
    if (ctx.game.sceneTick === 1 && owned.length)
      ctx.rows(C.button).forEach(({ t, row }) => ctx.setField(t.ids[row], F.button.focused, fieldCol(t, F.button.emit)?.[row] === owned[0].var));
    const now = ctx.rows(C.button).find(({ t, row }) => fieldCol(t, F.button.focused)?.[row] === true);
    const it = now && owned.find((o) => o.var === fieldCol(now.t, F.button.emit)?.[now.row]);
    for (const { t, row } of ctx.rows(C.bag_text)) ctx.setField(t.ids[row], F.label.text, it ? it.desc : p.empty);
  },
);

/** 말 걸기: 바라보는 옆 칸의 npc 에게 action 을 누르면 누구인지 적고 대화 씬을 올린다 */
const interact = system(
  { action: ref("action"), tag: ref("component"), npc: ref("component"), scene: ref("scene") },
  "tag 엔티티가 칸 가운데에 서서 action 을 새로 누르면, 바라보는 옆 칸(step.dx·dy)에 npc 엔티티가 있을 때 talk 에 그 npc.who(누구인지 이름)를 적고 scene 을 올린다 (ctx.push)",
  (ctx, p) => {
    if (!ctx.pressed.has(p.action)) return;
    const cell = ctx.def.tilemap?.tileSize ?? 1;
    for (const { t, row } of ctx.rows(p.tag, C.step)) {
      const c = core(t);
      if (c.x[row] !== numCol(t, F.step.tx)?.[row] || c.y[row] !== numCol(t, F.step.ty)?.[row]) continue;
      const x = c.x[row] + (numCol(t, F.step.dx)?.[row] ?? 0) * cell, y = c.y[row] + (numCol(t, F.step.dy)?.[row] ?? 0) * cell;
      const npc = ctx.rows(p.npc).find((n) => core(n.t).x[n.row] === x && core(n.t).y[n.row] === y);
      if (!npc) continue;
      vars(ctx.game)[V.talk] = String(fieldCol(npc.t, F.npc.who)?.[npc.row] ?? "");
      ctx.push(p.scene);
    }
  },
);

/** 설정 화면: 버튼이 낸 이벤트로 언어와 소리 크기를 바꾼다 (씬 전환은 버튼의 goto·push·pop 이 한다) */
const settings = system(
  { lang: ref("event"), volume: ref("event"), volumeStep: num() },
  "lang 이벤트마다 다음 언어로 (locale.langs 순서로 돌아가며), volume 이벤트마다 volume 을 volumeStep 만큼 올리고 volumeMax 를 넘으면 0 으로. focus 뒤에 둔다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const langs = ctx.def.locale?.langs ?? [v[V.lang]];
    ctx.events(p.lang).forEach(() => (v[V.lang] = langs[(langs.indexOf(v[V.lang]) + 1) % langs.length]));
    ctx.events(p.volume).forEach(() => (v[V.volume] = v[V.volume] + p.volumeStep > v[V.volumeMax] ? 0 : v[V.volume] + p.volumeStep));
  },
);

/** 대화의 분기: 누구와 어떤 상태에서 말하는지로 대사를 고르고, 선택지와 대화 끝에 할 일을 정한다 */
const talk = system(
  {
    elder: str(),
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
  "씬 첫 틱: talk 가 elder 면 부탁을 받기 전(quest none)에는 ask, 받은 뒤 등불이 있으면 thanks, 없으면 wait 대사를, 그 밖에는 sign 대사를 대화창에 건다. " +
    "choice 이벤트: 첫 선택지(0)면 quest=accepted·accept, 아니면 decline 대사로. end 이벤트: thanks 가 끝났으면 quest=done·clear 씬으로, 아니면 대화 씬을 내린다 (ctx.pop). dialogue 뒤에 둔다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const say = (box: number, id: string) => (ctx.setField(box, F.dialogue.id, id), ctx.setField(box, F.dialogue.line, 0));
    if (ctx.game.sceneTick === 0)
      for (const { t, row } of ctx.rows(C.dialogue)) say(t.ids[row], v[V.talk] !== p.elder ? p.sign : v[V.quest] === "none" ? p.ask : v[V.lantern] > 0 ? p.thanks : p.wait);
    for (const { a } of ctx.events(p.choice)) {
      const box = a === undefined ? undefined : ctx.get(a);
      if (!box) continue;
      if (box.components.dialogue.choice === 0) (v[V.quest] = "accepted"), say(box.id, p.accept);
      else say(box.id, p.decline);
    }
    for (const { a } of ctx.events(p.end)) {
      const box = a === undefined ? undefined : ctx.get(a);
      if (!box) continue;
      if (box.components.dialogue.id === p.thanks) (v[V.quest] = "done"), ctx.goto(p.clear);
      else ctx.pop();
    }
  },
);

export const systems: SystemRegistry = { ...builtinSystems, gridWalk, collect, bag, interact, settings, talk };
