// 기능 모듈 achievements: 저장되는 변수가 game.json achievements 의 달성 값에 닿으면 달성 이벤트를 내고 알림·목록 칸을 채운다.
import { core, fieldCol, numCol } from "../../engine/sim/ecs.ts";
import { bool, dataMap, str, emits, num, obj, opt, ref, system, text } from "../../engine/sim/params.ts";
import { extendsChain, resolvePrefab } from "../../engine/sim/prefabs.ts";
import type { ComponentDecl, Ctx, GameDef, SystemRegistry, Vars } from "../../engine/sim/types.ts";

/** 업적: 이름 → 항목 (game.json achievements, 항목 폴더 achievements/<이름>.json). 적은 순서가 업적 번호 (이벤트의 a, 목록 칸 순서) */
export const ACHIEVEMENTS = dataMap(
  "achievements",
  obj({
    title: text("제목"),
    text: text("설명 (어떻게 달성하나)"),
    var: str("달성을 담은 save.vars 변수: 참거짓은 true, 숫자는 goal 이상이면 달성. 게임 규칙은 이 변수만 바꾼다"),
    goal: opt(num("숫자 변수의 달성 값 (숫자 변수면 필수). 값이 다시 줄면 다시 잠기니 최고 기록·누적 수를 쓴다")),
    icon: opt(str("알림·목록 칸의 아이콘: sprites·animations 이름 (achievement_part icon 칸의 그림)")),
    hidden: opt(bool("달성 전에는 목록 칸에 제목을 ??? 로, 설명을 비워 둔다")),
  }),
  "업적: 이름 → 제목·설명·달성을 담은 저장 변수(var, 숫자면 goal)·아이콘. 달성은 따로 담지 않고 그 변수에서 읽는다",
  (name, a, def) => {
    const v = def.vars?.[a.var];
    if (!(def.save?.vars ?? []).includes(a.var) || (typeof v !== "boolean" && typeof v !== "number")) return `var: save.vars 의 참거짓·숫자 변수가 아닌 "${a.var}" (저장되는 변수여야 달성이 남는다)`;
    if (typeof v === "number" && (a.goal === undefined || !Number.isFinite(a.goal))) return `goal: 숫자 변수 "${a.var}" 의 업적은 goal(달성 값)이 필요`;
    if (typeof v === "boolean" && a.goal !== undefined) return "goal: 참거짓 변수의 업적은 goal 을 쓰지 않는다 (true 가 달성)";
    if (a.icon !== undefined && !Object.hasOwn(def.sprites ?? {}, a.icon) && !Object.hasOwn(def.animations ?? {}, a.icon)) return `icon: 없는 스프라이트·애니메이션 "${a.icon}"`;
    if (a.title === "") return "title: 빈 글";
    return undefined;
  },
);

type Achievement = ReturnType<typeof ACHIEVEMENTS.read>[string];

/** 업적이 달성됐나: 참거짓 변수는 true, 숫자 변수는 goal 이상 */
export function achieved(a: Achievement, vars: Vars): boolean {
  const v = vars[a.var];
  return typeof v === "number" ? v >= (a.goal ?? 1) : v === true;
}

/** 업적마다 달성했으면 "1", 아니면 "0" (적은 순서) */
const flags = (def: GameDef, vars: Vars) => Object.values(ACHIEVEMENTS.read(def)).map((a) => (achieved(a, vars) ? "1" : "0")).join("");

