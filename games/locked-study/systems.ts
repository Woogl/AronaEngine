// Locked Study 전용 시스템 (게임 규칙): 보는 쪽으로 걷기, 바라보는 물건 고르기·강조, 조사하기(퍼즐 진행), 인벤토리(고르기·합치기), 물건 살펴보기(돌려 보기), 키패드, 경첩·서랍 자세, 힌트·시계, 탈출.
import { core, fieldCol, numCol } from "../../engine/sim/ecs.ts";
import { cosSin } from "../../engine/sim/math.ts";
import { arr, dict, emits, num, obj, ref, stageOf, str, system, tags } from "../../engine/sim/params.ts";
import { rayHit } from "../../engine/sim/spatial.ts";
import type { Ctx, SystemRegistry } from "../../engine/sim/types.ts";
import { V, vars } from "./components.gen.ts";

/** 가진 물건 (vars.inv 는 쉼표로 이은 물건 id) */
const invOf = (ctx: Ctx) => String(vars(ctx.game)[V.inv]).split(",").filter(Boolean);
const setInv = (ctx: Ctx, list: string[]) => void (vars(ctx.game)[V.inv] = list.join(","));
/** spot.id 가 id 인 엔티티 번호 (없으면 0) */
function spotId(ctx: Ctx, id: string): number {
  for (const { t, row } of ctx.rows("spot")) if (fieldCol(t, "spot.id")?.[row] === id && ctx.alive(t.ids[row])) return t.ids[row];
  return 0;
}
/** 끝낸 퍼즐 단계 (vars.done 은 쉼표로 이은 단계 이름, stage 는 그 수) */
const doneOf = (ctx: Ctx) => String(vars(ctx.game)[V.done]).split(",").filter(Boolean);
const mark = (ctx: Ctx, step: string) => {
  const v = vars(ctx.game), done = doneOf(ctx);
  if (done.includes(step)) return;
  [v[V.done], v[V.stage]] = [[...done, step].join(","), done.length + 1];
};
/** 글 틀의 {이름} 을 값으로 바꾼다 */
const fill = (text: string, vals: Record<string, string>) => text.replace(/\{(\w+)\}/g, (all, k: string) => vals[k] ?? all);
/** 초를 "분:초" 글로 */
const clockText = (sec: number) => {
  const s = Math.floor(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
/** 목적격 조사를 붙인다 (마지막 글자에 받침이 있으면 "을", 없으면 "를") */
const object = (word: string) => {
  const last = word.charCodeAt(word.length - 1) - 0xac00;
  return `${word}${last >= 0 && last < 11172 && last % 28 ? "을" : "를"}`;
};
/** 한동안 화면 가운데 아래에 뜨는 글 */
const say = (ctx: Ctx, text: string, ticks: number) => {
  const v = vars(ctx.game);
  [v[V.msg], v[V.msgTicks]] = [text, ticks];
};
/** 보이게 하고(look.alpha 1) 고를 수 있게 한다 */
const reveal = (ctx: Ctx, id: string) => {
  const e = spotId(ctx, id);
  if (e) ctx.setField(e, "look.alpha", 1);
};
/** 트윈 시계를 0 으로 돌려 움직임을 시작한다 (처음에는 아주 큰 음수라 멈춰 있다) */
const play = (ctx: Ctx, id: string) => {
  const e = spotId(ctx, id);
  if (e) ctx.setField(e, "tween.ticks", 0);
};

const viewWalk = system(
  { tag: tags(), speed: num(), accel: num() },
  "tag 엔티티(플레이어)를 보는 쪽(yaw) 기준으로 걷게 한다: up 앞·down 뒤·left·right 옆걸음 (스틱이면 그 세기로, 대각선도 speed 를 넘지 않는다). 속도는 초당 accel 배로 목표에 다가가고, 손을 떼면 1px/초 아래에서 멈춘다. 벽은 move3d 가 맡는다",
  (ctx, p) => {
    const [cy, sy] = cosSin(vars(ctx.game)[V.yaw]);
    let fwd = (ctx.input.has("up") ? 1 : 0) - (ctx.input.has("down") ? 1 : 0);
    let side = (ctx.input.has("right") ? 1 : 0) - (ctx.input.has("left") ? 1 : 0);
    if (ctx.stick) [fwd, side] = [-ctx.stick.y, ctx.stick.x];
    const len = Math.sqrt(fwd * fwd + side * side);
    if (len > 1) [fwd, side] = [fwd / len, side / len];
    const tx = (cy * fwd - sy * side) * p.speed, ty = (sy * fwd + cy * side) * p.speed;
    const k = Math.min(1, p.accel * ctx.dt);
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        [c.vx[r], c.vy[r]] = [c.vx[r] + (tx - c.vx[r]) * k, c.vy[r] + (ty - c.vy[r]) * k];
        if (!tx && !ty && Math.abs(c.vx[r]) + Math.abs(c.vy[r]) < 1) [c.vx[r], c.vy[r]] = [0, 0]; // 손을 떼면 끝내 멈춘다
      }
    }
  },
  { stages: stageOf("steer") },
);

