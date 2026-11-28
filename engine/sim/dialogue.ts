// 대사 장치: game.json dialogues 의 대사를 한 줄씩 대화창 엔티티(빌트인 컴포넌트 dialogue + label)에 보여 주고, 넘기기·선택지를 이벤트로 알린다 (빌트인 시스템 dialogue).
import { fieldCol } from "./ecs.ts";
import { arr, either, emits, num, obj, opt, ref, system } from "./params.ts";
import { resolvePrefab } from "./prefabs.ts";
import type { SystemRegistry } from "./types.ts";

export const dialogueSystems: SystemRegistry = {
  dialogue: system(
    {
      advance: either(ref("action"), arr(ref("action"))),
      endEvent: emits(),
      lineEvent: opt(emits()),
      speaker: opt(ref("component")),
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
        const lines = ctx.def.dialogues && Object.hasOwn(ctx.def.dialogues, id) ? ctx.def.dialogues[id].lines : undefined;
        if (!lines) throw new Error(`dialogue: 없는 대사 "${id}" (game.json dialogues)`);
        if (line >= lines.length) {
          ctx.setField(box, "dialogue.line", -1);
          ctx.emit(p.endEvent, box);
          continue;
        }
        const cur = lines[line];
        ctx.setField(box, "label.text", cur.text);
        if (p.speaker) for (const s of ctx.rows(p.speaker)) ctx.setField(s.t.ids[s.row], "label.text", cur.speaker ?? "");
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
          for (const [i, text] of cur.choices.entries()) {
            const b = ctx.spawn(p.choice, { pos: { x: p.choiceAt.x, y: p.choiceAt.y + i * p.choiceGap } });
            ctx.setField(b, "choice.index", i);
            ctx.setField(b, "choice.box", box);
            ctx.setField(b, "choice.of", `${id}:${line}`);
            ctx.setField(b, "label.text", text);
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
      check: (p, def) => {
        const given = ["choice", "choiceAt", "select", "choiceEvent"].filter((k) => p[k] !== undefined);
        if (given.length > 0 && given.length < 4) return "choice·choiceAt·select·choiceEvent 는 함께 적는다 (선택지를 쓸 때)";
        const comps = typeof p.choice === "string" ? resolvePrefab(def, p.choice)?.components : undefined;
        return comps && !(comps.button && comps.label) ? `choice 프리팹 "${p.choice}" 에는 button 과 label 컴포넌트가 필요하다` : undefined;
      },
    },
  ),
};
