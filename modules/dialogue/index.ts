// 기능 모듈 dialogue: 대화창 엔티티에 game.json dialogues 의 대사를 한 줄씩 보여 주고 선택지를 받는다.
import { fieldCol } from "../../engine/sim/ecs.ts";
import { arr, dataMap, either, emits, num, obj, opt, ref, system, text } from "../../engine/sim/params.ts";
import { extendsChain, resolvePrefab } from "../../engine/sim/prefabs.ts";
import type { ComponentDecl, GameDef, SystemRegistry } from "../../engine/sim/types.ts";

/** 대사: 이름 → 줄 목록 (game.json dialogues, 항목 폴더 dialogues/<이름>.json) */
export const DIALOGUES = dataMap(
  "dialogues",
  obj({
    lines: arr(
      obj({
        speaker: opt(text("말하는 이 (없으면 빈 칸)")),
        text: text("대사"),
        choices: opt(arr(text(), "선택지 글 목록 (있으면 넘기기 대신 고르기를 기다린다)")),
      }),
    ),
  }),
  "대사: 이름 → 줄 목록. 글은 HUD text 처럼 {변수}·{@문자열 키}",
  (name, d) => {
    if (!d.lines.length) return "줄이 하나 이상 필요";
    for (const [i, l] of d.lines.entries()) {
      if (l.text === "") return `lines[${i}].text: 빈 글`;
      if (l.choices && !l.choices.length) return `lines[${i}].choices: 선택지가 하나 이상 필요 (없으면 choices 를 뺀다)`;
      const empty = l.choices?.indexOf("") ?? -1;
      if (empty >= 0) return `lines[${i}].choices[${empty}]: 빈 글`;
    }
    return undefined;
  },
);

/** 이 모듈 전용 컴포넌트 (조립이 이 시스템을 쓰는 게임에 넣는다) */
const COMPONENTS: Record<string, ComponentDecl> = {
  dialogue: { fields: { id: "", line: 0, choice: -1 }, doc: "대화창: 대사(id)의 몇 번째 줄(line, 0부터, -1 이면 쉼)인지와 고른 선택지 번호(choice). label 과 함께 프리팹에 붙이고, 게임 시스템이 ctx.setField 로 id·line 을 바꿔 시작·분기한다" },
  speaker: { fields: {}, doc: "말하는 이 이름표: 지금 줄의 말하는 이를 이 엔티티의 label 에 쓴다 (label 과 함께 프리팹에 붙인다)" },
  choice: { fields: { index: 0, box: 0, of: "" }, doc: "선택지 버튼: dialogue 가 만든 버튼의 번호(index, 0부터)와 어느 대화창(box)의 어느 줄(of)의 선택지인지. 직접 붙이지 않는다" },
};

/** 대화창 프리팹은 label 과 함께, 처음 대사(dialogue.id)는 있는 대사여야 한다 */
function prefabProblem(def: GameDef): string | undefined {
  for (const name of Object.keys(def.prefabs ?? {})) {
    if (extendsChain(def, name).cycle) continue; // 순환은 엔진 검증이 알린다
    const comps = resolvePrefab(def, name)?.components;
    if (comps?.dialogue && !comps.label) return `프리팹 ${name}: dialogue 컴포넌트에는 label 이 함께 필요하다 (대사를 쓸 곳)`;
    if (comps?.speaker && !comps.label) return `프리팹 ${name}: speaker 컴포넌트에는 label 이 함께 필요하다`;
    const id = comps?.dialogue?.id;
    if (typeof id === "string" && id !== "" && !Object.hasOwn(DIALOGUES.read(def), id)) return `프리팹 ${name}.components.dialogue.id: dialogues 에 없는 대사 "${id}"`;
  }
  return undefined;
}