const gaze = system(
  { who: ref("component"), eye: num(), reach: num(), blocks: tags(), tint: str(), mix: num(), prompt: str() },
  "who(플레이어) 눈(발 + eye)에서 보는 방향(yaw·pitch)으로 광선을 쏴 reach 안에서 처음 닿은 것이 보이는 spot 이면 aim(spot.id)·prompt(prompt 글 틀의 {say} = spot.say)에 적고 그 물건만 tint 색으로 mix 만큼 강조한다. blocks(가구·벽)가 먼저 닿으면 아무것도 고르지 않는다",
  (ctx, p) => {
    const v = vars(ctx.game), me = ctx.rows(p.who)[0];
    let aim = "", sayText = "", aimId = 0;
    if (me) {
      const c = core(me.t), z = numCol(me.t, "height.z")?.[me.row] ?? 0;
      const [cy, sy] = cosSin(v[V.yaw]), [cp, sp] = cosSin(v[V.pitch]);
      const spots = ctx.rows("spot").filter(({ t, row }) => (numCol(t, "look.alpha")?.[row] ?? 1) > 0);
      const hit = rayHit({ x: c.x[me.row], y: c.y[me.row], z: z + p.eye }, { x: cp * cy, y: cp * sy, z: -sp }, p.reach, [...spots, ...ctx.rows(p.blocks)]);
      if (hit && spots.some((s) => s.t === hit.t && s.row === hit.row)) [aim, sayText, aimId] = [String(fieldCol(hit.t, "spot.id")?.[hit.row]), String(fieldCol(hit.t, "spot.say")?.[hit.row]), hit.id];
    }
    [v[V.aim], v[V.prompt]] = [aim, sayText ? fill(p.prompt, { say: sayText }) : ""];
    for (const { t, row } of ctx.rows("spot")) {
      const mix = numCol(t, "look.mix"), tint = fieldCol(t, "look.tint");
      if (!mix || !tint) continue;
      [mix[row], tint[row]] = [t.ids[row] === aimId ? p.mix : 0, p.tint];
    }
  },
);

