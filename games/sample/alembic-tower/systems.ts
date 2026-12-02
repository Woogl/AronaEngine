// Alembic Tower 전용 시스템 (게임 규칙): 보는 쪽으로 걷기, 바라보는 물건 고르기·강조, 조사하기(퍼즐 진행: 쇠창살·궤짝·솥·봉인의 초), 손에 든 횃불·병, 불 일렁임, 차가운 불에만 보이는 점, 문·뚜껑 자세, 가방·읽기 화면, 힌트·시계, 탈출.
import { core, fieldCol, numCol } from "../../../engine/sim/ecs.ts";
import { clamp, cosSin, len } from "../../../engine/sim/math.ts";
import { arr, dict, emits, num, obj, ref, stageOf, str, system, tags } from "../../../engine/sim/params.ts";
import { rayHit } from "../../../engine/sim/spatial.ts";
import type { Ctx, SystemRegistry } from "../../../engine/sim/types.ts";
import { V, vars } from "./components.gen.ts";

/** 쉼표로 이은 글 → 목록 */
const list = (x: unknown) => String(x).split(",").filter(Boolean);
/** 가진 물건 (vars.inv 는 쉼표로 이은 물건 id) */
const invOf = (ctx: Ctx) => list(vars(ctx.game)[V.inv]);
const setInv = (ctx: Ctx, items: string[]) => void (vars(ctx.game)[V.inv] = items.join(","));
/** spot.id 가 id 인 엔티티 번호 (없으면 0) */
function spotId(ctx: Ctx, id: string): number {
  for (const { t, row } of ctx.rows("spot")) if (fieldCol(t, "spot.id")?.[row] === id && ctx.alive(t.ids[row])) return t.ids[row];
  return 0;
}
/** 끝낸 퍼즐 단계 (vars.done 은 쉼표로 이은 단계 이름, stage 는 그 수) */
const doneOf = (ctx: Ctx) => list(vars(ctx.game)[V.done]);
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
/** flame.of 가 of 인 불을 켜거나 끈다 (보이기는 look.alpha, 빛 glow.r 은 flames 가 맞춘다) */
const light = (ctx: Ctx, of: string, on: boolean) => {
  for (const { t, row } of ctx.rows("flame")) {
    if (fieldCol(t, "flame.of")?.[row] !== of) continue;
    ctx.setField(t.ids[row], "flame.on", on);
    ctx.setField(t.ids[row], "look.alpha", on ? 1 : 0);
  }
};
/** -1 ~ 1 세모 물결 (x 가 1 늘면 한 바퀴) */
const wave = (x: number) => Math.abs((x - Math.floor(x)) * 2 - 1) * 2 - 1;
/** 판 변수 표 (이름으로 받은 변수에 쓴다) */
const table = (ctx: Ctx) => ctx.game.vars as Record<string, unknown>;

const line = obj({ text: str(), ticks: num() });