/** 이 모듈 전용 컴포넌트 (조립이 이 시스템을 쓰는 게임에 넣는다) */
const COMPONENTS: Record<string, ComponentDecl> = {
  achievement_log: { fields: { done: "" }, doc: "업적 기록: 지난 틱에 달성돼 있던 업적 (적은 순서로 \"1\"·\"0\"). log 프리팹에 붙인다. achievements 가 씬마다 하나 만들어 쓴다 (직접 놓지 않는다)" },
  achievement: { fields: { index: -1, filled: false }, doc: "업적 칸 (알림·목록 칸 프리팹의 바탕): 몇 번째 업적(index)인지. achievements 가 칸을 만들고 다음 틱에 achievement_part 자식에 제목·설명·아이콘을 채운다 (filled)" },
  achievement_part: { fields: { part: "text" }, doc: "업적 칸의 자식 (프리팹 children 으로 붙인다): part 가 title 이면 label 에 제목, text 면 설명(숫자 업적이 아직이면 진행 n/goal), icon 이면 그림을 업적 icon 으로" },
  achievement_list: { fields: { filled: false }, doc: "업적 목록 상자 (ui_list 를 이어받은 프리팹에 붙인다): 씬 첫 틱에 achievements 가 row 프리팹 칸을 업적마다 하나씩 자식으로 넣는다" },
};

/** 칸 하나를 채운다: 제목·설명·아이콘(achievement_part 자식), 달성 못 한 목록 칸은 lockedAlpha 로 흐리게 */
function fill(ctx: Ctx, root: number, a: Achievement, done: boolean, toast: boolean, lockedAlpha: number) {
  const secret = !done && !toast && a.hidden === true;
  const alpha = done ? 1 : lockedAlpha;
  if (!toast) ctx.setField(root, "look.alpha", alpha); // 알림의 나타나기·사라지기는 그 프리팹(tween)이 정한다
  const v = ctx.game.vars[a.var];
  for (const { t, row } of ctx.rows("achievement_part", "parent")) {
    if (numCol(t, "parent.id")?.[row] !== root) continue;
    const id = t.ids[row];
    const part = fieldCol(t, "achievement_part.part")?.[row];
    if (!toast) ctx.setField(id, "look.alpha", alpha);
    if (part === "title") ctx.setField(id, "label.text", secret ? "???" : a.title);
    else if (part === "icon") core(t).sprite[row] = secret ? null : (a.icon ?? null);
    else if (part === "text") ctx.setField(id, "label.text", secret ? "" : typeof v === "number" && !done && !toast ? `${a.text}  ${Math.max(0, Math.floor(v))}/${a.goal}` : a.text);
  }
}

/** 프리팹(펼친)의 컴포넌트 (순환이면 undefined: 엔진 검증이 알린다) */
const comps = (def: GameDef, name: unknown) => (typeof name !== "string" || extendsChain(def, name).cycle ? undefined : resolvePrefab(def, name)?.components);