const line = obj({ text: str(), ticks: num() });
const investigate = system(
  {
    action: ref("action"),
    items: dict(str()),
    lines: dict(line),
    pickEvent: emits(),
    openEvent: emits(),
    liftEvent: emits(),
    dropEvent: emits(),
    lockedEvent: emits(),
    lampEvent: emits(),
    lampGlow: num(),
  },
  "action 을 새로 누르면 지금 고른 물건(aim)을 조사한다: 쿠션은 들려 열쇠가 보이고 (liftEvent), 열쇠·쪽지·드라이버는 주워 인벤토리에 넣는다 (pickEvent). 서랍은 열쇠가 있으면 열리고 (openEvent), 액자는 드라이버가 있으면 떨어지고 (dropEvent, 쓴 물건은 사라진다) 없으면 lines 의 안내 (lockedEvent). " +
    "키패드는 keypad 씬을 올리고, 문은 열렸으면 나가는 길이다. 책상 스탠드는 켜고 끈다 (glow.r 0 ↔ lampGlow, lampEvent). 쿠션·물건·서랍·액자는 그 이름의 단계를 끝낸다 (done). 글은 lines[이름] (주우면 got 의 {item}, items 는 물건 id → 이름)",
  (ctx, p) => {
    const v = vars(ctx.game);
    if (!ctx.pressed.has(p.action) || !v[V.aim]) return;
    const inv = invOf(ctx), aim = String(v[V.aim]);
    const tell = (name: string, vals: Record<string, string> = {}) => p.lines[name] && say(ctx, fill(p.lines[name].text, vals), p.lines[name].ticks);
    const take = (id: string) => {
      const e = spotId(ctx, id);
      if (e) ctx.destroy(e);
      setInv(ctx, [...inv, id]);
      tell("got", { item: object(p.items[id] ?? id) });
      ctx.emit(p.pickEvent);
      mark(ctx, id);
    };
    const use = (item: string, open: string, event: string, ...shows: string[]) => {
      if (!inv.includes(item)) return void (tell(`${open}Locked`), ctx.emit(p.lockedEvent));
      setInv(ctx, inv.filter((x) => x !== item));
      if (v[V.pick] === item) v[V.pick] = "";
      play(ctx, open);
      const e = spotId(ctx, open);
      ctx.setField(e, "spot.say", ""); // 연 것은 다시 열자고 하지 않는다 (조사하면 lines[`${open}Open`] 글)
      ctx.setField(e, "spot.id", `${open}Open`);
      for (const s of shows) reveal(ctx, s);
      tell(`${open}Opened`);
      ctx.emit(event);
      mark(ctx, open);
    };
    if (aim === "pillow") {
      play(ctx, "pillow");
      ctx.setField(spotId(ctx, "pillow"), "spot.say", "");
      ctx.setField(spotId(ctx, "pillow"), "spot.id", "pillowUp");
      reveal(ctx, "key");
      tell("pillow");
      ctx.emit(p.liftEvent);
      mark(ctx, "pillow");
    } else if (aim === "key" || aim === "noteA" || aim === "noteB" || aim === "driver") take(aim);
    else if (aim === "drawer") use("key", "drawer", p.openEvent, "noteA", "driver");
    else if (aim === "frame") use("driver", "frame", p.dropEvent, "noteB");
    else if (aim === "keypad") v[V.doorOpen] ? tell("keypadDone") : ctx.push("keypad");
    else if (aim === "door") v[V.doorOpen] ? tell("doorOpen") : (tell("doorLocked"), ctx.emit(p.lockedEvent));
    else if (aim === "lamp") {
      const e = spotId(ctx, "lamp"), on = Number(ctx.get(e)?.components.glow?.r ?? 0) > 0;
      ctx.setField(e, "glow.r", on ? 0 : p.lampGlow);
      ctx.emit(p.lampEvent);
    } else tell(aim);
  },
);

const pose = system(
  {},
  "hinge 엔티티(문)를 경첩(hx, hy)에서 r 떨어진 자리에 a 도 돌려 두고 (look.angle = a + face), slide 엔티티(서랍)를 (x0, y0) 에서 (dx, dy) × t 만큼 옮긴다. 각도·t 는 tween 이 바꾼다",
  (ctx) => {
    for (const t of ctx.tables("hinge")) {
      const c = core(t), hx = numCol(t, "hinge.hx"), hy = numCol(t, "hinge.hy"), r = numCol(t, "hinge.r"), a = numCol(t, "hinge.a"), face = numCol(t, "hinge.face"), angle = numCol(t, "look.angle");
      if (!hx || !hy || !r || !a || !face || !angle) continue;
      for (let i = 0; i < t.ids.length; i++) {
        const [ca, sa] = cosSin(a[i]);
        [c.x[i], c.y[i], angle[i]] = [hx[i] + ca * r[i], hy[i] + sa * r[i], a[i] + face[i]];
      }
    }
    for (const t of ctx.tables("slide")) {
      const c = core(t), x0 = numCol(t, "slide.x0"), y0 = numCol(t, "slide.y0"), dx = numCol(t, "slide.dx"), dy = numCol(t, "slide.dy"), k = numCol(t, "slide.t");
      if (!x0 || !y0 || !dx || !dy || !k) continue;
      for (let i = 0; i < t.ids.length; i++) [c.x[i], c.y[i]] = [x0[i] + dx[i] * k[i], y0[i] + dy[i] * k[i]];
    }
  },
);