const newRound = system(
  { bottles: arr(str()), pour: num(), seals: arr(str()), intro: line },
  "판을 새로 시작한 첫 틱(recipe 가 비었을 때)에 조리법(bottles 중 pour 개를 차례로)과 봉인의 초를 붙일 순서(seals 를 섞은 것)를 정하고 intro 글을 띄운다",
  (ctx, p) => {
    const v = vars(ctx.game);
    if (v[V.recipe]) return;
    const shuffle = (items: string[]) => {
      const out = [...items];
      for (let i = out.length - 1; i > 0; i--) {
        const j = ctx.rng.int(0, i);
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    };
    v[V.recipe] = shuffle(p.bottles).slice(0, p.pour).join(",");
    v[V.sealOrder] = shuffle(p.seals).join(",");
    say(ctx, p.intro.text, p.intro.ticks);
  },
);

const viewWalk = system(
  { tag: tags(), speed: num(), accel: num() },
  "tag 엔티티(플레이어)를 보는 쪽(yaw) 기준으로 걷게 한다: up 앞·down 뒤·left·right 옆걸음 (스틱이면 그 세기로, 대각선도 speed 를 넘지 않는다). 속도는 초당 accel 배로 목표에 다가가고, 손을 떼면 1px/초 아래에서 멈춘다. 벽은 move3d 가 맡는다",
  (ctx, p) => {
    const [cy, sy] = cosSin(vars(ctx.game)[V.yaw]);
    let fwd = (ctx.input.has("up") ? 1 : 0) - (ctx.input.has("down") ? 1 : 0);
    let side = (ctx.input.has("right") ? 1 : 0) - (ctx.input.has("left") ? 1 : 0);
    if (ctx.stick) [fwd, side] = [-ctx.stick.y, ctx.stick.x];
    const mag = len(fwd, side);
    if (mag > 1) [fwd, side] = [fwd / mag, side / mag];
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

const offset = obj({ ahead: num(), side: num(), down: num() });
const fire = obj({ sprite: ref("picture"), color: str(), r: num() });
const hands = system(
  { who: ref("component"), eye: num(), torch: offset, flameUp: num(), sway: obj({ amount: num(), ticks: num() }), bottle: offset, warm: fire, cold: fire, models: dict(ref("picture")), carry: str(), items: dict(str()) },
  "손에 든 것을 눈앞에 둔다: held 엔티티를 who(플레이어) 눈(발 + eye)에서 보는 쪽으로 ahead, 오른쪽으로 side, 아래로 down 만큼 옮긴다. 횃불(what torch)은 횃불이 있을 때, 불꽃(flame)은 불이 붙었을 때 횃불 끝(flameUp 위)에 warm·cold 의 그림·빛으로, 병(bottle)은 든 병(hand)의 models 그림으로 보인다. 든 병 이름은 handText 에 (carry 글 틀의 {item})",
  (ctx, p) => {
    const v = vars(ctx.game), me = ctx.rows(p.who)[0];
    if (!me) return;
    const c0 = core(me.t), ez = (numCol(me.t, "height.z")?.[me.row] ?? 0) + p.eye;
    const [cy, sy] = cosSin(v[V.yaw]), [cp, sp] = cosSin(v[V.pitch]);
    const at = (o: { ahead: number; side: number; down: number }) => ({
      x: c0.x[me.row] + cp * cy * o.ahead - sy * o.side - sp * cy * o.down,
      y: c0.y[me.row] + cp * sy * o.ahead + cy * o.side - sp * sy * o.down,
      z: ez - sp * o.ahead - cp * o.down,
    });
    const torch = String(v[V.torch]), hand = String(v[V.hand]), burn = torch === "cold" ? p.cold : p.warm;
    for (const t of ctx.tables("held")) {
      const c = core(t), what = fieldCol(t, "held.what"), z = numCol(t, "height.z"), alpha = numCol(t, "look.alpha"), angle = numCol(t, "look.angle"), r = numCol(t, "glow.r"), color = fieldCol(t, "glow.color");
      if (!z || !alpha || !angle) continue;
      for (let i = 0; i < t.ids.length; i++) {
        const kind = String(what?.[i]), to = at(kind === "bottle" ? p.bottle : p.torch);
        [c.x[i], c.y[i], z[i], angle[i]] = [to.x, to.y, kind === "flame" ? to.z + p.flameUp : to.z, v[V.yaw]];
        alpha[i] = kind === "torch" ? (torch ? 1 : 0) : kind === "flame" ? (torch === "warm" || torch === "cold" ? 1 : 0) : hand ? 1 : 0;
        if (kind === "flame") {
          c.sprite[i] = burn.sprite;
          if (r && color) [r[i], color[i]] = [burn.r * (1 + p.sway.amount * wave(ctx.game.sceneTick / p.sway.ticks)), burn.color];
        }
        if (kind === "bottle" && p.models[hand]) c.sprite[i] = p.models[hand];
      }
    }
    v[V.handText] = hand ? fill(p.carry, { item: p.items[hand] ?? hand }) : "";
  },
);

/** 지금 상태에서 그 물건에 할 수 있는 일의 이름 (없으면 "": spot.say 를 그대로 쓴다) */
function sayKey(ctx: Ctx, aim: string): string {
  const v = vars(ctx.game), torch = String(v[V.torch]);
  if (aim === "cauldron") {
    if (v[V.brewed]) return torch && torch !== "cold" ? "cauldronDip" : "";
    if (!v[V.fire]) return torch === "warm" ? "cauldronLight" : "";
    return v[V.hand] ? "cauldronPour" : "";
  }
  if (aim === "candle") return torch === "unlit" ? "candleLight" : "";
  if (aim.startsWith("sconce") && !aim.endsWith("On")) return torch === "warm" ? "sconceLight" : "";
  if (aim === "grate") return invOf(ctx).includes("blade") ? "gratePry" : "";
  if (aim === "chestOpen") return doneOf(ctx).includes("recipe") ? "chestLook" : "chestTake";
  return "";
}

const gaze = system(
  { who: ref("component"), eye: num(), reach: num(), blocks: tags(), tint: str(), mix: num(), prompt: str(), says: dict(str()) },
  "who(플레이어) 눈(발 + eye)에서 보는 방향(yaw·pitch)으로 광선을 쏴 reach 안에서 처음 닿은 것이 보이는 spot 이면 aim(spot.id)·prompt(prompt 글 틀의 {say} = spot.say, 지금 할 수 있는 일이 따로 있으면 says 의 글)에 적고 그 물건(과 part.of 가 그 spot 인 것)만 tint 색으로 mix 만큼 강조한다. blocks(가구·벽)가 먼저 닿으면 아무것도 고르지 않는다",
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
    const key = aim ? sayKey(ctx, aim) : "";
    if (key && p.says[key]) sayText = p.says[key];
    [v[V.aim], v[V.prompt]] = [aim, sayText ? fill(p.prompt, { say: sayText }) : ""];
    for (const { t, row } of ctx.rows("spot")) {
      const mix = numCol(t, "look.mix"), tint = fieldCol(t, "look.tint");
      if (!mix || !tint) continue;
      [mix[row], tint[row]] = [t.ids[row] === aimId ? p.mix : 0, p.tint];
    }
    for (const { t, row } of ctx.rows("part")) {
      const mix = numCol(t, "look.mix"), tint = fieldCol(t, "look.tint");
      if (mix && tint) [mix[row], tint[row]] = [aim && fieldCol(t, "part.of")?.[row] === aim ? p.mix : 0, p.tint];
    }
  },
);

const interact = system(
  {
    action: ref("action"),
    items: dict(str()),
    lines: dict(line),
    colors: dict(str()),
    liquids: dict(str()),
    water: str(),
    pour: num(),
    openGrate: ref("picture"),
    read: ref("scene"),
    pickEvent: emits(),
    holdEvent: emits(),
    igniteEvent: emits(),
    pryEvent: emits(),
    lockedEvent: emits(),
    openEvent: emits(),
    pourEvent: emits(),
    fizzleEvent: emits(),
    brewEvent: emits(),
    dipEvent: emits(),
    sealEvent: emits(),
    sealFailEvent: emits(),
    unsealEvent: emits(),
  },
  "action 을 새로 누르면 지금 고른 물건(aim)을 조사한다. 쪽지·횃불·부러진 검·열쇠는 줍는다 (pickEvent, 쪽지는 read 씬으로 읽는다). 횃불은 촛불에 대면 붙고, 붙은 횃불로 벽 횃불과 솥 아래 장작에 불을 옮긴다 (igniteEvent). " +
    "쇠창살은 부러진 검이 있으면 열려 (pryEvent, 그림이 openGrate 로) 열쇠를 주울 수 있고, 궤짝은 열쇠가 있으면 열려 (openEvent) 조리법 양피지를 꺼낸다 (없으면 lockedEvent). " +
    "병(liquids 의 이름)은 한 번에 하나만 든다 (holdEvent, 들고 있던 병은 제자리로). 불을 지핀 솥에 든 병을 부으면 (pourEvent) 물이 liquids 색이 되고, pour 개째에 조리법(recipe)과 같으면 차가운 불이 된다 (brewEvent), 다르면 물이 water 색으로 돌아가고 병들이 제자리로 간다 (fizzleEvent). " +
    "다 된 솥에 횃불을 담그면 차가운 불이 붙는다 (dipEvent). 봉인의 초는 차가운 불로만 붙고 (sealEvent), 넷을 다 붙였을 때 순서(sealOrder)가 맞으면 문이 열린다 (unsealEvent), 틀리면 모두 꺼진다 (sealFailEvent). 깃발은 차가운 불을 들면 점의 수를 알려 준다 (colors = 색 이름). " +
    "끝낸 일은 그 이름의 단계를 끝낸다 (done). 글은 lines[이름] (items 는 물건 id → 이름)",
  (ctx, p) => {
    const v = vars(ctx.game);
    if (!ctx.pressed.has(p.action) || !v[V.aim]) return;
    const aim = String(v[V.aim]), inv = invOf(ctx), torch = String(v[V.torch]), hand = String(v[V.hand]);
    const tell = (name: string, vals: Record<string, string> = {}) => p.lines[name] && say(ctx, fill(p.lines[name].text, vals), p.lines[name].ticks);
    const rename = (id: string, to: string) => {
      const e = spotId(ctx, id);
      if (e) ctx.setField(e, "spot.id", to);
    };
    const take = (id: string) => {
      const e = spotId(ctx, id);
      if (e) ctx.destroy(e);
      setInv(ctx, [...inv, id]);
      tell("got", { item: object(p.items[id] ?? id) });
      ctx.emit(p.pickEvent);
      mark(ctx, id);
    };
    const open = (page: string) => {
      v[V.reading] = page;
      ctx.push(p.read);
    };
    const tintLiquid = (color: string) => {
      for (const { t, row } of ctx.rows("liquid")) ctx.setField(t.ids[row], "look.tint", color);
    };
    if (aim === "note") (take(aim), open(aim));
    else if (aim === "torch") (take(aim), (v[V.torch] = "unlit"));
    else if (aim === "blade" || aim === "key") take(aim);
    else if (aim === "candle") {
      if (torch !== "unlit") return void tell(torch ? "candleDone" : "candle");
      v[V.torch] = "warm";
      mark(ctx, "lit");
      tell("torchLit");
      ctx.emit(p.igniteEvent);
    } else if (aim.startsWith("sconce")) {
      if (aim.endsWith("On")) return void tell("sconceOn");
      if (torch !== "warm") return void tell(torch === "cold" ? "coldNoSpread" : "sconce");
      light(ctx, aim, true);
      rename(aim, `${aim}On`);
      tell("sconceLit");
      ctx.emit(p.igniteEvent);
    } else if (aim === "grate") {
      if (!inv.includes("blade")) return void (tell("grateLocked"), ctx.emit(p.lockedEvent));
      setInv(ctx, inv.filter((x) => x !== "blade"));
      for (const { t, row } of ctx.rows("grating")) core(t).sprite[row] = p.openGrate;
      ctx.destroy(spotId(ctx, aim));
      tell("grateOpened");
      ctx.emit(p.pryEvent);
      mark(ctx, aim);
    } else if (aim === "chest") {
      if (!inv.includes("key")) return void (tell("chestLocked"), ctx.emit(p.lockedEvent));
      setInv(ctx, inv.filter((x) => x !== "key"));
      for (const { t, row } of ctx.rows("lid")) ctx.setField(t.ids[row], "tween.ticks", 0);
      for (const { t, row } of ctx.rows("scroll")) ctx.setField(t.ids[row], "look.alpha", 1);
      rename(aim, "chestOpen");
      tell("chestOpened");
      ctx.emit(p.openEvent);
      mark(ctx, aim);
    } else if (aim === "chestOpen") {
      if (doneOf(ctx).includes("recipe")) return void tell("chestEmpty");
      for (const { t, row } of ctx.rows("scroll")) ctx.destroy(t.ids[row]);
      setInv(ctx, [...inv, "recipe"]);
      ctx.emit(p.pickEvent);
      mark(ctx, "recipe");
      open("recipe");
    } else if (aim === "cauldron") {
      if (v[V.brewed]) {
        if (!torch || torch === "cold") return void tell(torch ? "dipDone" : "needTorch");
        v[V.torch] = "cold";
        mark(ctx, "cold");
        tell("dipped");
        ctx.emit(p.dipEvent);
      } else if (!v[V.fire]) {
        if (torch !== "warm") return void tell("cauldronCold");
        v[V.fire] = true;
        light(ctx, "hearth", true);
        mark(ctx, "fire");
        tell("fireLit");
        ctx.emit(p.igniteEvent);
      } else if (!hand) tell("cauldronIdle");
      else {
        const brew = [...list(v[V.brew]), hand];
        [v[V.brew], v[V.hand]] = [brew.join(","), ""];
        tintLiquid(p.liquids[hand] ?? p.water);
        ctx.emit(p.pourEvent);
        if (brew.length < p.pour) tell("poured", { item: object(p.items[hand] ?? hand), n: String(brew.length) });
        else if (brew.join(",") === String(v[V.recipe])) {
          v[V.brewed] = true;
          for (const { t, row } of ctx.rows("liquid")) ctx.setField(t.ids[row], "look.alpha", 0);
          light(ctx, "brew", true);
          mark(ctx, "brew");
          tell("brewed");
          ctx.emit(p.brewEvent);
        } else {
          v[V.brew] = "";
          tintLiquid(p.water);
          for (const { t, row } of ctx.rows("bottle")) ctx.setField(t.ids[row], "look.alpha", 1);
          tell("fizzle");
          ctx.emit(p.fizzleEvent);
        }
      }
    } else if (p.liquids[aim]) {
      if (hand) ctx.setField(spotId(ctx, hand), "look.alpha", 1);
      ctx.setField(spotId(ctx, aim), "look.alpha", 0);
      v[V.hand] = aim;
      tell(hand ? "swap" : "hold", { item: object(p.items[aim] ?? aim), old: object(p.items[hand] ?? hand) });
      ctx.emit(p.holdEvent);
    } else if (aim.startsWith("seal")) {
      const color = aim.slice(4).toLowerCase(), lit = list(v[V.sealLit]), order = list(v[V.sealOrder]);
      if (lit.includes(color)) return void tell("sealAlready");
      if (torch !== "cold") return void (tell(torch === "warm" ? "sealWarm" : "seal"), ctx.emit(p.lockedEvent));
      light(ctx, aim, true);
      lit.push(color);
      v[V.sealLit] = lit.join(",");
      if (lit.length < order.length) (tell("sealOn", { n: String(lit.length) }), ctx.emit(p.sealEvent));
      else if (lit.join(",") === order.join(",")) {
        v[V.doorOpen] = true;
        mark(ctx, "seal");
        tell("sealOpen");
        ctx.emit(p.unsealEvent);
      } else {
        for (const c of lit) light(ctx, `seal${c[0].toUpperCase()}${c.slice(1)}`, false);
        v[V.sealLit] = "";
        tell("sealWrong");
        ctx.emit(p.sealFailEvent);
      }
    } else if (aim.startsWith("banner")) {
      const color = aim.slice(6).toLowerCase(), n = list(v[V.sealOrder]).indexOf(color) + 1;
      tell(torch === "cold" ? "bannerDots" : "banner", { color: p.colors[color] ?? color, n: String(n) });
    } else if (aim === "door") (tell("doorSealed"), ctx.emit(p.lockedEvent));
    else tell(aim);
  },
);

const flames = system(
  { flicker: num(), slow: num(), fast: num(), blend: num(), spread: num() },
  "불(flame)의 빛 glow.r 을 flame.r 둘레에서 flicker 비율만큼 일렁이게 한다: slow 틱·fast 틱 두 박자를 blend 대 나머지로 섞고, 불마다 spread 틱씩 어긋나게 한다 (꺼진 불은 look.alpha 0 이라 빛나지 않는다)",
  (ctx, p) => {
    for (const t of ctx.tables("flame")) {
      const r = numCol(t, "flame.r"), glow = numCol(t, "glow.r");
      if (!r || !glow) continue;
      for (let i = 0; i < t.ids.length; i++) {
        const k = ctx.game.sceneTick + t.ids[i] * p.spread;
        glow[i] = r[i] * (1 + p.flicker * (p.blend * wave(k / p.slow) + (1 - p.blend) * wave(k / p.fast)));
      }
    }
  },
);

const coldSight = system(
  { who: ref("component"), near: num(), far: num() },
  "차가운 불(torch 가 cold)을 들었을 때만 숨은 점(mark)이 보인다: 깃발 색(mark.color)이 봉인 순서(sealOrder)의 몇째인지만큼 (mark.n 이 그 수 이하인 점), who(플레이어)와 near 안이면 또렷하고 far 밖이면 안 보인다",
  (ctx, p) => {
    const v = vars(ctx.game), me = ctx.rows(p.who)[0], order = list(v[V.sealOrder]), cold = v[V.torch] === "cold";
    for (const t of ctx.tables("mark")) {
      const c = core(t), color = fieldCol(t, "mark.color"), n = numCol(t, "mark.n"), alpha = numCol(t, "look.alpha");
      if (!color || !n || !alpha) continue;
      for (let i = 0; i < t.ids.length; i++) {
        const shown = cold && me && n[i] <= order.indexOf(String(color[i])) + 1;
        alpha[i] = shown ? clamp((p.far - len(c.x[i] - core(me.t).x[me.row], c.y[i] - core(me.t).y[me.row])) / (p.far - p.near), 0, 1) : 0;
      }
    }
  },
);

const doorSwing = system(
  { door: str(), blocker: tags(), light: str(), swingEvent: emits() },
  "문이 열렸는데(doorOpen) 문짝(swing)의 트윈이 아직 멈춰 있으면 연다 (저장을 불러온 뒤에도). 문틀을 막던 blocker 는 지우고, 문 밖 달빛(flame.of 가 light)을 켜고, 문(spot.id 가 door)은 열린 문이 된다 (swingEvent)",
  (ctx, p) => {
    if (!vars(ctx.game)[V.doorOpen]) return;
    for (const { t, row } of ctx.rows(p.blocker)) ctx.destroy(t.ids[row]);
    for (const { t, row } of ctx.rows("swing")) {
      if ((numCol(t, "tween.ticks")?.[row] ?? 0) >= 0) continue;
      ctx.setField(t.ids[row], "tween.ticks", 0);
      light(ctx, p.light, true);
      const e = spotId(ctx, p.door);
      if (e) (ctx.setField(e, "spot.say", ""), ctx.setField(e, "spot.id", `${p.door}Open`));
      ctx.emit(p.swingEvent);
    }
  },
);

const lids = system(
  {},
  "뚜껑(lid)을 경첩(엔티티 자리) 둘레로 lid.a 도 젖힌 자세(tilt)로 둔다 (lid.yaw = 상자가 보는 쪽). 각도는 tween 이 바꾼다",
  (ctx) => {
    for (const t of ctx.tables("lid")) {
      const a = numCol(t, "lid.a"), yaw = numCol(t, "lid.yaw"), x = numCol(t, "tilt.x"), y = numCol(t, "tilt.y"), z = numCol(t, "tilt.z"), w = numCol(t, "tilt.w");
      if (!a || !yaw || !x || !y || !z || !w) continue;
      for (let i = 0; i < t.ids.length; i++) {
        const [ca, sa] = cosSin(a[i] / 2), [cz, sz] = cosSin(yaw[i] / 2);
        [x[i], y[i], z[i], w[i]] = [-sz * sa, cz * sa, ca * sz, cz * ca];
      }
    }
  },
);

const escape = system(
  { who: ref("component"), exitY: num(), scene: ref("scene"), saveSlot: num() },
  "문이 열린 뒤 who(플레이어)가 y < exitY(문 밖 계단)로 나가면 기록(best)을 고치고 깬 판(escaped)으로 saveSlot 에 저장한 뒤 scene 으로 (타이틀은 깬 판을 이어하지 않는다)",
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
  { items: dict(str()), about: dict(str()), pages: arr(str()), slots: arr(ref("var")), slot: str(), empty: str(), pickEvent: ref("event"), read: ref("scene"), none: str() },
  "가방 화면: 가진 물건을 차례로 slots 변수(버튼 글 \"{slot1}\" 등)에 쓴다 (slot 글 틀의 {item}, 빈 칸은 empty). pickEvent(a=버튼)로 고른 칸의 물건이 pages 에 있으면(쪽지) read 씬으로 다시 읽고, 아니면 그 설명(about, 횃불은 불에 따라 torchWarm·torchCold)을 pickName 에 쓴다 (처음에는 none)",
  (ctx, p) => {
    const v = vars(ctx.game), inv = invOf(ctx), all = table(ctx);
    if (ctx.game.sceneTick === 0) v[V.pickName] = p.none;
    for (const e of ctx.events(p.pickEvent)) {
      const text = String(ctx.get(e.a)?.components.label?.text ?? "");
      const item = inv[p.slots.findIndex((name) => text === `{${name}}`)];
      if (!item) continue;
      if (p.pages.includes(item)) {
        v[V.reading] = item;
        ctx.push(p.read);
        continue;
      }
      const key = item === "torch" && v[V.torch] === "warm" ? "torchWarm" : item === "torch" && v[V.torch] === "cold" ? "torchCold" : item;
      v[V.pickName] = `${p.items[item] ?? item}: ${p.about[key] ?? ""}`;
    }
    p.slots.forEach((name, i) => (all[name] = inv[i] ? fill(p.slot, { item: p.items[inv[i]] ?? inv[i] }) : p.empty));
  },
);

const reader = system(
  { pages: dict(obj({ title: str(), lines: arr(str()) })), riddles: dict(str()), title: ref("var"), lines: arr(ref("var")) },
  "읽기 화면: 읽는 쪽지(reading)의 pages 글을 title·lines 변수에 쓴다. 글 틀의 {r1}·{r2}… 는 이번 판 조리법(recipe)의 차례대로 그 병의 riddles 글",
  (ctx, p) => {
    const v = vars(ctx.game), page = p.pages[String(v[V.reading])], all = table(ctx);
    if (!page) return;
    const vals = Object.fromEntries(list(v[V.recipe]).map((id, i) => [`r${i + 1}`, p.riddles[id] ?? id]));
    all[p.title] = page.title;
    p.lines.forEach((name, i) => (all[name] = fill(page.lines[i] ?? "", vals)));
  },
);

const titleMenu = system(
  { slot: num(), continueEvent: ref("event"), newEvent: ref("event"), scene: ref("scene"), spin: num(), savedText: str(), bestText: str(), keep: arr(ref("var")) },
  "타이틀: 카메라(titleYaw)를 초당 spin 도 돌린다. 깨지 않은 저장 판이 있으면 saveInfo 에 savedText, 최고 기록은 bestText({time}) 로 적고, continueEvent 면 불러온다 (없으면 newEvent 처럼). newEvent 면 keep 을 뺀 판 변수를 처음 값으로 돌리고 scene 으로",
  (ctx, p) => {
    const v = vars(ctx.game), slot = ctx.game.saves[p.slot - 1], saved = slot && !slot[V.escaped];
    v[V.titleYaw] = (v[V.titleYaw] + p.spin * ctx.dt) % 360;
    v[V.saveInfo] = saved ? p.savedText : "";
    v[V.bestText] = v[V.best] ? fill(p.bestText, { time: clockText(v[V.best]) }) : "";
    const fresh = () => {
      const all = table(ctx);
      for (const [name, value] of Object.entries(ctx.def.vars ?? {})) if (!p.keep.includes(name)) all[name] = value;
      ctx.goto(p.scene);
    };
    if (ctx.events(p.continueEvent).length) saved ? ctx.load(p.slot) : fresh();
    else if (ctx.events(p.newEvent).length) fresh();
  },
);

export const systems: SystemRegistry = { clock, coldSight, doorSwing, escape, flames, gaze, hands, interact, inventory, lids, newRound, reader, titleMenu, viewWalk };