const achievements = system(
  {
    event: emits("달성한 틱에 내는 이벤트 (a = 업적 번호, 적은 순서로 0부터)"),
    log: ref("prefab", "achievement_log 컴포넌트를 가진 프리팹 (보이지 않게 collider w·h 0): 씬마다 처음 틱에 하나 만들어 지난 달성을 적어 둔다"),
    toast: opt(ref("prefab", "달성 알림 칸 프리팹 (achievement + achievement_part 자식들, 보통 screen·lifespan·tween 도): 달성하면 toastAt 에 만든다. 사라지는 것은 그 프리팹의 lifespan 이 정한다")),
    toastAt: opt(obj({ x: num(), y: num() }, "알림 자리 (기본: 화면 위 가운데, 위에서 32)")),
    toastGap: opt(num("알림이 여럿 떠 있으면 아래로 이만큼씩 (칸 높이 + 사이)"), 48),
    row: opt(ref("prefab", "목록 칸 프리팹 (achievement·parent + achievement_part 자식들, ui_list 칸): achievement_list 상자마다 업적 수만큼 넣는다")),
    lockedAlpha: opt(num("달성 못 한 목록 칸의 look.alpha"), 0.4),
  },
  "game.json achievements 의 업적이 이번 틱에 달성됐으면(var 가 true 가 되거나 goal 에 닿으면) event(a=업적 번호)를 내고 toast 프리팹을 toastAt 에 만든다 (이미 떠 있는 알림 수 × toastGap 만큼 아래). " +
    "지난 달성은 씬마다 처음 틱에 만드는 log 엔티티에 적으므로, 씬에 들어온 첫 틱에 달성된 것은 알림 없이 기록만 된다. 올린 씬(일시정지)에서 달성된 것은 내려온 틱에 알린다. " +
    "achievement_list 상자(ui_list)가 있으면 첫 틱에 row 칸을 업적마다 넣는다. 칸(알림·목록)은 만든 다음 틱에 제목·설명·아이콘이 채워지고, 달성 못 한 목록 칸은 lockedAlpha 로 흐리게, hidden 이면 ??? 로. 게임 규칙 시스템들 뒤에 둔다",
  (ctx, p) => {
    const list = Object.values(ACHIEVEMENTS.read(ctx.def));
    const now = flags(ctx.def, ctx.game.vars);
    const logs = ctx.rows("achievement_log");
    if (!logs.length) ctx.setField(ctx.spawn(p.log), "achievement_log.done", now);
    else {
      const { t, row } = logs[0], before = String(fieldCol(t, "achievement_log.done")?.[row] ?? "");
      if (before !== now) {
        let shown = p.toast === undefined ? 0 : ctx.rows("achievement").filter((r) => core(r.t).prefab[r.row] === p.toast).length;
        // 업적 목록이 바뀐 게임의 기록(길이가 다름)은 알리지 않고 새로 적는다
        if (before.length === now.length)
          for (let i = 0; i < now.length; i++) {
            if (now[i] !== "1" || before[i] !== "0") continue;
            ctx.emit(p.event, i);
            if (p.toast === undefined) continue;
            const at = p.toastAt ?? { x: (ctx.def.view ?? ctx.def.world).width / 2, y: 32 };
            const id = ctx.spawn(p.toast, { pos: { x: at.x, y: at.y + shown++ * p.toastGap } });
            ctx.setField(id, "achievement.index", i);
          }
        ctx.setField(t.ids[row], "achievement_log.done", now);
      }
    }
    // 목록 상자: 첫 틱에 칸을 넣는다
    if (p.row !== undefined)
      for (const { t, row } of ctx.rows("achievement_list")) {
        if (fieldCol(t, "achievement_list.filled")?.[row] === true) continue;
        ctx.setField(t.ids[row], "achievement_list.filled", true);
        list.forEach((_, i) => {
          const id = ctx.spawn(p.row!);
          ctx.setField(id, "parent.id", t.ids[row]);
          ctx.setField(id, "achievement.index", i);
        });
      }
    // 지난 틱에 만든 칸(자식이 이제 보인다)을 채운다
    for (const { t, row } of ctx.rows("achievement")) {
      if (fieldCol(t, "achievement.filled")?.[row] === true) continue;
      const i = Number(numCol(t, "achievement.index")?.[row] ?? -1);
      if (!list[i]) continue;
      ctx.setField(t.ids[row], "achievement.filled", true);
      fill(ctx, t.ids[row], list[i], now[i] === "1", core(t).prefab[row] === p.toast, p.lockedAlpha);
    }
  },
  {
    components: COMPONENTS,
    data: [ACHIEVEMENTS],
    check: (p, def) => {
      if (!comps(def, p.log)?.achievement_log) return `log 프리팹 "${p.log}" 에는 achievement_log 컴포넌트가 필요하다`;
      for (const k of ["toast", "row"] as const) {
        const c = comps(def, p[k]);
        if (p[k] !== undefined && c && !c.achievement) return `${k} 프리팹 "${p[k]}" 에는 achievement 컴포넌트가 필요하다 (제목·설명·아이콘은 achievement_part 자식)`;
      }
      if (p.row !== undefined && !comps(def, p.row)?.parent) return `row 프리팹 "${p.row}" 에는 parent 컴포넌트가 필요하다 (목록 상자의 칸, parent: { "flip": false })`;
      return undefined;
    },
  },
);

export const systems: SystemRegistry = { achievements };