const escape = system(
  { who: ref("component"), exitY: num(), scene: ref("scene"), saveSlot: num() },
  "문이 열린 뒤 who(플레이어)가 y < exitY(문 밖)로 나가면 기록(best)을 고치고 깬 판(escaped)으로 saveSlot 에 저장한 뒤 scene 으로 (타이틀은 깬 판을 이어하지 않는다)",
  (ctx, p) => {
    const v = vars(ctx.game), me = ctx.rows(p.who)[0];
    if (!v[V.doorOpen] || !me || core(me.t).y[me.row] >= p.exitY) return;
    if (!v[V.best] || v[V.seconds] < v[V.best]) v[V.best] = v[V.seconds];
    v[V.escaped] = true;
    ctx.save(p.saveSlot);
    ctx.goto(p.scene);
  },
);

const clock = system(
  { action: ref("action"), hints: arr(obj({ text: str(), until: arr(str()) })), hint: str(), saveSlot: num(), hintTicks: num(), nudgeTicks: num(), nudge: str() },
  "판 시간(seconds, timeText)과 글 시간을 센다. 퍼즐이 한 단계 나아가면(stage) saveSlot 에 저장한다. action 을 누르면 until 단계가 아직 다 끝나지 않은(done) 첫 힌트(hint 글 틀의 {text})를 hintTicks 동안 보이고, nudgeTicks 동안 진행이 없으면 nudge 를 띄운다",
  (ctx, p) => {
    const v = vars(ctx.game);
    v[V.seconds] += ctx.dt;
    v[V.timeText] = clockText(v[V.seconds]);
    if (v[V.msgTicks] > 0 && --v[V.msgTicks] === 0) v[V.msg] = "";
    if (v[V.hintTicks] > 0 && --v[V.hintTicks] === 0) v[V.hint] = "";
    if (v[V.stage] !== v[V.seenStage]) {
      [v[V.seenStage], v[V.idle]] = [v[V.stage], 0];
      ctx.save(p.saveSlot);
    }
    v[V.idle] += 1;
    if (v[V.idle] === p.nudgeTicks && !v[V.hint]) [v[V.hint], v[V.hintTicks]] = [p.nudge, p.hintTicks];
    const done = doneOf(ctx), next = p.hints.find((h) => !h.until.every((x) => done.includes(x))) ?? p.hints[p.hints.length - 1];
    if (ctx.pressed.has(p.action) && next) [v[V.hint], v[V.hintTicks]] = [fill(p.hint, { text: next.text }), p.hintTicks];
  },
);

const inventory = system(
  { items: dict(str()), slots: arr(ref("var")), slot: str(), empty: str(), mark: str(), pickEvent: ref("event"), lookEvent: ref("event"), joins: arr(obj({ a: str(), b: str(), to: str() })), joinEvent: emits(), inspect: ref("scene"), joined: obj({ text: str(), ticks: num() }), picked: str(), none: str() },
  "인벤토리 화면: 가진 물건을 차례로 slots 변수(버튼 글 \"{slot1}\" 등)에 쓴다 (slot 글 틀의 {n}·{item}·{mark}, 고른 물건이면 {mark} = mark, 빈 칸은 empty). pickEvent(a=버튼)로 고른 칸(버튼 글이 그 변수)의 물건을 pick 에 두고, 이미 고른 물건과 joins 의 짝이면 둘을 합쳐 to 로 바꾼다 (joinEvent, joined 글 틀의 {a}·{b}·{to}, to 단계를 끝낸다). 고른 물건은 pickName 에 (picked 의 {item}, 없으면 none). lookEvent 면 고른 물건을 inspect 씬에서 살펴본다",
  (ctx, p) => {
    const v = vars(ctx.game), inv = invOf(ctx);
    for (const e of ctx.events(p.pickEvent)) {
      const text = String(ctx.get(e.a)?.components.label?.text ?? "");
      const item = inv[p.slots.findIndex((name) => text === `{${name}}`)];
      if (!item) continue;
      const pick = String(v[V.pick]), join = p.joins.find((j) => (j.a === pick && j.b === item) || (j.b === pick && j.a === item));
      if (join) {
        setInv(ctx, [...inv.filter((x) => x !== join.a && x !== join.b), join.to]);
        v[V.pick] = join.to;
        say(ctx, fill(p.joined.text, { a: p.items[join.a], b: p.items[join.b], to: p.items[join.to] }), p.joined.ticks);
        mark(ctx, join.to);
        ctx.emit(p.joinEvent);
      } else v[V.pick] = item;
    }
    if (ctx.events(p.lookEvent).length && v[V.pick]) ctx.push(p.inspect);
    const now = invOf(ctx);
    const all = ctx.game.vars as Record<string, unknown>;
    p.slots.forEach((name, i) => {
      const n = String(i + 1), item = now[i];
      all[name] = item ? fill(p.slot, { n, item: p.items[item] ?? item, mark: item === v[V.pick] ? p.mark : "" }) : fill(p.empty, { n });
    });
    v[V.pickName] = v[V.pick] ? fill(p.picked, { item: p.items[String(v[V.pick])] ?? String(v[V.pick]) }) : p.none;
  },
);