const dialogue = system(
  {
    advance: either(ref("action"), arr(ref("action"))),
    endEvent: emits(),
    lineEvent: opt(emits()),
    choice: opt(ref("prefab")),
    choiceAt: opt(obj({ x: num(), y: num() })),
    choiceGap: opt(num(), 48),
    select: opt(ref("event")),
    choiceEvent: opt(emits()),
  },
  "dialogue 컴포넌트 엔티티(대화창)의 label 에 dialogues[dialogue.id] 의 dialogue.line 번째 줄을 쓴다 (말하는 이는 speaker 컴포넌트 엔티티의 label 에). " +
    "advance 를 새로 누르면 다음 줄(lineEvent), 마지막 줄 다음이면 endEvent(a=대화창)를 한 번 내고 line 을 -1(쉼)로 둔다. " +
    "선택지가 있는 줄에서는 choice 프리팹(button·label)을 choiceAt 부터 아래로 choiceGap 간격으로 만들고, focus 의 이벤트 select 로 고르면 dialogue.choice 에 고른 번호(0부터)를 적고 choiceEvent(a=대화창)를 낸 뒤 다음 줄로 간다. " +
    "선택지가 있는 대사를 보여 줄 씬의 dialogue 에는 choice 쪽 네 항목을 모두 적는다. 대화창이 여럿이면 버튼은 대화창마다 따로다. 어느 대사로 이어 갈지는 게임 시스템이 choiceEvent·endEvent 를 보고 dialogue.id·line 을 ctx.setField 로 바꿔 정한다. focus 뒤, 그 게임 시스템 앞에 둔다",
  (ctx, p) => {
    const dialogues = DIALOGUES.read(ctx.def);
    const pressed = (typeof p.advance === "string" ? [p.advance] : p.advance).some((a) => ctx.pressed.has(a));
    const choices = ctx.rows("choice");
    for (const { t, row } of ctx.rows("dialogue")) {
      const box = t.ids[row];
      const id = String(fieldCol(t, "dialogue.id")?.[row]), line = Number(fieldCol(t, "dialogue.line")?.[row]);
      // 이 대화창의 이 줄에 딸린 버튼만 쓴다. 게임 시스템이 대사를 바꿨으면 지난 줄의 버튼은 지운다
      const mine = choices.filter((b) => fieldCol(b.t, "choice.box")?.[b.row] === box);
      const buttons = mine.filter((b) => fieldCol(b.t, "choice.of")?.[b.row] === `${id}:${line}`);
      for (const b of mine) if (!buttons.includes(b)) ctx.destroy(b.t.ids[b.row]);
      if (line < 0 || id === "") continue;
      const lines = Object.hasOwn(dialogues, id) ? dialogues[id].lines : undefined;
      if (!lines) throw new Error(`dialogue: 없는 대사 "${id}" (game.json dialogues)`);
      if (line >= lines.length) {
        ctx.setField(box, "dialogue.line", -1);
        ctx.emit(p.endEvent, box);
        continue;
      }
      const cur = lines[line];
      ctx.setField(box, "label.text", cur.text);
      for (const s of ctx.rows("speaker", "label")) ctx.setField(s.t.ids[s.row], "label.text", cur.speaker ?? "");
      const next = () => {
        ctx.setField(box, "dialogue.line", line + 1);
        if (p.lineEvent) ctx.emit(p.lineEvent, box);
      };
      if (!cur.choices) {
        if (pressed) next();
        continue;
      }
      if (!buttons.length) {
        if (!p.choice || !p.choiceAt) throw new Error(`dialogue: 선택지가 있는 대사 "${id}" 에는 choice·choiceAt·select·choiceEvent 가 필요하다`);
        for (const [i, label] of cur.choices.entries()) {
          const b = ctx.spawn(p.choice, { pos: { x: p.choiceAt.x, y: p.choiceAt.y + i * p.choiceGap } });
          ctx.setField(b, "choice.index", i);
          ctx.setField(b, "choice.box", box);
          ctx.setField(b, "choice.of", `${id}:${line}`);
          ctx.setField(b, "label.text", label);
        }
        continue;
      }
      const picked = p.select === undefined ? undefined : ctx.events(p.select).map((e) => buttons.find((b) => b.t.ids[b.row] === e.a)).find((b) => b);
      if (!picked) continue;
      ctx.setField(box, "dialogue.choice", Number(fieldCol(picked.t, "choice.index")?.[picked.row]));
      for (const b of buttons) ctx.destroy(b.t.ids[b.row]);
      if (p.choiceEvent) ctx.emit(p.choiceEvent, box);
      next();
    }
  },
  {
    components: COMPONENTS,
    data: [DIALOGUES],
    check: (p, def) => {
      const given = ["choice", "choiceAt", "select", "choiceEvent"].filter((k) => p[k] !== undefined);
      if (given.length > 0 && given.length < 4) return "choice·choiceAt·select·choiceEvent 는 함께 적는다 (선택지를 쓸 때)";
      const comps = typeof p.choice === "string" && !extendsChain(def, p.choice).cycle ? resolvePrefab(def, p.choice)?.components : undefined;
      if (comps && !(comps.button && comps.label)) return `choice 프리팹 "${p.choice}" 에는 button 과 label 컴포넌트가 필요하다`;
      return prefabProblem(def);
    },
  },
);

export const systems: SystemRegistry = { dialogue };