const inspect = system(
  { tag: tags(), pictures: dict(ref("picture")), digits: tags(), numerals: arr(ref("picture")), tiltMax: num(), seenEvent: emits(), drag: ref("action"), sens: num(), turn: num(), faces: dict(obj({ front: str(), back: str() })), backFrom: num(), backTo: num() },
  "살펴보기 화면: tag 엔티티(받침)의 그림을 고른 물건(pick)의 pictures 로 바꾸고, drag 를 누른 채 포인터를 끌거나 방향 키로 돌린다 (spin·tilt 변수, px 당 sens 도, 키는 초당 turn 도, tilt 는 ±tiltMax). 맞춘 쪽지(code 를 아는 물건 note)면 digits 엔티티(y 가 큰 것부터 암호의 앞자리)를 numerals[숫자] 그림으로 보이고, 아니면 숨긴다. spin 이 backFrom~backTo 면 faces 의 back 글, 아니면 front 글을 faceText 에. 맞춘 쪽지의 뒷면을 처음 보면 seen 단계를 끝낸다 (seenEvent)",
  (ctx, p) => {
    const v = vars(ctx.game), pick = String(v[V.pick]);
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let i = 0; i < t.ids.length; i++) if (p.pictures[pick] && c.sprite[i] !== p.pictures[pick]) c.sprite[i] = p.pictures[pick];
    }
    const code = String(v[V.code]), shown = pick === "note";
    const marks = ctx.rows(p.digits).sort((a, b) => core(b.t).y[b.row] - core(a.t).y[a.row]);
    marks.forEach(({ t, row }, i) => {
      core(t).sprite[row] = p.numerals[Number(code[i] ?? 0)] ?? core(t).sprite[row];
      ctx.setField(t.ids[row], "look.alpha", shown ? 1 : 0);
    });
    const at = ctx.pointer, last = v[V.dragX] !== -1 && ctx.input.has(p.drag) ? { x: v[V.dragX], y: v[V.dragY] } : undefined;
    if (at && last) [v[V.spin], v[V.tilt]] = [v[V.spin] + (at.x - last.x) * p.sens, Math.max(-p.tiltMax, Math.min(p.tiltMax, v[V.tilt] + (at.y - last.y) * p.sens))];
    [v[V.dragX], v[V.dragY]] = at && ctx.input.has(p.drag) ? [at.x, at.y] : [-1, -1];
    const k = p.turn * ctx.dt;
    v[V.spin] += (ctx.input.has("right") ? k : 0) - (ctx.input.has("left") ? k : 0);
    v[V.tilt] = Math.max(-p.tiltMax, Math.min(p.tiltMax, v[V.tilt] + (ctx.input.has("down") ? k : 0) - (ctx.input.has("up") ? k : 0)));
    v[V.spin] = ((v[V.spin] % 360) + 360) % 360;
    const face = p.faces[pick], back = v[V.spin] >= p.backFrom && v[V.spin] <= p.backTo;
    v[V.faceText] = face ? (back ? face.back : face.front) : "";
    if (shown && back && !doneOf(ctx).includes("seen")) {
      mark(ctx, "seen");
      ctx.emit(p.seenEvent);
    }
  },
);

const keypad = system(
  { event: ref("event"), length: num(), clear: str(), enter: str(), ok: obj({ text: str(), ticks: num() }), okEvent: emits(), wrongEvent: emits(), beepEvent: emits() },
  "키패드 화면: event(a=버튼)의 글이 숫자면 typed 뒤에 붙이고 (length 자까지, beepEvent), clear 글이면 비우고, enter 글이면 code 와 같은지 본다: 같으면 doorOpen 하고 ok 글을 띄운 뒤 내린다 (okEvent, keypad 단계를 끝낸다, 문은 doorSwing 이 연다), 다르면 비운다 (wrongEvent)",
  (ctx, p) => {
    const v = vars(ctx.game);
    if (ctx.game.sceneTick === 0) v[V.typed] = "";
    for (const e of ctx.events(p.event)) {
      const text = String(ctx.get(e.a)?.components.label?.text ?? "");
      if (/^\d$/.test(text)) {
        if (String(v[V.typed]).length < p.length) v[V.typed] = `${v[V.typed]}${text}`;
        ctx.emit(p.beepEvent);
      } else if (text === p.clear) v[V.typed] = "";
      else if (text !== p.enter) continue;
      else if (String(v[V.typed]) === String(v[V.code])) {
        v[V.doorOpen] = true;
        mark(ctx, "keypad");
        ctx.emit(p.okEvent);
        say(ctx, p.ok.text, p.ok.ticks);
        ctx.pop();
      } else {
        v[V.typed] = "";
        ctx.emit(p.wrongEvent);
      }
    }
    v[V.typedText] = Array.from({ length: p.length }, (_, i) => String(v[V.typed])[i] ?? "_").join(" ");
  },
);

const doorSwing = system(
  { door: str(), blocker: tags(), swingEvent: emits() },
  "문이 열렸는데(doorOpen) 문(spot.id 가 door)의 트윈이 아직 멈춰 있으면 연다 (키패드 화면에서 돌아온 뒤, 저장을 불러온 뒤에도). 문틀을 막던 blocker 는 지운다 (swingEvent)",
  (ctx, p) => {
    if (!vars(ctx.game)[V.doorOpen]) return;
    for (const { t, row } of ctx.rows(p.blocker)) ctx.destroy(t.ids[row]);
    const e = spotId(ctx, p.door);
    if (e && Number(ctx.get(e)?.components.tween?.ticks ?? 0) < 0) {
      play(ctx, p.door);
      ctx.setField(e, "spot.say", "");
      ctx.setField(e, "spot.id", `${p.door}Open`);
      ctx.emit(p.swingEvent);
    }
  },
);

const newCode = system(
  { length: num() },
  "판을 새로 시작한 첫 틱에 code 가 비었으면 length 자리 숫자 암호를 정한다 (첫 자리는 0 이 아님)",
  (ctx, p) => {
    const v = vars(ctx.game);
    if (v[V.code]) return;
    v[V.code] = Array.from({ length: p.length }, (_, i) => String(ctx.rng.int(i === 0 ? 1 : 0, 9))).join("");
  },
);

const titleMenu = system(
  { slot: num(), continueEvent: ref("event"), newEvent: ref("event"), scene: ref("scene"), spin: num(), savedText: str(), bestText: str() },
  "타이틀: 카메라(titleYaw)를 초당 spin 도 돌린다. 깨지 않은 저장 판이 있으면 saveInfo 에 savedText, 최고 기록은 bestText({time}) 로 적고, continueEvent 면 불러온다 (없으면 newEvent 처럼). newEvent 면 판 변수를 비우고 scene 으로",
  (ctx, p) => {
    const v = vars(ctx.game), slot = ctx.game.saves[p.slot - 1], saved = slot && !slot[V.escaped];
    v[V.titleYaw] = (v[V.titleYaw] + p.spin * ctx.dt) % 360;
    v[V.saveInfo] = saved ? p.savedText : "";
    v[V.bestText] = v[V.best] ? fill(p.bestText, { time: clockText(v[V.best]) }) : "";
    const fresh = () => ([v[V.code], v[V.inv], v[V.pick], v[V.done], v[V.stage], v[V.seenStage], v[V.idle], v[V.seconds], v[V.doorOpen], v[V.escaped]] = ["", "", "", "", 0, 0, 0, 0, false, false], ctx.goto(p.scene));
    if (ctx.events(p.continueEvent).length) saved ? ctx.load(p.slot) : fresh();
    else if (ctx.events(p.newEvent).length) fresh();
  },
);

export const systems: SystemRegistry = { clock, doorSwing, escape, gaze, inspect, inventory, investigate, keypad, newCode, pose, titleMenu, viewWalk };
