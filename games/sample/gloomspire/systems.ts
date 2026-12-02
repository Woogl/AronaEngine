// Gloomspire 전용 시스템 (게임 규칙): 구역 도착·칼 공격·적 행동·보스·피해·유물·문. 빌트인·기능 모듈은 game.json systems 의 use 로만 켠다.
import { core, fieldCol, numCol } from "../../../engine/sim/ecs.ts";
import { angleOf, clamp, cosSin, len, wrapAngle } from "../../../engine/sim/math.ts";
import { arr, dict, emits, entry, num, obj, opt, ref, str, system } from "../../../engine/sim/params.ts";
import { resolvePrefab } from "../../../engine/sim/prefabs.ts";
import { groundAt, hazardAt, solidAt, tileAt } from "../../../engine/sim/tilemap.ts";
import type { Ctx, Entity, SystemRegistry } from "../../../engine/sim/types.ts";
import { C, F, V, vars } from "./components.gen.ts";

const sign = (n: number) => (n < 0 ? -1 : 1);
/** facing 열 값 (비어 있으면 오른쪽) */
const face = (f: number | null | undefined) => sign(f ?? 1);

/** 살아 있는 주인공 하나 (없으면 undefined): 번호와 위치 */
function heroAt(ctx: Ctx): { id: number; x: number; y: number } | undefined {
  for (const t of ctx.tables(C.hero)) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) if (ctx.alive(t.ids[r])) return { id: t.ids[r], x: c.x[r], y: c.y[r] };
  }
  return undefined;
}

/** 모은 유물을 HUD 한 줄로 */
function relicLine(ctx: Ctx): string {
  const v = vars(ctx.game);
  return [v[V.hasWing] ? "박쥐 날개" : "", v[V.hasDash] ? "그림자 망토" : "", v[V.hasDagger] ? "던지는 단검" : "", v[V.hasClaw] ? "갈고리 장갑" : ""].filter(Boolean).join(" · ");
}

/** 틱 → "분:초" */
const clock = (ticks: number) => {
  const s = Math.floor(ticks / 60);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** 금 간 벽이 선 타일 칸 "칸,줄" (벽 가운데). 무너뜨린 벽은 vars.broken 에 "|구역:칸,줄|", 숨은 방 덮개는 cover.wall 에 "칸,줄" */
const wallCell = (ctx: Ctx, x: number, y: number) => {
  const ts = ctx.def.tilemap?.tileSize ?? 32;
  return `${Math.floor(x / ts)},${Math.floor(y / ts)}`;
};

/**
 * 구역에 들어온 첫 틱: 무너뜨린 금 간 벽과 그 숨은 방 덮개를 치우고, 들어온 문(vars.entry 와 door.id 가 같은 문) 옆 spawnGap px 에 주인공을 세우고, 얻은 능력을 주인공 필드(wing·dash·knife·claw, 낀 인어 비늘은 fins)로 옮기고,
 * 이미 먹은 유물·조각·가진 영혼의 구슬, 꿰뚫은 살점 막을 지우고, 보스 체력 막대를 숨기고(bossMax 0), 구역 이름(names[area])을 띄운다. 체력이 0 이면(아직 제단에서 쉰 적 없이 쓰러진 뒤) 가득 채운다
 */
const arrive = system({ spawnGap: num(), names: dict(str()) }, "구역 첫 틱에 주인공을 들어온 문 옆에 세우고 능력·먹은 유물·쓰러진 중간 보스·열린 막·구역 이름을 정리한다", (ctx, p) => {
  const v = vars(ctx.game);
  for (const t of ctx.tables(C.hero)) {
    const c = core(t);
    const arrived = numCol(t, F.hero.arrived), wing = numCol(t, F.hero.wing), dash = numCol(t, F.hero.dash), knife = numCol(t, F.hero.knife), claw = numCol(t, F.hero.claw), fins = numCol(t, F.hero.fins);
    const safeX = numCol(t, F.hero.safeX), safeY = numCol(t, F.hero.safeY);
    if (!arrived || !wing || !dash || !knife || !claw || !fins || !safeX || !safeY) continue;
    for (let r = 0; r < t.ids.length; r++) {
      if (arrived[r]) continue;
      arrived[r] = 1;
      wing[r] = v[V.hasWing];
      dash[r] = v[V.hasDash];
      knife[r] = v[V.hasDagger];
      claw[r] = v[V.hasClaw];
      fins[r] = wears(ctx, "fins") ? 1 : 0; // 물길 문으로 들어온 첫 틱에 데지 않게 (souls 보다 먼저)
      if (v[V.hp] <= 0) v[V.hp] = v[V.maxHp];
      const ts = ctx.def.tilemap?.tileSize ?? 32;
      for (const d of ctx.tables(C.door)) {
        const dc = core(d);
        const id = numCol(d, F.door.id), side = numCol(d, F.door.side);
        if (!id || !side) continue;
        for (let k = 0; k < d.ids.length; k++) {
          if (id[k] !== v[V.entry]) continue;
          c.x[r] = dc.x[k] + side[k] * p.spawnGap;
          c.y[r] = (Math.floor(dc.y[k] / ts) + 1) * ts - c.h[r] / 2 - 0.5; // 문 칸의 바닥에 발
          c.facing[r] = side[k];
        }
      }
      safeX[r] = c.x[r];
      safeY[r] = c.y[r];
    }
  }
  if (ctx.game.sceneTick !== 0) return;
  for (const t of ctx.tables(C.item)) {
    const kind = numCol(t, F.item.kind);
    for (let r = 0; r < t.ids.length; r++) {
      const k = kind?.[r] ?? 0;
      const gone = (k === 2 && (v[V.hasWing] || !v[V.ogreDown])) || (k === 3 && (v[V.hasDash] || !v[V.wolfDown])) || (k === 4 && v[V.shardGate]) || (k === 5 && v[V.shardCrypt]) || (k === 6 && v[V.shardForest]) || (k === 7 && (v[V.hasDagger] || !v[V.dragonDown])) || (k === 8 && v[V.shardCaverns]) || (k === 10 && (v[V.hasClaw] || !v[V.lampDown])) || (k === 11 && v[V.shardHall]) || (k === 12 && v[V.edgeForest]) || (k === 13 && v[V.edgeHall]) || (k === 14 && v[V.shardDeep]) || (k === 16 && v[V.shardWreck]) || (k === 17 && v[V.hoardTaken]);
      const placedSoul = k === 9 && listHas(v[V.souls], String(ctx.get(t.ids[r])?.components.soul_orb?.soul ?? ""));
      if (gone || placedSoul) ctx.destroy(t.ids[r]);
    }
  }
  // 무너뜨린 금 간 벽 (vars.broken 에 "구역:칸,줄")
  for (const t of ctx.tables(C.crumble)) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) if (listHas(v[V.broken], `${v[V.area]}:${wallCell(ctx, c.x[r], c.y[r])}`)) ctx.destroy(t.ids[r]);
  }
  for (const t of ctx.tables(C.cover)) {
    const wall = fieldCol(t, F.cover.wall);
    if (wall) for (let r = 0; r < t.ids.length; r++) if (listHas(v[V.broken], `${v[V.area]}:${wall[r]}`)) ctx.destroy(t.ids[r]);
  }
  [v[V.bossName], v[V.bossHp], v[V.bossMax], v[V.bossRoom]] = ["", 0, 0, 0];
  if (v[V.membraneOpen]) for (const t of ctx.tables(C.membrane)) for (const id of t.ids) ctx.destroy(id);
  v[V.banner] = p.names[v[V.area]] ?? "";
  v[V.areaName] = v[V.banner];
  v[V.bannerT] = 0;
  v[V.relics] = relicLine(ctx);
});

/** owner 가 휘두른 칼날(slash)을 모두 거둔다 (아래 찍기가 끝나거나 맞았을 때 남은 칼날이 엉뚱한 자리에서 베지 않게) */
function dropSlashes(ctx: Ctx, owner: number) {
  for (const t of ctx.tables(C.slash)) {
    const o = numCol(t, F.slash.owner);
    for (let r = 0; r < t.ids.length; r++) if (o?.[r] === owner) ctx.destroy(t.ids[r]);
  }
}

/**
 * 주인공 행동 (칼과 몸놀림). attack 을 새로 누르면 attackTicks 동안 벤다 (땅에서는 멈춰 선다), 누른 지 strikeAt 틱에 칼날(slash) 판정.
 * 방향으로 갈래: up 을 누르면 위 베기(aim 1), 땅에서 down 이면 숙여 베기(aim 2), 공중에서 down 이면 아래 찍기(aim 3: 땅에 닿거나 적을 벨 때까지 plungeFall 로 내려꽂으며 칼날이 계속 나온다).
 * 땅에서 휘두르는 중(strikeAt 뒤)에 다시 누르면 끝나자마자 두 번째 타(찌르기, combo 1)가 쿨다운 없이 나간다.
 * 땅에서 down 을 누르고 있으면 숙인다 (몸 높이 crouchH, 위가 막혀 있으면 일어서지 않는다). 공중에서 벽 쪽을 누르며 턱 끝이 머리 아래 grabTop~grabBottom px 에 오면
 * 턱을 잡고 climbTicks 동안 올라선다. 맞은 뒤 경직(knock.ticks, knockback 모듈) 동안은 베기·숙이기·미끄러지기를 못 한다 (밀려나는 속도는 knocked). 땅에 서 있으면 그 자리를 용암에서 돌아올 곳(safeX·safeY)으로 적는다
 */
const heroAct = system(
  {
    attack: ref("action"), up: ref("action"), down: ref("action"), left: ref("action"), right: ref("action"), slash: ref("prefab"),
    attackTicks: num(), strikeAt: num(), cooldownTicks: num(), standH: num(), crouchH: num(), plungeFall: num(),
    grabTop: num(), grabBottom: num(), climbTicks: num(), swingEvent: emits(), climbEvent: emits(), dash: ref("action"), slideSpeed: num(), slideEnd: num(), slideTicks: num(), slideRest: num(),
    slideEvent: emits(), jump: ref("action"), wallFall: num(), wallJump: num(), wallKick: num(), kickTicks: num(), clingGrace: num(), wallEvent: emits(),
  },
  "베기(위·숙여·아래 찍기·두 번째 타 찌르기)·숙이기·미끄러지기·벽 타기와 벽 차기·턱 잡고 오르기·맞은 뒤 밀려남·돌아올 땅 기록. inputMove·jump 뒤, gravity 앞에 둔다",
  (ctx, p) => {
    const ts = ctx.def.tilemap?.tileSize ?? 1;
    const solid = (x: number, y: number) => solidAt(ctx.def, x, y);
    const held = (a: string) => ctx.input.has(a);
    for (const t of ctx.tables(C.hero)) {
      const c = core(t);
      const col = (f: string) => numCol(t, f);
      const [atk, cd, stun, safeX, safeY] = [col(F.hero.atk), col(F.hero.cd), col(F.knock.ticks), col(F.hero.safeX), col(F.hero.safeY)];
      const [aim, combo, queued, crouch, climb, toss, slide] = [col(F.hero.aim), col(F.hero.combo), col(F.hero.queued), col(F.hero.crouch), col(F.hero.climb), col(F.hero.toss), col(F.hero.slide)];
      const [fromX, fromY, toX, toY] = [col(F.hero.fromX), col(F.hero.fromY), col(F.hero.toX), col(F.hero.toY)];
      const [claw, cling, clingT, kick] = [col(F.hero.claw), col(F.hero.cling), col(F.hero.clingT), col(F.hero.kick)];
      const air = col(F.jumper.air);
      const dashing = col(F.dash.ticks);
      if (!atk || !cd || !stun || !safeX || !safeY || !aim || !combo || !queued || !crouch || !climb || !toss || !slide || !fromX || !fromY || !toX || !toY || !claw || !cling || !clingT || !kick) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const id = t.ids[r];
        const ground = !!c.onGround[r];
        if (cd[r] > 0) cd[r] -= 1;
        if (toss[r] > 0) toss[r] -= 1;
        // 턱 오르기: 잡은 자리에서 턱 위로 옮겨 가는 동안 다른 조작은 없다
        if (climb[r] > 0) {
          climb[r] -= 1;
          // 앞 절반은 몸을 끌어올리고, 뒤 절반에 턱 위로 넘어간다 (벽에 파묻히지 않게)
          const k = 1 - climb[r] / p.climbTicks, ky = Math.min(1, k * 2), kx = Math.max(0, k * 2 - 1);
          [c.x[r], c.y[r], c.vx[r], c.vy[r]] = [fromX[r] + (toX[r] - fromX[r]) * kx, fromY[r] + (toY[r] - fromY[r]) * ky, 0, 0];
          continue;
        }
        const swing = (a: number, second: boolean) => {
          aim[r] = a;
          combo[r] = second ? 1 : 0;
          atk[r] = p.attackTicks;
          cd[r] = p.cooldownTicks;
          ctx.emit(p.swingEvent, id);
        };
        const spawnSlash = () => ctx.setField(ctx.spawn(p.slash, { at: id }), F.slash.owner, id);
        if (atk[r] > 0) {
          if (aim[r] === 3) {
            // 아래 찍기: 땅에 닿으면 끝, 그동안 칼날이 끊이지 않게 다시 낸다
            // 칼날은 하나만 (겹치면 한 번에 두 번 벤다), 땅에 닿으면 남은 칼날도 거둔다
            atk[r] = ground ? 0 : atk[r] - 1;
            if (atk[r] === 0 || atk[r] % p.strikeAt === 0) dropSlashes(ctx, id);
            if (atk[r] > 0 && atk[r] % p.strikeAt === 0) spawnSlash();
            c.vy[r] = Math.max(c.vy[r], p.plungeFall);
          } else {
            atk[r] -= 1;
            if (atk[r] === p.attackTicks - p.strikeAt) spawnSlash();
          }
          if (atk[r] === 0 && queued[r]) {
            // 두 번째 타는 땅에 선 채 대시하지 않을 때만, 숙여 찌르기는 ↓ 를 아직 누르고 있을 때만
            queued[r] = 0;
            if (ground && !dashing?.[r]) swing(aim[r] === 2 && held(p.down) ? 2 : 0, true);
            else [aim[r], combo[r]] = [0, 0];
          } else if (atk[r] === 0) [aim[r], combo[r]] = [0, 0];
        }
        if (ctx.pressed.has(p.attack) && stun[r] === 0 && !dashing?.[r]) {
          const late = atk[r] > 0 && atk[r] <= p.attackTicks - p.strikeAt;
          if (late && ground && combo[r] === 0 && (aim[r] === 0 || aim[r] === 2)) queued[r] = 1;
          else if (atk[r] === 0 && cd[r] === 0) {
            if (!ground && held(p.down)) {
              swing(3, false);
              atk[r] = p.attackTicks * 30; // 땅이나 적에 닿을 때까지
              spawnSlash();
            } else swing(held(p.up) ? 1 : ground && held(p.down) ? 2 : 0, false);
          }
        }
        // 숙이기: 몸을 낮추고 (발은 그대로) 서지 않는다. 일어설 때 머리 위가 막혀 있으면 계속 숙인다
        const feet = c.y[r] + c.h[r] / 2;
        // 미끄러지기: 숙인 채(↓) dash 를 누르면 slideTicks 동안 숙인 키로 바라보는 쪽으로 slideSpeed 에서 slideEnd 배까지 느려지며 미끄러진다. 공중·맞음·베는 중이면 끊긴다
        // slide 가 음수면 다시 미끄러질 수 있을 때까지 남은 틱 (slideRest)
        if (slide[r] > 0) slide[r] = ground && stun[r] === 0 && atk[r] === 0 ? (slide[r] === 1 ? -p.slideRest : slide[r] - 1) : -p.slideRest;
        else if (slide[r] < 0) slide[r] += 1;
        if (slide[r] === 0 && (crouch[r] || held(p.down)) && ground && stun[r] === 0 && atk[r] === 0 && !dashing?.[r] && ctx.pressed.has(p.dash)) {
          slide[r] = p.slideTicks;
          ctx.emit(p.slideEvent, id);
        }
        const want = slide[r] > 0 || (ground && held(p.down) && !dashing?.[r] && stun[r] === 0 && (atk[r] === 0 || aim[r] === 2));
        if (want && !crouch[r]) {
          crouch[r] = 1;
          c.h[r] = p.crouchH;
          c.y[r] = feet - p.crouchH / 2;
        } else if (!want && crouch[r] && !solid(c.x[r] - c.w[r] / 2 + 1, feet - p.standH) && !solid(c.x[r] + c.w[r] / 2 - 1, feet - p.standH)) {
          crouch[r] = 0;
          c.h[r] = p.standH;
          c.y[r] = feet - p.standH / 2;
        }
        if (crouch[r] && slide[r] <= 0 && held(p.left) !== held(p.right)) c.facing[r] = held(p.left) ? -1 : 1; // 숙인 채 돌아선다 (좁은 틈에서 되돌아 미끄러지게)
        if (slide[r] > 0) c.vx[r] = face(c.facing[r]) * p.slideSpeed * (p.slideEnd + ((1 - p.slideEnd) * slide[r]) / p.slideTicks);
        else if (crouch[r] || (atk[r] > 0 && ground && aim[r] !== 3)) c.vx[r] = 0;
        // 벽 타기 (hero.claw): 공중에서 옆 벽 쪽을 누르면 벽에 붙어 떨어질 때는 wallFall 로 천천히 미끄러진다 (cling = 붙은 쪽).
        // 붙어 있거나 막 떨어진 지 clingGrace 틱 안에 점프를 누르면 벽 반대쪽 위로 차고 오른다 (kickTicks 동안 반대쪽으로, 공중 점프 수는 처음으로)
        const wallAt = (sd: number) => solid(c.x[r] + sd * (c.w[r] / 2 + 2), c.y[r] - c.h[r] / 4) && solid(c.x[r] + sd * (c.w[r] / 2 + 2), c.y[r] + c.h[r] / 4);
        if (kick[r] > 0) {
          kick[r] = ground || wallAt(-cling[r]) ? 0 : kick[r] - 1; // 반대쪽 벽에 닿으면 바로 다시 붙을 수 있다
          if (kick[r] > 0) c.vx[r] = -cling[r] * p.wallKick;
        }
        if (kick[r] === 0) {
          const side = held(p.right) !== held(p.left) ? (held(p.right) ? 1 : -1) : 0;
          const free = !ground && !crouch[r] && atk[r] === 0 && stun[r] === 0 && !dashing?.[r];
          if (claw[r] && free && side !== 0 && wallAt(side)) {
            [cling[r], clingT[r]] = [side, p.clingGrace];
            c.vy[r] = Math.min(c.vy[r], p.wallFall); // 오르는 중에는 그대로, 떨어지면 천천히
            c.facing[r] = side;
          } else if (clingT[r] > 0) clingT[r] = ground ? 0 : clingT[r] - 1;
          if (clingT[r] > 0 && free && ctx.pressed.has(p.jump)) {
            c.vy[r] = -p.wallJump;
            c.vx[r] = -cling[r] * p.wallKick;
            c.facing[r] = -cling[r];
            [clingT[r], kick[r]] = [0, p.kickTicks];
            if (air) air[r] = 0;
            ctx.emit(p.wallEvent, id);
          }
        }
        // 턱 잡기: 공중에서 바라보는 쪽 벽을 누르고, 그 벽 칸 위가 비어 있고, 턱 끝이 머리 아래 grabTop~grabBottom 에 있으면
        const dir = face(c.facing[r]);
        if (!ground && !crouch[r] && atk[r] === 0 && stun[r] === 0 && !dashing?.[r] && c.vy[r] > -p.plungeFall && held(dir > 0 ? p.right : p.left)) {
          const top = c.y[r] - c.h[r] / 2, fx = c.x[r] + dir * (c.w[r] / 2 + 2);
          const ledge = Math.floor((top + p.grabBottom) / ts) * ts;
          if (ledge >= top + p.grabTop && solid(fx, ledge + 1) && !solid(fx, ledge - 1) && !solid(fx, ledge - p.standH + 1) && !solid(c.x[r], ledge - p.standH + 1) && !hazardAt(ctx.def, fx, ledge + 1)) {
            const tx = Math.floor(fx / ts);
            [fromX[r], fromY[r]] = [c.x[r], c.y[r]];
            [toX[r], toY[r]] = [dir > 0 ? tx * ts + c.w[r] / 2 + 2 : (tx + 1) * ts - c.w[r] / 2 - 2, ledge - c.h[r] / 2 - 0.5];
            climb[r] = p.climbTicks;
            [c.vx[r], c.vy[r]] = [0, 0];
            ctx.emit(p.climbEvent, id);
            continue;
          }
        }
        const foot = feet + 4;
        if (ground && !crouch[r] && !hazardAt(ctx.def, c.x[r] - c.w[r], foot) && !hazardAt(ctx.def, c.x[r] + c.w[r], foot)) {
          safeX[r] = c.x[r];
          safeY[r] = c.y[r];
        }
      }
    }
  },
);

/** 칼날 판정(slash)을 주인공(slash.owner) 둘레에 붙인다: 앞 reach·위 rise, 위 베기(aim 1)는 머리 위 upRise, 숙여 베기(aim 2)는 낮게 lowRise, 아래 찍기(aim 3)는 발밑 downRise, 두 번째 타(combo)는 더 멀리 thrustReach. 이동 뒤에 둔다 */
const swordFollow = system(
  { reach: num(), rise: num(), upReach: num(), upRise: num(), lowRise: num(), downRise: num(), thrustReach: num() },
  "slash 를 주인공의 베는 방향(앞·위·낮게·발밑·멀리 찌르기)에 맞춰 옮긴다 (주인공이 없으면 지운다). 이동 뒤에 둔다",
  (ctx, p) => {
    for (const t of ctx.tables(C.slash)) {
      const c = core(t);
      const owner = numCol(t, F.slash.owner);
      for (let r = 0; r < t.ids.length; r++) {
        const o = owner ? ctx.get(owner[r]) : undefined;
        if (!o) {
          ctx.destroy(t.ids[r]);
          continue;
        }
        const h = o.components.hero ?? {};
        const aim = Number(h.aim ?? 0), dir = face(o.facing);
        const [dx, dy] = aim === 1 ? [p.upReach, -p.upRise] : aim === 3 ? [0, -p.downRise] : [Number(h.combo) ? p.thrustReach : p.reach, aim === 2 ? -p.lowRise : -p.rise];
        c.x[r] = o.pos.x + dir * dx;
        c.y[r] = o.pos.y + dy;
        c.facing[r] = dir;
      }
    }
  },
);

/**
 * 주인공 그림 상태 hero.pose: 맞음 → hurt, 턱 오르기 → climb, 대시 → dash, 미끄러지기 → slide, 벽에 붙음 → wallslide, 베기 갈래 → upslash·crouchslash·crouchthrust·plunge·thrust·slash·airslash,
 * 단검 던지기 → throw (위로 throwup, 숙여 crouchthrow: hero.tossAim 1·2), 숙임 → crouch, 아니면 motion.state
 */
const pose = system({ tag: ref("component") }, "hero.pose 를 맞음·턱 오르기·대시·미끄러지기·벽 붙기·베기 갈래·던지기·숙임·움직임(motion.state) 순으로 정한다. motionState 뒤, animate 앞에 둔다", (ctx, p) => {
  const attacks = ["slash", "upslash", "crouchslash", "plunge"];
  for (const t of ctx.tables(p.tag)) {
    const c = core(t);
    const out = fieldCol(t, F.hero.pose), motion = fieldCol(t, F.motion.state);
    const [atk, stun, dashing, aim, combo, crouch, climb, toss, slide, tossAim, clingT, kick] = [F.hero.atk, F.knock.ticks, F.dash.ticks, F.hero.aim, F.hero.combo, F.hero.crouch, F.hero.climb, F.hero.toss, F.hero.slide, F.hero.tossAim, F.hero.clingT, F.hero.kick].map((f) => numCol(t, f));
    const clinging = (r: number) => !c.onGround[r] && !kick?.[r] && (clingT?.[r] ?? 0) > 0;
    if (!out) continue;
    for (let r = 0; r < t.ids.length; r++) {
      const a = aim?.[r] ?? 0, second = !!combo?.[r];
      const attack = a === 2 && second ? "crouchthrust" : a === 0 && second ? "thrust" : a === 0 && !c.onGround[r] ? "airslash" : attacks[a];
      const thrown = ["throw", "throwup", "crouchthrow"][tossAim?.[r] ?? 0] ?? "throw";
      out[r] = stun?.[r] ? "hurt" : climb?.[r] ? "climb" : dashing?.[r] ? "dash" : (slide?.[r] ?? 0) > 0 ? "slide" : clinging(r) ? "wallslide" : atk?.[r] ? attack : toss?.[r] ? thrown : crouch?.[r] ? "crouch" : String(motion?.[r] || "idle");
    }
  }
});

/**
 * 잔챙이 적: 사냥개는 houndSight 안에 같은 높이로 들어오면 그쪽으로 houndSpeed 돌진(run), 불타는 해골은 위아래로 일렁이며 주인공 쪽으로 skullSpeed,
 * 망령은 ghostSight 안에 들어오면 나타나(appear) 쫓는다(chase, 벽을 지나 ghostSpeed), 눈알 박쥐는 처음 자리 ±eyeRange 를 eyeSpeed 로 오가며 일렁인다
 */
const foes = system(
  { houndSight: num(), houndSpeed: num(), skullSpeed: num(), ghostSight: num(), ghostSpeed: num(), eyeSpeed: num(), eyeRange: num() },
  "사냥개 돌진·해골 일렁이며 다가옴·망령 나타나 쫓음·눈알 박쥐 오감. patrol 뒤, 이동 앞에 둔다",
  (ctx, p) => {
    const h = heroAt(ctx);
    for (const t of ctx.tables(C.foe)) {
      const c = core(t);
      const time = numCol(t, F.foe.t), homeX = numCol(t, F.foe.homeX), homeY = numCol(t, F.foe.homeY);
      if (!time || !homeX || !homeY) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (time[r] === 0) [homeX[r], homeY[r]] = [c.x[r], c.y[r]];
        time[r] += 1;
      }
    }
    for (const t of ctx.tables(C.hound)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        const dx = h ? h.x - c.x[r] : 1e9, dy = h ? h.y - c.y[r] : 1e9;
        if (Math.abs(dx) < p.houndSight && Math.abs(dy) < 40 && c.onGround[r]) {
          c.facing[r] = sign(dx);
          c.vx[r] = face(c.facing[r]) * p.houndSpeed;
          ctx.setFsm(t.ids[r], "run");
        } else ctx.setFsm(t.ids[r], "walk");
      }
    }
    for (const t of ctx.tables(C.skull)) {
      const c = core(t);
      const time = numCol(t, F.foe.t);
      for (let r = 0; r < t.ids.length; r++) {
        const dx = h ? h.x - c.x[r] : 1e9;
        const [, s] = cosSin(((time?.[r] ?? 0) * 3) % 360);
        c.vy[r] = s * 28;
        c.vx[r] = Math.abs(dx) < 320 && Math.abs(dx) > 4 ? sign(dx) * p.skullSpeed : 0;
        if (c.vx[r]) c.facing[r] = sign(c.vx[r]);
      }
    }
    for (const t of ctx.tables(C.ghost)) {
      const c = core(t);
      const state = fieldCol(t, F.fsm.state), ticks = numCol(t, F.fsm.ticks);
      for (let r = 0; r < t.ids.length; r++) {
        const id = t.ids[r];
        const dx = h ? h.x - c.x[r] : 1e9, dy = h ? h.y - c.y[r] : 1e9;
        const st = String(state?.[r] ?? "idle");
        if (st === "idle") {
          [c.vx[r], c.vy[r]] = [0, 0];
          if (Math.abs(dx) < p.ghostSight && Math.abs(dy) < p.ghostSight) ctx.setFsm(id, "appear");
        } else if (st === "appear") {
          [c.vx[r], c.vy[r]] = [0, 0];
          ctx.setField(id, F.look.alpha, 1);
          if ((ticks?.[r] ?? 0) >= 30) ctx.setFsm(id, "chase");
        } else if (h) {
          const mag = len(dx, dy) || 1;
          [c.vx[r], c.vy[r]] = [(dx / mag) * p.ghostSpeed, (dy / mag) * p.ghostSpeed];
          c.facing[r] = sign(dx);
        }
      }
    }
    for (const t of ctx.tables(C.eye)) {
      const c = core(t);
      const time = numCol(t, F.foe.t), homeX = numCol(t, F.foe.homeX);
      for (let r = 0; r < t.ids.length; r++) {
        const home = homeX?.[r] ?? c.x[r];
        if (c.x[r] > home + p.eyeRange) c.facing[r] = -1;
        if (c.x[r] < home - p.eyeRange) c.facing[r] = 1;
        const [, s] = cosSin(((time?.[r] ?? 0) * 5) % 360);
        [c.vx[r], c.vy[r]] = [face(c.facing[r]) * p.eyeSpeed, s * 40];
      }
    }
    // 불을 뿜는 짐승: 주인공 쪽을 보고, 쏜 뒤 잠깐 숨 내쉬는 그림
    for (const t of ctx.tables(C.beast)) {
      const c = core(t);
      const state = fieldCol(t, F.fsm.state), ticks = numCol(t, F.fsm.ticks);
      for (let r = 0; r < t.ids.length; r++) {
        if (h) c.facing[r] = sign(h.x - c.x[r]);
        if (state?.[r] === "breath" && (ticks?.[r] ?? 0) > 30) ctx.setFsm(t.ids[r], "idle");
      }
    }
    for (const e of ctx.events("breath")) ctx.setFsm(e.a, "breath");
  },
);

/**
 * 오우거(중간 보스): sight 안에 주인공이 오면 걸어와(walk, speed) reach 안에서 곤봉을 든다(windup). windup 틱 뒤 앞에 smash(내려찍기 판정)를 만들고 smashEvent,
 * swing 틱이 지나면 rest 틱 쉬었다가 다시 걷는다
 */
const ogreAI = system(
  { sight: num(), speed: num(), reach: num(), windup: num(), swing: num(), rest: num(), smash: ref("prefab"), smashEvent: emits() },
  "오우거: 다가와(walk) 가까우면 곤봉을 들고(windup) 내려찍고(smash) 쉰다(rest). 이동 앞에 둔다",
  (ctx, p) => {
    const h = heroAt(ctx);
    for (const t of ctx.tables(C.ogre)) {
      const c = core(t);
      const state = fieldCol(t, F.fsm.state), ticks = numCol(t, F.fsm.ticks);
      for (let r = 0; r < t.ids.length; r++) {
        const id = t.ids[r];
        const dx = h ? h.x - c.x[r] : 1e9;
        const st = String(state?.[r] ?? "idle"), n = ticks?.[r] ?? 0;
        c.vx[r] = 0;
        if (st === "idle") {
          if (Math.abs(dx) < p.sight) ctx.setFsm(id, "walk");
        } else if (st === "walk") {
          c.facing[r] = sign(dx);
          if (Math.abs(dx) < p.reach) ctx.setFsm(id, "windup");
          else c.vx[r] = face(c.facing[r]) * p.speed;
        } else if (st === "windup") {
          if (n === p.windup) {
            ctx.spawn(p.smash, { pos: { x: c.x[r] + face(c.facing[r]) * 34, y: c.y[r] + c.h[r] / 2 - 20 } });
            ctx.emit(p.smashEvent, id);
          }
          if (n >= p.swing) ctx.setFsm(id, "rest");
        } else if (st === "rest" && n >= p.rest) ctx.setFsm(id, "walk");
      }
    }
  },
);

/**
 * 악마(최종 보스): 화면 위쪽을 좌우로 오가며 일렁이다(hover) everyTicks 마다 attack 으로 orb 를 count 발 부채꼴(spread 도)로 주인공 쪽에 뿜는다(volleyEvent).
 * 체력이 절반 아래면 fastEveryTicks·fastCount 로 빨라지고 공격 때마다 minion 을 하나 부른다 (둘까지). 쓰러지면(dying) dyingTicks 동안 무너진 뒤 bossEvent.
 * bossHp·bossMax 변수에 체력을 적는다
 */
const demonAI = system(
  {
    orb: ref("prefab"), minion: ref("prefab"), poof: ref("prefab"), orbSpeed: num(), everyTicks: num(), fastEveryTicks: num(), count: num(), fastCount: num(), spread: num(), dyingTicks: num(),
    volleyEvent: emits(), bossEvent: emits(),
  },
  "악마: 오가며 일렁이고, 주기마다 불덩이 부채꼴, 체력 절반 아래면 빨라지고 졸개를 부른다, 쓰러지면 무너진 뒤 bossEvent. 이동 앞에 둔다",
  (ctx, p) => {
    const h = heroAt(ctx);
    const v = vars(ctx.game);
    let minions = 0;
    for (const t of ctx.tables(C.skull)) minions += t.ids.length;
    for (const t of ctx.tables(C.demon)) {
      const c = core(t);
      const state = fieldCol(t, F.fsm.state), ticks = numCol(t, F.fsm.ticks), hp = numCol(t, F.foe.hp), time = numCol(t, F.foe.t), homeX = numCol(t, F.foe.homeX);
      if (!hp || !time || !homeX) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const id = t.ids[r];
        const st = String(state?.[r] ?? "hover"), n = ticks?.[r] ?? 0;
        if (v[V.bossMax] < hp[r]) v[V.bossMax] = hp[r];
        v[V.bossHp] = Math.max(0, hp[r]);
        const angry = hp[r] * 2 <= v[V.bossMax];
        if (st === "dying") {
          [c.vx[r], c.vy[r]] = [0, 24];
          ctx.setField(id, F.blink.ticks, 2);
          if (n % 12 === 0) ctx.spawn(p.poof, { pos: { x: c.x[r] + ctx.rng.range(-40, 40), y: c.y[r] + ctx.rng.range(-50, 30) } });
          if (n >= p.dyingTicks) {
            ctx.emit(p.bossEvent, id);
            ctx.destroy(id);
          }
          continue;
        }
        const [cx, sy] = cosSin((time[r] * (angry ? 1.6 : 1)) % 360);
        const [, bob] = cosSin((time[r] * 4) % 360);
        const targetX = homeX[r] + cx * 150; // 처음 자리 ±150px 를 오간다
        c.vx[r] = (targetX - c.x[r]) * 2;
        c.vy[r] = bob * 30 + sy * 4;
        if (h) c.facing[r] = sign(h.x - c.x[r]);
        if (st === "hover" && n >= (angry ? p.fastEveryTicks : p.everyTicks)) ctx.setFsm(id, "attack");
        if (st === "attack") {
          c.vx[r] *= 0.2;
          if (n === 36 && h) {
            const k = angry ? p.fastCount : p.count;
            const base = angleOf(h.x - c.x[r], h.y - c.y[r] + 20);
            for (let i = 0; i < k; i++) {
              const [ox, oy] = cosSin(base - p.spread / 2 + (p.spread * i) / Math.max(1, k - 1));
              ctx.spawn(p.orb, { pos: { x: c.x[r] + face(c.facing[r]) * 30, y: c.y[r] - 10 }, vel: { x: ox * p.orbSpeed, y: oy * p.orbSpeed } });
            }
            ctx.emit(p.volleyEvent, id);
            if (angry && minions < 2) ctx.spawn(p.minion, { pos: { x: c.x[r], y: c.y[r] - 40 } });
          }
          if (n >= 66) ctx.setFsm(id, "hover");
        }
      }
    }
  },
);

/**
 * 보스 방 (rules 뒤): rooms 중 지금 구역(area)의 것마다. room = [왼칸, 윗줄, 오른칸, 아랫줄].
 * 첫 틱에 이미 쓰러뜨린(down 변수) 보스(tag 컴포넌트 엔티티)를 지우고, 그 보스(lord, 없으면 tag 프리팹)의 영혼을 아직 못 거뒀으면 drop 칸에 soulOrb 를 놓는다. 주인공이 아직 안 쓰러뜨린 방 안에 들어서면 깨어나(bossRoom = 몇 번째 방 + 1), lord 프리팹이 있으면 at 칸에 부르고,
 * seals 칸마다 seal 을 세워(모두 발이 그 칸 바닥) 방을 닫고 wakeEvent. 깨어난 동안 보스 체력을 bossName·bossHp·bossMax 에 적는다 (bossMax 0 이면 HUD 막대가 숨는다).
 * 보스가 모두 사라지면(쓰러짐: 깨어난 방이거나, 처음부터 놓인 보스면 방 밖에서 쓰러뜨려도) down 변수를 켜고 drop 칸에 trophy·heal 과 그 위에 jade 를 jades 개(jadeGap 간격, jadeRise px 위) 놓고 돌기둥을 걷고 downEvent.
 * 한 번에 한 방만 깨어나므로 씬의 seal 은 모두 그 방의 것이다. 돌기둥이 없는 방은 주인공이 나가면 잠든다
 */
const arenas = system(
  {
    rooms: arr(obj({ area: str(), name: str(), room: arr(num()), seals: arr(arr(num())), lord: opt(ref("prefab")), at: opt(arr(num())), tag: ref("component"), down: ref("numberVar"), trophy: ref("prefab"), drop: arr(num()) })),
    seal: ref("prefab"), heal: ref("prefab"), jade: ref("prefab"), jades: num(), jadeGap: num(), jadeRise: num(), soulOrb: ref("prefab"), poof: ref("prefab"), wakeEvent: emits(), downEvent: emits(),
  },
  "보스 방: 들어서면 보스를 부르고 돌기둥으로 방을 닫고 체력 막대를 띄우고, 쓰러뜨리면 유물을 놓고 방을 연다. rules 뒤에 둔다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const h = heroAt(ctx);
    const ts = ctx.def.tilemap?.tileSize ?? 32;
    /** prefab 을 발이 (칸, 줄) 바닥에 닿게 놓는 자리 */
    const standAt = (prefab: string, [col, row]: number[]) => ({ x: (col + 0.5) * ts, y: (row + 1) * ts - (resolvePrefab(ctx.def, prefab)?.collider?.h ?? ts) / 2 - 0.5 });
    const count = (tag: string) => ctx.tables(tag).reduce((n, t) => n + t.ids.length, 0);
    p.rooms.forEach((a, i) => {
      if (a.area !== v[V.area] || ctx.game.vars[a.down] || ctx.game.sceneTick === 0) return;
      const on = v[V.bossRoom] === i + 1;
      if (count(a.tag) === 0 && (on || !a.lord)) {
        ctx.game.vars[a.down] = 1;
        ctx.spawn(a.trophy, { pos: standAt(a.trophy, a.drop) });
        ctx.spawn(p.heal, { pos: standAt(p.heal, a.drop) });
        const at = standAt(p.jade, a.drop);
        for (let k = 0; k < p.jades; k++) ctx.spawn(p.jade, { pos: { x: at.x + (k - (p.jades - 1) / 2) * p.jadeGap, y: at.y - p.jadeRise } });
        for (const t of ctx.tables(C.seal))
          for (const id of t.ids) {
            ctx.spawn(p.poof, { at: id });
            ctx.destroy(id);
          }
        ctx.emit(p.downEvent);
        [v[V.bossRoom], v[V.bossName], v[V.bossHp], v[V.bossMax]] = [0, "", 0, 0];
        return;
      }
      const [x0, y0, x1, y1] = a.room;
      const inside = !!h && h.x >= x0 * ts && h.x <= (x1 + 1) * ts && h.y >= y0 * ts && h.y <= (y1 + 1) * ts;
      if (!on && !v[V.bossRoom]) {
        if (!inside) return;
        v[V.bossRoom] = i + 1;
        if (a.lord && a.at) ctx.spawn(a.lord, { pos: standAt(a.lord, a.at) });
        for (const cell of a.seals) ctx.spawn(p.poof, { at: ctx.spawn(p.seal, { pos: standAt(p.seal, cell) }) });
        ctx.emit(p.wakeEvent);
        [v[V.bossName], v[V.bossMax]] = [a.name, 0];
      }
      if (v[V.bossRoom] !== i + 1) return;
      // 돌기둥이 없는 방(드래곤 굴)은 나가면 막대를 거둔다
      if (!a.seals.length && h && !inside) {
        [v[V.bossRoom], v[V.bossName], v[V.bossMax]] = [0, "", 0];
        return;
      }
      for (const t of ctx.tables(a.tag)) {
        const hp = numCol(t, F.foe.hp);
        if (!hp || !t.ids.length) continue;
        if (v[V.bossMax] < hp[0]) v[V.bossMax] = hp[0];
        v[V.bossHp] = Math.max(0, hp[0]);
      }
    });
    if (ctx.game.sceneTick === 0)
      for (const a of p.rooms) {
        if (a.area !== v[V.area] || !ctx.game.vars[a.down]) continue;
        for (const t of ctx.tables(a.tag)) for (const id of t.ids) ctx.destroy(id);
        // 쓰러뜨린 보스의 영혼을 아직 못 거뒀으면(구슬이 오기 전에 나갔으면) drop 칸에 영혼 구슬을 다시 놓는다 (보스는 다시 나오지 않으므로)
        for (const name of Object.keys(ctx.def.prefabs ?? {})) {
          if (soulOf(ctx, name)?.foe !== (a.lord ?? a.tag) || listHas(v[V.souls], name)) continue;
          const id = ctx.spawn(p.soulOrb, { pos: standAt(p.soulOrb, a.drop) });
          ctx.setField(id, F.soul_orb.soul, name);
        }
      }
  },
);

/** 보스 체력이 절반(bossMax 의) 아래인가 (보스 방이 깨어난 뒤) */
const bossAngry = (v: ReturnType<typeof vars>) => v[V.bossMax] > 0 && v[V.bossHp] * 2 <= v[V.bossMax];

/**
 * 등불 사신 (납골당 위층 보스): 땅에서 솟아(rise, riseTicks) 주인공 쪽으로 걷다가(walk, speed, holdGap px 안이면 멈춤) castEvery 틱마다 멈춰(cast) castAt 틱에 등불(muzzle: 앞·아래 px)에서 혼불(wisp)을 count 발 부채꼴(spread 도)로 쏘고(castEvent),
 * castTicks 뒤 sinkChance 확률로 땅속으로 꺼져(sink, riseTicks) 주인공 뒤 blink px 자리에서 다시 솟는다 (그 자리가 벽이거나 바닥이 없으면 반대쪽, 둘 다 안 되면 제자리).
 * 체력이 절반(bossMax 의) 아래면 angryEvery·angryCount 로 더 자주, 더 많이 쏜다
 */
const lampAI = system(
  {
    speed: num(), riseTicks: num(), castEvery: num(), angryEvery: num(), castAt: num(), castTicks: num(), count: num(), angryCount: num(), spread: num(),
    wisp: ref("prefab"), wispSpeed: num(), muzzle: arr(num()), holdGap: num(), sinkChance: num(), blink: num(), castEvent: emits(), sinkEvent: emits(),
  },
  "등불 사신: 솟아 걷다가 혼불 부채꼴을 쏘고, 가끔 땅속으로 꺼져 주인공 뒤에서 솟는다. 이동 앞에 둔다",
  (ctx, p) => {
    const h = heroAt(ctx);
    const v = vars(ctx.game);
    for (const t of ctx.tables(C.lamp)) {
      const c = core(t);
      const state = fieldCol(t, F.fsm.state), ticks = numCol(t, F.fsm.ticks);
      for (let r = 0; r < t.ids.length; r++) {
        const id = t.ids[r];
        const st = String(state?.[r] ?? "rise"), n = ticks?.[r] ?? 0;
        const angry = bossAngry(v);
        c.vx[r] = 0;
        if (h && st !== "sink") c.facing[r] = sign(h.x - c.x[r]);
        if (st === "rise") {
          if (n >= p.riseTicks) ctx.setFsm(id, "walk");
        } else if (st === "walk") {
          if (h && Math.abs(h.x - c.x[r]) > p.holdGap) c.vx[r] = face(c.facing[r]) * p.speed;
          if (n >= (angry ? p.angryEvery : p.castEvery)) ctx.setFsm(id, "cast");
        } else if (st === "cast") {
          if (n === p.castAt && h) {
            const k = angry ? p.angryCount : p.count;
            const [mx, my] = [c.x[r] + face(c.facing[r]) * p.muzzle[0], c.y[r] + p.muzzle[1]];
            const base = angleOf(h.x - mx, h.y - my);
            for (let i = 0; i < k; i++) {
              const [ox, oy] = cosSin(base - p.spread / 2 + (p.spread * i) / Math.max(1, k - 1));
              ctx.spawn(p.wisp, { pos: { x: mx, y: my }, vel: { x: ox * p.wispSpeed, y: oy * p.wispSpeed } });
            }
            ctx.emit(p.castEvent, id);
          }
          if (n >= p.castTicks) ctx.setFsm(id, ctx.rng.next() < p.sinkChance ? "sink" : "walk");
        } else if (st === "sink" && n >= p.riseTicks) {
          if (h) {
            const foot = c.y[r] + c.h[r] / 2 + 4;
            const fits = (x: number) => groundAt(ctx.def, x, foot) && !solidAt(ctx.def, x, c.y[r]) && !solidAt(ctx.def, x - c.w[r] / 2, c.y[r]) && !solidAt(ctx.def, x + c.w[r] / 2, c.y[r]);
            const behind = h.x + face(c.facing[r]) * p.blink, ahead = h.x - face(c.facing[r]) * p.blink;
            c.x[r] = fits(behind) ? behind : fits(ahead) ? ahead : c.x[r];
          }
          ctx.emit(p.sinkEvent, id);
          ctx.setFsm(id, "rise");
        }
      }
    }
  },
);

type FoeRun = (c: ReturnType<typeof core>, r: number, id: number, st: string, tk: number, homeX: number, homeY: number) => void;
/** tag 를 가진 적마다 run(열, 줄, 번호, fsm 상태, 그 상태로 지난 틱, 처음 자리 x·y) */
function eachFoe(ctx: Ctx, tag: string, run: FoeRun) {
  for (const t of ctx.tables(tag)) {
    const c = core(t);
    const state = fieldCol(t, F.fsm.state), ticks = numCol(t, F.fsm.ticks), hx = numCol(t, F.foe.homeX), hy = numCol(t, F.foe.homeY);
    for (let r = 0; r < t.ids.length; r++) run(c, r, t.ids[r], String(state?.[r] ?? ""), ticks?.[r] ?? 0, hx?.[r] ?? c.x[r], hy?.[r] ?? c.y[r]);
  }
}

/**
 * 숲의 적. 늑대인간: sight 안 같은 높이에 들어오면 달려와(run, runSpeed) leapRange 안에서 덮치며 뛰어오르고(leapSpeed·leapJump), 내려앉으면 restTicks 숨을 고른다(rest).
 * 우두머리(alpha, 숲 보스)는 멀어도 늘 쫓아와 alphaRun 으로 달리고 alphaRest 만 쉬며, 체력이 절반(bossMax 의) 아래면 angryRest 만 쉬고 내려앉을 때마다 pup(부른 늑대, pup 컴포넌트)을 부른다(howlEvent, 부른 늑대가 pups 마리 아래일 때).
 * 흰 새: 주인공이 아래쪽 birdSight 안에 오면 그 자리를 향해 diveSpeed 로 내리꽂고(dive, diveTicks), 처음 자리로 riseSpeed 로 돌아간다(rise).
 * 악몽마: chargeSight 안 같은 높이에 들어오면 windupTicks 발을 구르다(windup) 그쪽으로 chargeSpeed 로 chargeTicks 동안 돌진하고(run, 벽에 막히면 멈춤), restTicks 쉰다
 */
const forestFoes = system(
  {
    sight: num(), runSpeed: num(), leapRange: num(), leapSpeed: num(), leapJump: num(), restTicks: num(),
    birdSight: num(), diveSpeed: num(), diveTicks: num(), riseSpeed: num(),
    chargeSight: num(), windupTicks: num(), chargeSpeed: num(), chargeTicks: num(),
    alphaRun: num(), alphaRest: num(), angryRest: num(), pup: ref("prefab"), pups: num(), pupGap: num(), howlEvent: emits(),
  },
  "늑대인간 달려와 덮치기(우두머리는 더 빠르고, 체력 절반 아래면 내려앉을 때마다 늑대를 부른다)·흰 새 내리꽂기·악몽마 발 구르다 돌진. foes 뒤, knocked 앞에 둔다",
  (ctx, p) => {
    const h = heroAt(ctx);
    const v = vars(ctx.game);
    const each = (tag: string, run: FoeRun) => eachFoe(ctx, tag, run);
    const near = (x: number, y: number, range: number, height: number) => !!h && Math.abs(h.x - x) < range && Math.abs(h.y - y) < height;
    const alphas = ctx.tables(C.alpha).flatMap((t) => t.ids);
    let wolves = 0;
    for (const t of ctx.tables(C.pup)) wolves += t.ids.length;
    each(C.werewolf, (c, r, id, st, tk) => {
      const dx = h ? h.x - c.x[r] : 0;
      const alpha = alphas.includes(id), angry = alpha && bossAngry(v);
      if (st === "idle" || st === "run") {
        if (!alpha && !near(c.x[r], c.y[r], p.sight, 64)) {
          c.vx[r] = 0;
          if (st !== "idle") ctx.setFsm(id, "idle");
          return;
        }
        c.facing[r] = sign(dx);
        if (Math.abs(dx) < p.leapRange && c.onGround[r]) {
          [c.vx[r], c.vy[r]] = [face(c.facing[r]) * p.leapSpeed, -p.leapJump];
          ctx.setFsm(id, "jump");
          return;
        }
        // 낭떠러지·물가 앞에서는 멈춰 기다린다 (제 자리를 떠나 굴·웅덩이로 떨어지지 않게)
        const ahead = c.x[r] + face(c.facing[r]) * (c.w[r] / 2 + 4), foot = c.y[r] + c.h[r] / 2 + 4;
        const safe = groundAt(ctx.def, ahead, foot) && !hazardAt(ctx.def, ahead, foot - 8);
        c.vx[r] = safe ? face(c.facing[r]) * (alpha ? p.alphaRun : p.runSpeed) : 0;
        if (st !== "run") ctx.setFsm(id, "run");
      } else if (st === "jump" || st === "fall") {
        if (st === "jump" && c.vy[r] > 0) ctx.setFsm(id, "fall");
        if (c.onGround[r] && tk > 2) {
          c.vx[r] = 0;
          ctx.setFsm(id, "rest");
          // 성난 우두머리는 내려앉으며 울부짖어 늑대를 부른다 (pups 마리까지)
          if (angry && wolves < p.pups) {
            ctx.spawn(p.pup, { pos: { x: c.x[r] - face(c.facing[r]) * p.pupGap, y: c.y[r] } });
            ctx.emit(p.howlEvent, id);
            wolves += 1;
          }
        }
      } else if (st === "rest") {
        c.vx[r] = 0;
        if (tk >= (alpha ? (angry ? p.angryRest : p.alphaRest) : p.restTicks)) ctx.setFsm(id, "idle");
      }
    });
    each(C.bird, (c, r, id, st, tk, homeX, homeY) => {
      if (st === "perch") {
        if (Math.abs(homeX - c.x[r]) + Math.abs(homeY - c.y[r]) > 24) return ctx.setFsm(id, "rise"); // 맞고 밀려났으면 돌아간다
        const [, s] = cosSin((tk * 4) % 360);
        [c.vx[r], c.vy[r]] = [0, s * 12];
        if (h && h.y > c.y[r] && near(c.x[r], c.y[r], p.birdSight, 220)) {
          const dx = h.x - c.x[r], dy = h.y - c.y[r], mag = len(dx, dy) || 1;
          [c.vx[r], c.vy[r]] = [(dx / mag) * p.diveSpeed, (dy / mag) * p.diveSpeed];
          c.facing[r] = sign(dx);
          ctx.setFsm(id, "dive");
        }
      } else if (st === "dive") {
        if (tk >= p.diveTicks) ctx.setFsm(id, "rise");
      } else {
        const dx = homeX - c.x[r], dy = homeY - c.y[r], mag = len(dx, dy);
        if (mag < 4) {
          [c.x[r], c.y[r], c.vx[r], c.vy[r]] = [homeX, homeY, 0, 0];
          ctx.setFsm(id, "perch");
        } else {
          [c.vx[r], c.vy[r]] = [(dx / mag) * p.riseSpeed, (dy / mag) * p.riseSpeed];
          c.facing[r] = sign(dx);
        }
      }
    });
    each(C.nightmare, (c, r, id, st, tk) => {
      if (st === "idle") {
        c.vx[r] = 0;
        if (h && near(c.x[r], c.y[r], p.chargeSight, 60)) {
          c.facing[r] = sign(h.x - c.x[r]);
          ctx.setFsm(id, "windup");
        }
      } else if (st === "windup") {
        c.vx[r] = 0;
        if (tk >= p.windupTicks) ctx.setFsm(id, "run");
      } else if (st === "run") {
        c.vx[r] = face(c.facing[r]) * p.chargeSpeed;
        const ahead = c.x[r] + face(c.facing[r]) * (c.w[r] / 2 + 2);
        if (tk >= p.chargeTicks || solidAt(ctx.def, ahead, c.y[r])) {
          c.vx[r] = 0;
          ctx.setFsm(id, "rest");
        }
      } else if (tk >= p.restTicks) ctx.setFsm(id, "idle");
      else c.vx[r] = 0;
    });
  },
);

/**
 * 동굴의 적. 두꺼비: toadSight 안 (높이 차 toadHeight 안)에 주인공이 오면 그쪽을 보고, tongueRange 안이면 혀를 뻗고(attack: tongueAt 틱에 앞에 tongue, attackTicks 뒤 idle),
 * 아니면 hopEvery 틱마다 hopSpeed·hopJump 로 뛰어 다가온다 (jump, hopLook px 앞 내려앉을 곳이 낭떠러지·가시면 뛰지 않는다).
 * 떠도는 혼령(spirit): 처음 자리에서 spiritBob px 일렁이고, 밀려나면 돌아간다 (쏘기는 shoot 모듈).
 * 인어 괴물: 물속 처음 자리에 숨어 있다가(lurk, 보이지 않음) lurkTicks 가 지나고 주인공이 위쪽 leapRange 안에 오면 leapSpeed 로 뛰어올라(leap) waterFall 중력으로 물에 돌아간다.
 * 드래곤(중간 보스): dragonSight 안 (높이 차 dragonHeight 안)에 주인공이 오면, 등 뒤 turnGap 너머에 있으면 꼬리를 휘두르며 돌아서고(tail: tailAt 틱에 등 뒤 sweep·lashEvent, tailTicks 뒤 반대쪽을 본다),
 * 앞에 있으면 breathEvery 틱마다 불을 뿜는다(breath: breathAt 틱에 입 앞 flame 과 바닥을 기는 fire 를 fireSpeed 로·blazeEvent)
 */
const cavernFoes = system(
  {
    toadSight: num(), toadHeight: num(), hopLook: num(), hopEvery: num(), hopSpeed: num(), hopJump: num(), tongueRange: num(), tongueAt: num(), attackTicks: num(), tongue: ref("prefab"),
    spiritBob: num(), leapRange: num(), leapSpeed: num(), leapDrift: num(), lurkTicks: num(), waterFall: num(),
    dragonSight: num(), dragonHeight: num(), turnGap: num(), breathEvery: num(), breathAt: num(), breathTicks: num(), tailAt: num(), tailTicks: num(),
    flame: ref("prefab"), sweep: ref("prefab"), fire: ref("prefab"), fireSpeed: num(), blazeEvent: emits(), lashEvent: emits(),
  },
  "두꺼비 뛰어 다가와 혀 뻗기·혼령 일렁임·인어 괴물 물에서 뛰어오르기·드래곤 불 뿜기와 꼬리 치며 돌아서기. foes 뒤, knocked 앞에 둔다",
  (ctx, p) => {
    const h = heroAt(ctx);
    eachFoe(ctx, C.toad, (c, r, id, st, tk) => {
      const dx = h ? h.x - c.x[r] : 1e9, f = () => face(c.facing[r]);
      if (st === "jump") {
        if (c.onGround[r] && tk > 2) {
          c.vx[r] = 0;
          ctx.setFsm(id, "idle");
        }
        return;
      }
      c.vx[r] = 0;
      if (st === "attack") {
        if (tk === p.tongueAt) ctx.spawn(p.tongue, { pos: { x: c.x[r] + f() * (c.w[r] / 2 + 18), y: c.y[r] - 4 } });
        if (tk >= p.attackTicks) ctx.setFsm(id, "idle");
        return;
      }
      if (!h || Math.abs(dx) > p.toadSight || Math.abs(h.y - c.y[r]) > p.toadHeight || !c.onGround[r]) return;
      c.facing[r] = sign(dx);
      if (Math.abs(dx) < p.tongueRange) return ctx.setFsm(id, "attack");
      const land = c.x[r] + f() * p.hopLook, foot = c.y[r] + c.h[r] / 2 + 4;
      if (tk >= p.hopEvery && groundAt(ctx.def, land, foot) && !hazardAt(ctx.def, land, foot - 8)) {
        [c.vx[r], c.vy[r]] = [f() * p.hopSpeed, -p.hopJump];
        ctx.setFsm(id, "jump");
      }
    });
    for (const t of ctx.tables(C.spirit)) {
      const c = core(t);
      const time = numCol(t, F.foe.t), hx = numCol(t, F.foe.homeX), hy = numCol(t, F.foe.homeY);
      for (let r = 0; r < t.ids.length; r++) {
        const [, s] = cosSin(((time?.[r] ?? 0) * 3) % 360);
        c.vx[r] = ((hx?.[r] ?? c.x[r]) - c.x[r]) * 2;
        c.vy[r] = ((hy?.[r] ?? c.y[r]) + s * p.spiritBob - c.y[r]) * 3;
        if (h) c.facing[r] = sign(h.x - c.x[r]);
      }
    }
    eachFoe(ctx, C.meerman, (c, r, id, st, tk, homeX, homeY) => {
      if (st === "lurk") {
        [c.x[r], c.y[r], c.vx[r], c.vy[r]] = [homeX, homeY, 0, 0];
        if (tk >= p.lurkTicks && h && h.y < homeY && Math.abs(h.x - homeX) < p.leapRange) {
          c.facing[r] = sign(h.x - homeX);
          [c.vx[r], c.vy[r]] = [face(c.facing[r]) * p.leapDrift, -p.leapSpeed];
          ctx.setField(id, F.look.alpha, 1);
          ctx.setFsm(id, "leap");
        }
        return;
      }
      c.vy[r] += p.waterFall * ctx.dt;
      if (c.vy[r] > 0 && c.y[r] >= homeY) {
        ctx.setField(id, F.look.alpha, 0);
        ctx.setFsm(id, "lurk");
      }
    });
    eachFoe(ctx, C.dragon, (c, r, id, st, tk) => {
      c.vx[r] = 0;
      const f = face(c.facing[r]);
      if (st === "breath") {
        if (tk === p.breathAt) {
          const mouth = c.x[r] + f * (c.w[r] / 2 + 6);
          ctx.spawn(p.flame, { pos: { x: mouth + f * 28, y: c.y[r] - 2 } });
          ctx.spawn(p.fire, { pos: { x: mouth, y: c.y[r] + 8 }, vel: { x: f * p.fireSpeed, y: 0 } });
          ctx.emit(p.blazeEvent, id);
        }
        if (tk >= p.breathTicks) ctx.setFsm(id, "idle");
        return;
      }
      if (st === "tail") {
        if (tk === p.tailAt) {
          ctx.spawn(p.sweep, { pos: { x: c.x[r] - f * (c.w[r] / 2 + 20), y: c.y[r] + 6 } });
          ctx.emit(p.lashEvent, id);
        }
        if (tk >= p.tailTicks) {
          c.facing[r] = -f;
          ctx.setFsm(id, "idle");
        }
        return;
      }
      if (!h || Math.abs(h.x - c.x[r]) > p.dragonSight || Math.abs(h.y - c.y[r]) > p.dragonHeight) return;
      if (sign(h.x - c.x[r]) !== f && Math.abs(h.x - c.x[r]) > p.turnGap) ctx.setFsm(id, "tail"); // 바로 위(turnGap 안)에 있으면 돌아서지 않는다
      else if (tk >= p.breathEvery) ctx.setFsm(id, "breath");
    });
  },
);

/**
 * 주인공이 쏜 것(blade: 던진 단검·영혼 기술). blade.spin 이면 그림을 날아가는 쪽으로 돌리고 아니면 좌우만 맞춘다.
 * homing 은 homeRange 안 가장 가까운 적 쪽으로 틱마다 homing.turn 도까지 꺾고, orbit 은 주인공 둘레 orbit.r px 를 틱마다 orbit.turn 도씩 돈다.
 * 도는 것이 아니면 벽(solid 타일) wallProbe px 앞에 닿을 때 hit 를 남기고 사라진다. 이동 뒤에 둔다
 */
const blades = system({ hit: ref("prefab"), wallProbe: num(), homeRange: num() }, "주인공이 쏜 것을 돌리고·적을 쫓게 하고·주인공 둘레를 돌게 하고, 벽에 닿으면 없앤다. 이동 뒤에 둔다", (ctx, p) => {
  const h = heroAt(ctx);
  const foes: { x: number; y: number }[] = [];
  for (const t of ctx.tables(C.foe)) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) foes.push({ x: c.x[r], y: c.y[r] });
  }
  for (const t of ctx.tables(C.blade)) {
    const c = core(t);
    const spin = numCol(t, F.blade.spin), turn = numCol(t, F.homing.turn), orbitR = numCol(t, F.orbit.r), orbitTurn = numCol(t, F.orbit.turn), orbitA = numCol(t, F.orbit.a);
    for (let r = 0; r < t.ids.length; r++) {
      const id = t.ids[r];
      if (orbitR && orbitTurn && orbitA) {
        if (!h) continue;
        orbitA[r] = (orbitA[r] + orbitTurn[r]) % 360;
        const [ox, oy] = cosSin(orbitA[r]);
        [c.x[r], c.y[r], c.vx[r], c.vy[r]] = [h.x + ox * orbitR[r], h.y + oy * orbitR[r], 0, 0];
        continue;
      }
      if (turn) {
        let best: { x: number; y: number } | undefined, bestD = p.homeRange * p.homeRange;
        for (const f of foes) {
          const dx = f.x - c.x[r], dy = f.y - c.y[r], d = dx * dx + dy * dy;
          if (d < bestD) [best, bestD] = [f, d];
        }
        if (best) {
          const speed = len(c.vx[r], c.vy[r]);
          const now = angleOf(c.vx[r], c.vy[r]), want = angleOf(best.x - c.x[r], best.y - c.y[r]);
          const diff = wrapAngle(want - now);
          const [vx, vy] = cosSin(now + clamp(diff, -turn[r], turn[r]));
          [c.vx[r], c.vy[r]] = [vx * speed, vy * speed];
        }
      }
      if (spin?.[r]) {
        c.facing[r] = 1;
        ctx.setField(id, F.look.angle, angleOf(c.vx[r], c.vy[r]));
      } else if (Math.abs(c.vx[r]) > 1) c.facing[r] = sign(c.vx[r]);
      const mag = len(c.vx[r], c.vy[r]) || 1;
      if (solidAt(ctx.def, c.x[r] + (c.vx[r] / mag) * p.wallProbe, c.y[r] + (c.vy[r] / mag) * p.wallProbe)) {
        ctx.spawn(p.hit, { at: id });
        ctx.destroy(id);
      }
    }
  }
});

/** 영혼 프리팹(soul 컴포넌트)의 값: 이름·설명, active 면 기술(shot 을 count 발 spread 도 부채꼴로 speed, cooldown 틱), 아니면 늘 켜지는 effect(power) */
interface SoulDef {
  name: string; text: string; active: boolean; foe: string; shot: string; count: number; speed: number; spread: number; cooldown: number; effect: string; power: number;
}
function soulOf(ctx: Ctx, prefab: string): SoulDef | undefined {
  const own = ctx.def.prefabs?.[prefab]?.components?.soul;
  if (!own) return undefined;
  const c = { ...ctx.def.components?.soul, ...own };
  return {
    name: String(c.name), text: String(c.text), active: !!Number(c.active), foe: String(c.foe), shot: String(c.shot), count: Number(c.count), speed: Number(c.speed),
    spread: Number(c.spread), cooldown: Number(c.cooldown), effect: String(c.effect), power: Number(c.power),
  };
}
/** "|a|b|" 꼴 목록 */
const listHas = (list: unknown, name: string) => String(list).includes(`|${name}|`);
const listOf = (list: unknown) => String(list).split("|").filter(Boolean);
const listText = (names: string[]) => (names.length ? `|${names.join("|")}|` : "");

/** 낀 늘 켜짐 영혼 중에 그 효과(effect)를 가진 것이 있는지 */
const wears = (ctx: Ctx, effect: string) => listOf(vars(ctx.game)[V.soulPassive]).slice(-vars(ctx.game)[V.soulSlots]).some((n) => soulOf(ctx, n)?.effect === effect);
/** 두 점 사이에 단단한 타일이 없는지 (반 타일 간격으로 본다) */
function clearLine(ctx: Ctx, x0: number, y0: number, x1: number, y1: number) {
  const step = (ctx.def.tilemap?.tileSize ?? 32) / 2, n = Math.ceil(len(x1 - x0, y1 - y0) / step);
  for (let i = 1; i < n; i++) if (solidAt(ctx.def, x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n)) return false;
  return true;
}
/** 엔티티 collider 가 닿은 위험(hazard) 타일이 모두 water 태그인지 (닿은 위험 타일이 없어도 참) */
function onlyWater(ctx: Ctx, e: Entity) {
  const ts = ctx.def.tilemap?.tileSize;
  if (!ts) return true;
  const [x0, x1] = [Math.floor((e.pos.x - e.collider.w / 2) / ts), Math.floor((e.pos.x + e.collider.w / 2) / ts)];
  const [y0, y1] = [Math.floor((e.pos.y - e.collider.h / 2) / ts), Math.floor((e.pos.y + e.collider.h / 2) / ts)];
  for (let ty = y0; ty <= y1; ty++)
    for (let tx = x0; tx <= x1; tx++) {
      const tile = tileAt(ctx.def, tx, ty);
      if (tile.hazard && !tile.tags?.includes("water")) return false;
    }
  return true;
}
/** 그 영혼을 준 적의 그림 */
const soulSprite = (ctx: Ctx, name: string) => ctx.def.prefabs?.[soulOf(ctx, name)?.foe ?? ""]?.sprite;
/** 그림(애니메이션이면 첫 프레임)의 [너비, 높이] px */
function spriteBox(ctx: Ctx, sprite: string): [number, number] {
  const anim = ctx.def.animations?.[sprite];
  const sp = ctx.def.sprites?.[anim && "frames" in anim ? anim.frames[0] : sprite];
  return sp && "frame" in sp ? [sp.frame[2], sp.frame[3]] : [0, 0];
}
/**
 * 영혼 구슬·영혼 화면 그림(comp 의 soul 필드)에 아직 그림이 없으면 그 영혼을 준 적의 그림을 입히고, fit 을 주면 fit px 안에 들게 줄여 제자리 가운데에 놓는다
 * (spawn 은 시스템이 끝난 뒤 테이블에 들어가므로 다음 시스템·틱에)
 */
function dressSouls(ctx: Ctx, comp: string, soul: string, fit = 0) {
  for (const t of ctx.tables(comp)) {
    const c = core(t), names = fieldCol(t, soul);
    if (!names) continue;
    for (let r = 0; r < t.ids.length; r++) {
      if (c.sprite[r]) continue;
      const sprite = soulSprite(ctx, String(names[r]));
      if (!sprite) continue;
      c.sprite[r] = sprite;
      c.animStart[r] = ctx.game.sceneTick;
      if (!fit) continue;
      const [w, h] = spriteBox(ctx, sprite);
      ctx.setField(t.ids[r], F.look.scale, Math.min(1, fit / Math.max(w, h, 1)));
      c.y[r] += (h - c.h[r]) / 2; // 그림은 발(collider 아래)에 서므로, 줄인 그림의 가운데가 제자리에 오게 내린다
    }
  }
}

/** 쓰러진 적에게 영혼(soul.foe 가 그 프리팹인 영혼 프리팹)이 있고 아직 없으면, chance 확률로 (중간 보스 foe.heavy 는 늘) 그 적 모습의 영혼 구슬(orb)을 남긴다 */
function dropSoul(ctx: Ctx, foe: Entity, orb: string, chance: number, rise: number) {
  const v = vars(ctx.game);
  for (const name of Object.keys(ctx.def.prefabs ?? {})) {
    const sd = soulOf(ctx, name);
    if (!sd || sd.foe !== foe.prefab || listHas(v[V.souls], name)) continue;
    if (!Number(foe.components.foe?.heavy) && ctx.rng.next() >= chance) return;
    const id = ctx.spawn(orb, { pos: { x: foe.pos.x, y: foe.pos.y - rise } });
    ctx.setField(id, F.soul_orb.soul, name); // 그림은 souls 시스템이 입힌다 (dressSouls)
    ctx.setField(id, F.soul_orb.free, 1);
    return;
  }
}

/** 영혼을 흡수한다: 모은 영혼(souls)에 더하고, 기술 칸·늘 켜짐 칸(soulSlots 개)이 비어 있으면 바로 낀다. 유물 화면 글(relicName·relicText)을 채운다 */
function absorbSoul(ctx: Ctx, name: string, hint: string) {
  const v = vars(ctx.game);
  const sd = soulOf(ctx, name);
  if (!sd) return false;
  if (!listHas(v[V.souls], name)) v[V.souls] = listText([...listOf(v[V.souls]), name]);
  if (!listHas(v[V.runSouls], name)) v[V.runSouls] = listText([...listOf(v[V.runSouls]), name]); // 이번 판에 거둔 영혼 (탐사율)
  if (sd.active && !v[V.soulActive]) v[V.soulActive] = name;
  const worn = listOf(v[V.soulPassive]);
  if (!sd.active && !worn.includes(name) && worn.length < v[V.soulSlots]) v[V.soulPassive] = listText([...worn, name]);
  [v[V.relicName], v[V.relicText]] = [`영혼 · ${sd.name}`, `${sd.text} · ${hint}`];
  return true;
}

/**
 * 영혼의 힘. 낀 늘 켜짐 영혼(soulPassive)의 effect 를 고른다: heart 최대 체력 +power, edge 칼 피해 +power (hero.edge), leech 적을 쓰러뜨리면 power 확률로 체력 +1,
 * spring 뛰는 힘 ×power, fins 물에서 데지 않음 (hero.fins), nose 지도에 못 간 칸의 유물도 (soulNose). 낀 기술 영혼(soulActive)은 action 을 누르면
 * 쿨다운(hero.soulCd)이 끝났을 때 soul.shot 을 muzzle [앞, 위아래] 자리에서 바라보는 쪽 부채꼴로 쏘고 (orbit 이면 둘레에 고르게) 주인공은 tossTicks 동안 던지는 그림, castEvent.
 * 적이 떨어뜨린 영혼 구슬은 주인공에게 pull px/s 로 끌려온다. HUD 줄 soulLine 을 적는다. rules 뒤에 둔다 (killEvent·jumpEvent 를 본다)
 */
const souls = system(
  { action: ref("action"), tossTicks: num(), castEvent: emits(), killEvent: ref("event"), jumpEvent: ref("event"), muzzle: arr(num()), pull: num(), ready: str(), wait: str() }, "낀 영혼의 늘 켜짐 효과를 걸고, 기술 영혼을 쓴다. rules 뒤에 둔다", (ctx, p) => {
  const v = vars(ctx.game);
  dressSouls(ctx, C.soul_orb, F.soul_orb.soul);
  const hp0 = heroAt(ctx);
  // 적이 떨어뜨린 영혼 구슬(soul_orb.free)은 주인공에게 pull px/s 로 끌려온다 (구덩이 위·닿지 않는 곳에 남아 잃어버리지 않게). 구역에 놓인 구슬은 제자리
  for (const t of ctx.tables(C.soul_orb)) {
    const c = core(t), free = numCol(t, F.soul_orb.free);
    for (let r = 0; r < t.ids.length && hp0; r++) {
      if (!free?.[r]) continue;
      const dx = hp0.x - c.x[r], dy = hp0.y - c.y[r], d = len(dx, dy) || 1;
      [c.vx[r], c.vy[r]] = [(dx / d) * p.pull, (dy / d) * p.pull];
    }
  }
  v[V.soulLine] = "";
  const fx: Record<string, number> = { heart: 0, edge: 0, leech: 0, spring: 1, nose: 0 };
  // 영혼 칸(soulSlots)은 제단 저장으로 되돌아가지만 낀 영혼(soulPassive)은 save.vars 라 남으니, 칸보다 많이 낀 것은 뒤쪽만 남긴다
  const worn = listOf(v[V.soulPassive]);
  if (worn.length > v[V.soulSlots]) v[V.soulPassive] = listText(worn.slice(worn.length - v[V.soulSlots]));
  for (const name of listOf(v[V.soulPassive])) {
    const sd = soulOf(ctx, name);
    if (!sd || !(sd.effect in fx)) continue;
    fx[sd.effect] = sd.effect === "spring" ? fx.spring * sd.power : sd.effect === "nose" ? 1 : fx[sd.effect] + sd.power;
  }
  if (v[V.heartOn] !== fx.heart) {
    v[V.maxHp] += fx.heart - v[V.heartOn];
    v[V.heartOn] = fx.heart;
    v[V.hp] = Math.min(v[V.hp], v[V.maxHp]);
  }
  v[V.soulNose] = fx.nose;
  if (fx.leech > 0) for (let k = ctx.events(p.killEvent).length; k > 0; k--) if (v[V.hp] > 0 && ctx.rng.next() < fx.leech) v[V.hp] = Math.min(v[V.maxHp], v[V.hp] + 1);
  const sd = soulOf(ctx, String(v[V.soulActive]));
  for (const t of ctx.tables(C.hero)) {
    const c = core(t);
    const [edge, fins, cd, stun, climb, toss] = [F.hero.edge, F.hero.fins, F.hero.soulCd, F.knock.ticks, F.hero.climb, F.hero.toss].map((f) => numCol(t, f));
    if (!edge || !fins || !cd || !stun || !climb || !toss) continue;
    for (let r = 0; r < t.ids.length; r++) {
      const id = t.ids[r];
      edge[r] = fx.edge + v[V.edgeForest] + v[V.edgeHall] + v[V.edgeShop]; // 불꽃 칼날 영혼 + 숨은 방의 칼날 + 가게 숫돌
      fins[r] = wears(ctx, "fins") ? 1 : 0;
      if (cd[r] > 0) cd[r] -= 1;
      if (fx.spring !== 1) for (const e of ctx.events(p.jumpEvent)) if (e.a === id) c.vy[r] *= fx.spring;
      v[V.soulLine] = sd ? `${sd.name} ${cd[r] > 0 ? p.wait : p.ready}` : "";
      if (!sd || !ctx.pressed.has(p.action) || cd[r] > 0 || stun[r] > 0 || climb[r] > 0) continue;
      const f = face(c.facing[r]), base = f > 0 ? 0 : 180;
      for (let i = 0; i < sd.count; i++) {
        const a = sd.count > 1 ? base - sd.spread / 2 + (sd.spread * i) / (sd.count - 1) : base;
        const [vx, vy] = cosSin(a);
        const shot = ctx.spawn(sd.shot, { pos: { x: c.x[r] + f * p.muzzle[0], y: c.y[r] + p.muzzle[1] }, vel: { x: vx * sd.speed, y: vy * sd.speed }, facing: f });
        if (ctx.get(shot)?.components.orbit) ctx.setField(shot, F.orbit.a, (360 * i) / sd.count);
      }
      cd[r] = sd.cooldown;
      toss[r] = p.tossTicks;
      ctx.emit(p.castEvent, id);
    }
  }
});

/**
 * 영혼 화면 (올린 씬): 첫 틱에 기술 영혼(actives)을 윗줄, 늘 켜짐 영혼(passives)을 아랫줄 카드(card)로 x0·y0 부터 gapX·gapY 간격에 놓고,
 * 카드 위에 그 영혼을 준 적의 그림(icon, fit px 안에 들게 줄임, 아직 없는 영혼은 그림자)을 얹는다. 방향 액션으로 커서(cursor)를 옮기고,
 * toggle 을 누르면 고른 영혼을 끼거나 뺀다 (기술은 하나, 늘 켜짐은 soulSlots 개: 다 찼으면 가장 먼저 낀 것을 뺀다). 낀 카드 아래쪽(markY)에는 mark.
 * 고른 영혼의 이름·설명·상태를 soulName·soulText·soulState 에 적는다 (없는 영혼은 unknown)
 */
const soulMenu = system(
  {
    actives: arr(ref("prefab")), passives: arr(ref("prefab")), card: ref("prefab"), icon: ref("prefab"), mark: ref("prefab"), cursor: ref("prefab"),
    x0: num(), y0: num(), gapX: num(), gapY: num(), fit: num(), toggle: ref("action"), left: ref("action"), right: ref("action"), up: ref("action"), down: ref("action"),
    unknown: str(), worn: str(), spare: str(), shadow: str(), markY: num(),
  },
  "영혼 화면: 카드·그림·커서를 놓고 방향으로 고르고 끼거나 뺀다 (영혼 씬에 둔다)",
  (ctx, p) => {
    const v = vars(ctx.game);
    const rows = [p.actives, p.passives];
    const at = (row: number, col: number) => ({ x: p.x0 + col * p.gapX, y: p.y0 + row * p.gapY });
    if (ctx.game.sceneTick === 0) {
      rows.forEach((names, row) =>
        names.forEach((name, col) => {
          ctx.spawn(p.card, { pos: at(row, col) });
          if (!soulSprite(ctx, name)) return;
          const icon = ctx.spawn(p.icon, { pos: at(row, col) });
          ctx.setField(icon, F.soul_icon.soul, name);
          if (!listHas(v[V.souls], name)) {
            ctx.setField(icon, F.look.tint, p.shadow);
            ctx.setField(icon, F.look.mix, 1);
          }
        }),
      );
      ctx.spawn(p.cursor, { pos: at(0, 0) });
    }
    dressSouls(ctx, C.soul_icon, F.soul_icon.soul, p.fit);
    // 고르기: 줄은 위아래, 칸은 좌우
    let row = v[V.soulPick] >= p.actives.length ? 1 : 0;
    let col = row ? v[V.soulPick] - p.actives.length : v[V.soulPick];
    if (ctx.pressed.has(p.left)) col -= 1;
    if (ctx.pressed.has(p.right)) col += 1;
    if (ctx.pressed.has(p.up)) row = 0;
    if (ctx.pressed.has(p.down)) row = 1;
    col = Math.max(0, Math.min(rows[row].length - 1, col)); // 빈 목록이면 0 (clamp 는 hi 인 -1)
    v[V.soulPick] = row ? p.actives.length + col : col;
    const name = rows[row][col], sd = soulOf(ctx, name), owned = listHas(v[V.souls], name);
    if (owned && sd && ctx.pressed.has(p.toggle)) {
      if (sd.active) v[V.soulActive] = v[V.soulActive] === name ? "" : name;
      else {
        const worn = listOf(v[V.soulPassive]);
        v[V.soulPassive] = listText(worn.includes(name) ? worn.filter((n) => n !== name) : [...worn, name].slice(-v[V.soulSlots]));
      }
    }
    for (const t of ctx.tables(C.soul_cursor)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) [c.x[r], c.y[r]] = [at(row, col).x, at(row, col).y];
    }
    for (const t of ctx.tables(C.soul_mark)) for (const id of t.ids) ctx.destroy(id);
    rows.forEach((names, rw) =>
      names.forEach((n, cl) => {
        if (v[V.soulActive] === n || listHas(v[V.soulPassive], n)) ctx.spawn(p.mark, { pos: { x: at(rw, cl).x, y: at(rw, cl).y + p.markY } });
      }),
    );
    const wearing = v[V.soulActive] === name || listHas(v[V.soulPassive], name);
    [v[V.soulName], v[V.soulText], v[V.soulState]] = owned && sd ? [sd.name, sd.text, wearing ? p.worn : p.spare] : [p.unknown, "", ""];
  },
);

/**
 * 게임 규칙: 칼날·던진 단검이 적을 베면(strike) 체력 -slash.dmg·blade.dmg (한 번 휘두름·한 자루에 한 번, 단검은 꽂히면 사라진다, 꿰뚫는 영혼 기술은 적마다 blade.rehit 틱에 한 번), 0 이면 poof·killEvent·가끔 heal·jade(푸른 보석, jadeChance 확률로 jadeRise px 위에)를 떨어뜨림
 * (악마면 dying, 보스 방의 보스를 쓰러뜨린 뒤의 일은 arenas).
 * 아래 찍기(hero.aim 3)로 베면 주인공이 bounce 로 튀어 오른다. 맞으면(hurt) 체력 -1·밀려남·대시 끊김, 숨 막힘(choke)은 체력 -1 만, 용암(burn)은 체력 -1 후 마지막에 선 땅으로. 체력 0 이면 쓰러져(fallen) deathTicks 뒤 마지막으로 쉰 제단의 판으로 (없으면 그 구역 입구에서 다시). 제단(rest)에 들어서면 체력을 채우고 slot 에 저장한다.
 * 해골 더미(crack)는 아래 찍기로만 부서지고 (아니면 bonesHint), 살점 막은 던진 단검(dagger 가 닿으면 pierce)으로만 열리고 (membraneOpen·openEvent, 칼로 베면 membraneHint), 안내 자리(hint)에 들어서면 hint.text 를 띄운다.
 * 단검을 던지면(toss) 주인공이 tossTicks 동안 던지는 그림.
 * 유물(pickup)은 능력을 주고 relic 씬을 올린다 (물밑 보물 더미는 푸른 보석 hoardJades 개), 문(travel)은 다음 구역으로, 악마가 무너지면(bossEvent) 기록을 남기고 ending 으로
 */
const rules = system(
  {
    poof: ref("prefab"), spark: ref("prefab"), fallen: ref("prefab"), heal: ref("prefab"), healChance: num(), deathTicks: num(), bannerTicks: num(),
    relic: ref("scene"), ending: ref("scene"), killEvent: emits(), bossEvent: ref("event"), veilHint: str(), staggerEvent: emits(), heavyStaggerEvent: emits(), scaldEvent: emits(), bounce: num(), bonesHint: str(), crackEvent: emits(),
    membraneHint: str(), tossTicks: num(), openEvent: emits(), soulOrb: ref("prefab"), soulChance: num(), soulRise: num(), soulMenuHint: str(), up: ref("action"), slot: num(), restText: str(), wakeText: str(), chipEvent: emits(), jade: ref("prefab"), jadeChance: num(), jadeRise: num(), hoardJades: num(), choke: ref("event"),
  },
  "베기·피해·용암·쓰러짐과 다시 시작·유물·문·보스 처치와 기록을 처리한다",
  (ctx, p) => {
    const v = vars(ctx.game);
    v[V.time] += 1;
    v[V.bannerT] += 1;
    if (v[V.bannerT] === p.bannerTicks) v[V.banner] = "";

    for (const e of ctx.events("strike")) {
      const l = ctx.locate(e.b), s = ctx.get(e.a);
      if (!l || !s) continue;
      const hp = numCol(l.t, F.foe.hp), hitBy = numCol(l.t, F.foe.hitBy), pierceCd = numCol(l.t, F.foe.pierceCd);
      if (!hp || !hitBy || !pierceCd || hp[l.row] <= 0) continue;
      // 꿰뚫는 것(blade.pierce: 혼령 방패·용의 불길)은 적마다 blade.rehit 틱에 한 번 (칼날·단검의 hitBy 와 따로 센다)
      const piercing = Number(s.components.blade?.pierce ?? 0) > 0;
      if (piercing ? pierceCd[l.row] > 0 : hitBy[l.row] === e.a) continue;
      if (piercing) pierceCd[l.row] = Number(s.components.blade?.rehit ?? 0);
      else hitBy[l.row] = e.a;
      const edge = s.components.slash ? Number(ctx.get(Number(s.components.slash.owner))?.components.hero?.edge ?? 0) : 0; // 불꽃 칼날 영혼 + 숨은 방의 칼날
      hp[l.row] -= Number(s.components.slash?.dmg ?? s.components.blade?.dmg ?? 1) + edge;
      ctx.setField(e.b, F.blink.ticks, 10);
      ctx.spawn(p.spark, { at: e.b });
      if (s.components.blade && !piercing) ctx.destroy(e.a);
      // 아래 찍기로 맞히면 주인공이 bounce 로 튀어 오르고 찍기가 끝난다 (다시 찍을 수 있다)
      const ownerId = Number(s.components.slash?.owner ?? 0), ol = ctx.locate(ownerId);
      const oAim = ol && numCol(ol.t, F.hero.aim), oAtk = ol && numCol(ol.t, F.hero.atk), oCd = ol && numCol(ol.t, F.hero.cd);
      if (ol && oAim && oAtk && oCd && oAim[ol.row] === 3) {
        [oAim[ol.row], oAtk[ol.row], oCd[ol.row]] = [0, 0, 0];
        dropSlashes(ctx, ownerId);
        core(ol.t).vy[ol.row] = -p.bounce;
      }
      if (hp[l.row] > 0) {
        // 살아남으면 벤 주인공(던진 것·영혼 기술은 그 자신)에게서 먼 쪽으로 밀려나며 멈칫 (knockback 이 받는다, 무거운 적은 덜. 쓰러지는 악마의 무너짐은 덮지 않는다)
        ctx.emit(Number(ctx.get(e.b)?.components.foe?.heavy) ? p.heavyStaggerEvent : p.staggerEvent, e.b, s.components.slash && ol ? ownerId : e.a);
        continue;
      }
      const foe = ctx.get(e.b);
      if (foe?.components.demon) {
        ctx.setFsm(e.b, "dying");
        continue;
      }
      ctx.spawn(p.poof, { at: e.b });
      if (ctx.rng.next() < p.healChance) ctx.spawn(p.heal, { at: e.b });
      if (foe && ctx.rng.next() < p.jadeChance) ctx.spawn(p.jade, { pos: { x: foe.pos.x, y: foe.pos.y - p.jadeRise } });
      if (foe) dropSoul(ctx, foe, p.soulOrb, p.soulChance, p.soulRise);
      ctx.emit(p.killEvent, e.b);
      ctx.destroy(e.b);
    }

    const h = heroAt(ctx);
    const down = (id: number) => {
      ctx.spawn(p.fallen, { at: id });
      ctx.destroy(id);
      v[V.hp] = 0;
    };
    for (const e of ctx.events("hurt")) {
      if (!ctx.alive(e.a)) continue;
      const src = ctx.get(e.b);
      if (src?.components.shot) ctx.destroy(e.b);
      v[V.hp] -= 1;
      ctx.setField(e.a, F.hero.atk, 0);
      ctx.setField(e.a, F.hero.queued, 0);
      ctx.setField(e.a, F.hero.aim, 0);
      ctx.setField(e.a, F.hero.combo, 0);
      dropSlashes(ctx, e.a);
      ctx.setField(e.a, F.dash.ticks, 0);
      if (v[V.hp] <= 0) down(e.a);
    }
    // 숨 막힘(choke): 밀려나지 않고 체력만 준다 (물길 문으로 되밀려 오가지 않게)
    for (const e of ctx.events(p.choke)) {
      if (!ctx.alive(e.a)) continue;
      v[V.hp] -= 1;
      if (v[V.hp] <= 0) down(e.a);
    }
    // 용암: 마지막에 선 땅으로 돌려놓고 용암 반대쪽으로 잠깐 밀어낸다 (깜박이는 동안은 다시 데지 않는다)
    const hb = h && ctx.get(h.id);
    const wading = !!hb && !!Number(hb.components.hero?.fins) && onlyWater(ctx, hb); // 인어 비늘 영혼: 닿은 위험 타일이 물뿐이면 데지 않는다
    const hl = h && !wading && ctx.alive(h.id) && ctx.events("burn").length ? ctx.locate(h.id) : undefined;
    if (h && hl && !numCol(hl.t, F.blink.ticks)?.[hl.row]) {
      const l = hl;
      const sx = numCol(l.t, F.hero.safeX), sy = numCol(l.t, F.hero.safeY);
      if (sx && sy) {
        const c = core(l.t), back = Math.sign(sx[l.row] - c.x[l.row]);
        if (back) c.facing[l.row] = -back; // 용암 쪽을 보게 해서 돌아온 땅 쪽으로 밀려나게
        [c.x[l.row], c.y[l.row], c.vx[l.row], c.vy[l.row]] = [sx[l.row], sy[l.row], 0, 0];
        ctx.setField(h.id, F.dash.ticks, 0);
        ctx.setField(h.id, F.blink.ticks, 50);
        ctx.emit(p.scaldEvent, h.id); // 바라보는 쪽(용암)의 반대로 밀려난다 (knockback)
      }
      v[V.hp] -= 1;
      if (v[V.hp] <= 0) down(h.id);
    }
    // 그림자 장막: 대시 중이 아니면 들어온 쪽으로 되밀고, 무엇이 필요한지 알려 준다
    for (const e of ctx.events("veil")) {
      const l = ctx.locate(e.a), veil = ctx.get(e.b);
      const dashing = l ? numCol(l.t, F.dash.ticks)?.[l.row] : 0;
      if (!l || !veil || dashing) continue;
      const c = core(l.t);
      const side = c.x[l.row] < veil.pos.x ? -1 : 1;
      c.x[l.row] = veil.pos.x + side * ((veil.collider?.w ?? 0) / 2 + 9);
      c.vx[l.row] = 0;
      if (v[V.banner] !== p.veilHint) {
        v[V.banner] = p.veilHint;
        v[V.bannerT] = 0;
      }
    }
    // 제단: 살아서 들어서면 체력을 채우고 이 판을 slot 에 저장한다 (같은 틱에 쓰러졌으면 저장하지 않는다). 불러온 판의 첫 틱에는 깨어났다고 알린다
    if (ctx.events("rest").length && v[V.hp] > 0 && heroAt(ctx)) {
      v[V.rested] = 1;
      v[V.hp] = v[V.maxHp];
      [v[V.banner], v[V.bannerT]] = [p.restText, 0];
      ctx.save(p.slot);
    }
    if (ctx.events("loaded").length) [v[V.banner], v[V.bannerT]] = [p.wakeText, 0];
    // 쓰러진 뒤 deathTicks 가 지나면 마지막으로 쉰 제단의 판으로 돌아간다 (그 뒤에 얻은 것은 잃는다. 쓰러진 횟수와 영혼은 save.vars 라 남는다).
    // 이번 판에서 아직 쉰 적이 없으면(vars.rested 0: 슬롯에 앞 판의 저장이 남아 있어도) 이 구역에 들어온 문에서 다시
    if (v[V.hp] <= 0 && !heroAt(ctx)) {
      v[V.downT] += 1;
      if (v[V.downT] >= p.deathTicks) {
        v[V.downT] = 0;
        v[V.deaths] += 1;
        if (v[V.rested] && ctx.game.saves[p.slot - 1]) ctx.load(p.slot);
        else ctx.goto(v[V.area]);
      }
    }

    // 해골 더미: 아래 찍기 칼날이면 부서지고, 다른 베기면 어떻게 부수는지 알려 준다
    for (const e of ctx.events("crack")) {
      if (!ctx.alive(e.b)) continue;
      const owner = Number(ctx.get(e.a)?.components.slash?.owner ?? 0);
      if (Number(ctx.get(owner)?.components.hero?.aim) === 3) {
        ctx.spawn(p.poof, { at: e.b });
        ctx.emit(p.crackEvent, e.b);
        ctx.destroy(e.b);
      } else [v[V.banner], v[V.bannerT]] = [p.bonesHint, 0];
    }
    // 금 간 벽: 칼로 베면 무너져 숨은 방(벽 그림 cover 로 덮여 있다)이 열리고, 다시 들어와도 열려 있다
    for (const e of ctx.events("chip")) {
      const wall = ctx.get(e.b);
      if (!wall || !ctx.alive(e.b)) continue;
      const at = wallCell(ctx, wall.pos.x, wall.pos.y);
      v[V.broken] = `${v[V.broken] || "|"}${v[V.area]}:${at}|`;
      ctx.spawn(p.poof, { at: e.b });
      ctx.emit(p.chipEvent, e.b);
      ctx.destroy(e.b);
      // 숨은 방을 덮고 있던 벽 그림(cover.wall 이 이 벽의 칸)도 걷는다
      for (const t of ctx.tables(C.cover)) {
        const w = fieldCol(t, F.cover.wall);
        if (w) for (let r = 0; r < t.ids.length; r++) if (w[r] === at) ctx.destroy(t.ids[r]);
      }
    }
    for (const e of ctx.events("hint")) [v[V.banner], v[V.bannerT]] = [String(ctx.get(e.b)?.components.hint?.text ?? ""), 0];
    // 살점 막: 던진 단검이 꿰뚫으면 터지고, 칼로 베면 어떻게 여는지 알려 준다
    for (const e of ctx.events("pierce")) {
      if (!ctx.alive(e.b) || !ctx.alive(e.a)) continue;
      v[V.membraneOpen] = 1;
      ctx.spawn(p.poof, { at: e.b });
      ctx.emit(p.openEvent, e.b);
      ctx.destroy(e.b);
      ctx.destroy(e.a);
    }
    for (const e of ctx.events("nick")) [v[V.banner], v[V.bannerT]] = [p.membraneHint, 0];
    for (const e of ctx.events("toss")) {
      // 던지는 그림: ↑ 를 누르고 있으면 위로, 숙였으면 숙여서
      ctx.setField(e.a, F.hero.toss, p.tossTicks);
      ctx.setField(e.a, F.hero.tossAim, ctx.input.has(p.up) ? 1 : Number(ctx.get(e.a)?.components.hero?.crouch ?? 0) ? 2 : 0);
    }

    for (const e of ctx.events("pickup")) {
      const it = ctx.get(e.b);
      if (!it) continue;
      const kind = Number(it.components.item?.kind ?? 0);
      ctx.destroy(e.b);
      if (kind === 9) {
        if (absorbSoul(ctx, String(it.components.soul_orb?.soul ?? ""), p.soulMenuHint)) ctx.push(p.relic);
        continue;
      }
      if (kind === 1) {
        v[V.hp] = Math.min(v[V.maxHp], v[V.hp] + 1);
        continue;
      }
      if (kind === 15) {
        v[V.jades] += 1;
        continue;
      }
      if (kind === 17) {
        v[V.hoardTaken] = 1;
        v[V.jades] += p.hoardJades;
        [v[V.relicName], v[V.relicText]] = ["물밑 보물 더미", `푸른 보석 ${p.hoardJades}개를 얻었다`];
        ctx.push(p.relic);
        continue;
      }
      if (kind === 2) {
        v[V.hasWing] = 1;
        ctx.setField(e.a, F.hero.wing, 1);
        [v[V.relicName], v[V.relicText]] = ["박쥐 날개", "공중에서 점프를 한 번 더 할 수 있다"];
      } else if (kind === 3) {
        v[V.hasDash] = 1;
        ctx.setField(e.a, F.hero.dash, 1);
        [v[V.relicName], v[V.relicText]] = ["그림자 망토", "{@relicDash}"];
      } else if (kind === 7) {
        v[V.hasDagger] = 1;
        ctx.setField(e.a, F.hero.knife, 1);
        [v[V.relicName], v[V.relicText]] = ["던지는 단검", "{@relicDagger}"];
      } else if (kind === 12 || kind === 13) {
        if (kind === 12) v[V.edgeForest] = 1;
        else v[V.edgeHall] = 1;
        [v[V.relicName], v[V.relicText]] = ["잊힌 칼날", "칼 피해가 1 늘었다"];
      } else if (kind === 10) {
        v[V.hasClaw] = 1;
        ctx.setField(e.a, F.hero.claw, 1);
        [v[V.relicName], v[V.relicText]] = ["갈고리 장갑", "공중에서 벽 쪽을 누르면 벽에 붙고, 점프로 벽을 차고 오른다"];
      } else {
        if (kind === 4) v[V.shardGate] = 1;
        if (kind === 5) v[V.shardCrypt] = 1;
        if (kind === 6) v[V.shardForest] = 1;
        if (kind === 8) v[V.shardCaverns] = 1;
        if (kind === 11) v[V.shardHall] = 1;
        if (kind === 14) v[V.shardDeep] = 1;
        if (kind === 16) v[V.shardWreck] = 1;
        v[V.maxHp] += 1;
        v[V.hp] = v[V.maxHp];
        [v[V.relicName], v[V.relicText]] = ["생명의 조각", "최대 체력이 1 늘었다"];
      }
      v[V.relics] = relicLine(ctx);
      ctx.push(p.relic);
    }
    for (const e of ctx.events("travel")) {
      const d = ctx.get(e.b)?.components.door;
      if (!d) continue;
      v[V.entry] = Number(d.entry);
      ctx.goto(String(d.to));
    }
    if (ctx.events(p.bossEvent).length) {
      v[V.timeText] = clock(v[V.time]);
      if (v[V.best] === 0 || v[V.time] < v[V.best]) [v[V.best], v[V.bestText]] = [v[V.time], v[V.timeText]];
      ctx.goto(p.ending);
    }
  },
);

/** 까마귀: 주인공이 sight 안에 오면 날아올라(crow_fly) flySpeed 로 주인공에게 달려든다 (베면 쓰러진다). 적 AI 처럼 knocked 앞에 둔다 */
const crows = system({ sight: num(), flySpeed: num() }, "까마귀: 주인공을 알아채면 날아올라 주인공에게 달려든다. knocked 앞에 둔다", (ctx, p) => {
  const h = heroAt(ctx);
  for (const t of ctx.tables(C.crow)) {
    const c = core(t);
    const awake = numCol(t, F.crow.awake);
    if (!awake) continue;
    for (let r = 0; r < t.ids.length; r++) {
      if (!h) {
        [c.vx[r], c.vy[r]] = [0, 0];
        continue;
      }
      const dx = h.x - c.x[r], dy = h.y - c.y[r];
      if (!awake[r]) {
        if (Math.abs(dx) > p.sight || Math.abs(dy) > p.sight) continue;
        awake[r] = 1;
        c.sprite[r] = "crow_fly";
        c.animStart[r] = ctx.game.sceneTick;
      }
      const mag = len(dx, dy) || 1;
      [c.vx[r], c.vy[r]] = [(dx / mag) * p.flySpeed, (dy / mag) * p.flySpeed];
      if (Math.abs(dx) > 2) c.facing[r] = sign(dx);
    }
  }
});

/** 지도 칸 이름 "구역:칸x,칸y" (칸 하나 = 타일 cellW×cellH) */
const cellKey = (scene: string, tx: number, ty: number, cellW: number, cellH: number) => `${scene}:${Math.floor(tx / cellW)},${Math.floor(ty / cellH)}`;

/** 지도 기록: 주인공이 선 칸(타일 cellW×cellH 묶음)을 vars.mapSeen 에 "|구역:x,y|" 로 더하고, 지금 칸을 vars.mapHere 에 적는다 */
const mapTrack = system({ cellW: num(), cellH: num() }, "주인공이 지나간 지도 칸과 지금 칸을 vars 에 적는다", (ctx, p) => {
  const h = heroAt(ctx);
  if (!h) return;
  const ts = ctx.def.tilemap?.tileSize ?? 32;
  const v = vars(ctx.game);
  const key = cellKey(ctx.game.scene ?? "", h.x / ts, h.y / ts, p.cellW, p.cellH);
  v[V.mapHere] = key;
  if (!v[V.mapSeen].includes(`|${key}|`)) v[V.mapSeen] = `${v[V.mapSeen] || "|"}${key}|`;
});

/**
 * 지도 화면 (메트로배니아식): 첫 틱에 지나간 칸(mapSeen)마다 room 을, 지금 칸에 here 를, 지나간 칸 안의 표시(marks: 문·아직 안 먹은 유물, 사냥개 영혼 soulNose 가 있으면 못 간 칸의 유물도)를 놓는다.
 * 구역 areas[구역] 은 지도 위 칸 자리 x·y. 칸 하나는 화면에서 cellPx×cellPy, 지도 왼쪽 위는 originX·originY.
 * links 는 구역 사이 통로 칸: area 의 칸을 하나라도 지나갔으면 link 를 놓는다. marks 의 var 가 참이면(먹었으면) 그 표시는 빼고, var 가 없으면 늘 놓는다
 */
const mapDraw = system(
  {
    cellW: num(), cellH: num(), cellPx: num(), cellPy: num(), originX: num(), originY: num(),
    areas: dict(obj({ x: num(), y: num() })),
    links: arr(obj({ x: num(), y: num(), area: str() })),
    marks: arr(obj({ area: str(), col: num(), row: num(), var: opt(ref("var")), prefab: ref("prefab") })),
    room: ref("prefab"), here: ref("prefab"), link: ref("prefab"),
  },
  "지도 화면을 연 첫 틱에 지나간 칸·지금 칸·통로·문과 남은 유물 표시를 놓는다 (지도 씬에 둔다)",
  (ctx, p) => {
    if (ctx.game.sceneTick !== 0) return;
    const v = vars(ctx.game);
    const seen = String(v[V.mapSeen]);
    const at = (area: string, cx: number, cy: number) => ({ x: p.originX + (p.areas[area].x + cx) * p.cellPx, y: p.originY + (p.areas[area].y + cy) * p.cellPy });
    for (const key of seen.split("|")) {
      const [area, xy] = key.split(":");
      if (!xy || !p.areas[area]) continue;
      const [cx, cy] = xy.split(",").map(Number);
      const c = at(area, cx + 0.5, cy + 0.5);
      ctx.spawn(p.room, { pos: c });
      if (key === v[V.mapHere]) ctx.spawn(p.here, { pos: c });
    }
    for (const l of p.links) if (seen.includes(`|${l.area}:`)) ctx.spawn(p.link, { pos: { x: p.originX + (l.x + 0.5) * p.cellPx, y: p.originY + (l.y + 0.5) * p.cellPy } });
    for (const m of p.marks) {
      const sniffed = !!m.var && !!v[V.soulNose]; // 사냥개 영혼: 못 간 칸의 남은 유물도 보인다
      if (!p.areas[m.area] || (m.var && ctx.game.vars[m.var]) || (!sniffed && !seen.includes(`|${cellKey(m.area, m.col, m.row, p.cellW, p.cellH)}|`))) continue;
      ctx.spawn(m.prefab, { pos: at(m.area, (m.col + 0.5) / p.cellW, (m.row + 0.5) / p.cellH) });
    }
  },
);

/**
 * 타이틀: 저장된 판이 있으면 이어하기 버튼(emit 이 resume)에 그 판의 구역 이름을 보이고 처음 포커스를 두며, 고르면 불러온다. 없으면 그 버튼을 치운다.
 * 새로 시작(fresh)은 save.vars 가 아닌 변수와 쓰러진 횟수를 game.json 처음 값으로 돌리고 start 씬으로 간다 (앞 판의 유물·조각이 남지 않게)
 */
const resume = system(
  { slot: num(), resume: ref("event", "이어하기 버튼의 emit"), fresh: ref("event", "새로 시작 버튼의 emit"), start: ref("scene") },
  "타이틀의 이어하기(저장된 판 불러오기)와 새로 시작(진행 변수 되돌리기)",
  (ctx, p) => {
    const v = vars(ctx.game);
    const saved = ctx.game.saves[p.slot - 1];
    for (const t of ctx.tables(C.button)) {
      const emit = fieldCol(t, F.button.emit);
      if (!emit) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (!saved && emit[r] === p.resume) ctx.destroy(t.ids[r]);
        else if (saved && ctx.game.sceneTick === 0) ctx.setField(t.ids[r], F.button.focused, emit[r] === p.resume);
      }
    }
    if (saved) v[V.saveInfo] = String(saved.areaName ?? "");
    if (saved && ctx.events(p.resume).length) ctx.load(p.slot);
    else if (ctx.events(p.fresh).length) {
      const kept = ctx.def.save?.vars ?? [];
      for (const [name, value] of Object.entries(ctx.def.vars)) if (!kept.includes(name)) ctx.game.vars[name] = value;
      v[V.deaths] = 0; // 쓰러진 횟수는 불러와도 남게 save.vars 에 있어서 새 판에서 따로 지운다
      ctx.goto(p.start);
    }
  },
);

/**
 * 마을 사람: up 을 새로 누를 때 땅에 선 주인공이 npc 와 겹쳐 있으면 talk 변수에 npc.who 를 적고 talk 씬을 올린다. npc 는 주인공 쪽을 본다
 */
const npcs = system({ up: ref("action"), talk: ref("scene") }, "마을 사람: 겹친 채 ↑ 를 누르면 말을 건다(talk 씬). 사람은 주인공을 본다", (ctx, p) => {
  const h = heroAt(ctx);
  const hb = h && ctx.get(h.id);
  if (!h || !hb) return;
  for (const t of ctx.tables(C.npc)) {
    const c = core(t);
    const who = fieldCol(t, F.npc.who);
    for (let r = 0; r < t.ids.length; r++) {
      c.facing[r] = sign(h.x - c.x[r]);
      const touching = Math.abs(h.x - c.x[r]) < (c.w[r] + hb.collider.w) / 2 && Math.abs(h.y - c.y[r]) < (c.h[r] + hb.collider.h) / 2;
      if (touching && hb.onGround && ctx.pressed.has(p.up)) {
        vars(ctx.game)[V.talk] = String(who?.[r] ?? "");
        ctx.push(p.talk);
        return;
      }
    }
  }
});

/**
 * 대화 (talk 씬): 첫 틱에 talk 가 guide 면 hints 중 until 변수가 아직 거짓인 첫 대사(다 참이면 lastHint), 아니면 lines[talk] 를 대화창에 건다.
 * buy(가게에서 샀다)가 나면 체력을 가득 채운다 (생명의 조각을 사면 늘어난 칸까지). 대사가 끝나면(end) 씬을 내린다. shop 뒤에 둔다
 */
const talk = system(
  {
    guide: str(), hints: arr(obj({ until: ref("numberVar"), say: entry("dialogues") })), lastHint: entry("dialogues"), lines: dict(entry("dialogues")),
    buy: ref("event"), end: ref("event"),
  },
  "대화: 길잡이(guide)는 진행에 맞는 힌트, 다른 사람은 lines 의 대사. 가게에서 사면 체력 가득. shop 뒤에 둔다",
  (ctx, p) => {
    const v = vars(ctx.game), g = ctx.game.vars;
    if (ctx.game.sceneTick === 0) {
      const who = v[V.talk];
      const line = who === p.guide ? (p.hints.find((h) => !g[h.until])?.say ?? p.lastHint) : p.lines[who];
      if (line) for (const t of ctx.tables(C.dialogue)) for (const id of t.ids) ctx.setField(id, F.dialogue.id, line), ctx.setField(id, F.dialogue.line, 0);
    }
    if (ctx.events(p.buy).length) v[V.hp] = v[V.maxHp];
    if (ctx.events(p.end).length) ctx.pop();
  },
);

/**
 * 헤엄: 물 타일(water 태그) 안이거나 물에 잠긴 구역(deepAreas)이면 물속이다. 인어 비늘 영혼(hero.fins)을 낀 주인공은 물속에서 lift px/s² 만큼 떠받쳐지고 가라앉는 속도가 sink px/s 를 넘지 않고,
 * 가로 속도는 speed 를 넘지 않으며, jump 를 새로 누를 때마다 stroke px/s 로 위로 헤엄친다 (머리가 물 밖인 수면에서는 leap px/s 로 뛰어오른다, 공중 점프 횟수는 다시 채워진다). strokeEvent.
 * 물에 잠긴 구역에서 비늘이 없으면 숨(breath 변수, 틱)이 breathTicks 에 닿을 때마다 choke(주인공) 를 내고 chokeText 를 띄운다 (피해는 rules). gravity·dash 뒤, knocked·moveAndCollide 앞에 둔다
 */
const swim = system(
  { jump: ref("action"), deepAreas: arr(str()), lift: num(), sink: num(), speed: num(), stroke: num(), leap: num(), breathTicks: num(), chokeText: str(), strokeEvent: emits(), choke: emits() },
  "물속에서 인어 비늘을 끼면 헤엄친다 (천천히 가라앉고 점프로 물을 차오른다). 잠긴 구역에서 비늘이 없으면 숨이 막힌다. gravity·dash 뒤에 둔다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const deep = p.deepAreas.includes(String(v[V.area]));
    const ts = ctx.def.tilemap?.tileSize ?? 32;
    for (const t of ctx.tables(C.hero)) {
      const c = core(t);
      const fins = numCol(t, F.hero.fins), air = numCol(t, F.jumper.air), climb = numCol(t, F.hero.climb);
      if (!fins || !air || !climb) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const id = t.ids[r];
        if (!ctx.alive(id) || climb[r] > 0) continue;
        const water = (y: number) => deep || !!tileAt(ctx.def, Math.floor(c.x[r] / ts), Math.floor(y / ts)).tags?.includes("water");
        const wet = water(c.y[r]) || water(c.y[r] + c.h[r] / 2 - 4); // 몸 가운데나 발이 물에 잠겼으면
        if (!deep) v[V.breath] = 0; // 잠긴 구역을 나가면 숨이 돌아온다
        if (!wet) continue;
        if (!fins[r]) {
          v[V.breath] = deep ? v[V.breath] + 1 : 0;
          if (v[V.breath] >= p.breathTicks) {
            v[V.breath] = 0;
            ctx.emit(p.choke, id);
            [v[V.banner], v[V.bannerT]] = [p.chokeText, 0];
          }
          continue;
        }
        v[V.breath] = 0;
        air[r] = 0;
        c.vy[r] = Math.min(c.vy[r] - p.lift * ctx.dt, p.sink);
        c.vx[r] = clamp(c.vx[r], -p.speed, p.speed);
        if (ctx.pressed.has(p.jump) && !c.onGround[r]) {
          c.vy[r] = water(c.y[r] - c.h[r] / 2 - 2) ? -p.stroke : -p.leap; // 머리가 물 밖이면(수면) 뭍으로 뛰어오른다
          ctx.emit(p.strokeEvent, id);
        }
      }
    }
  },
);

/**
 * 가라앉은 배 무덤의 적. 잠수 인어(diver): 처음 자리에서 bob px 일렁이다가 주인공이 sight 안에 보이면(사이에 벽이 없으면) speed 로 다가가고(chase),
 * lungeEvery 틱마다 lungeTicks 동안 lungeSpeed 로 달려든다(lunge). 주인공이 sight×2 밖으로 가면 처음 자리로 돌아간다. knocked 앞에 둔다
 */
const wreckFoes = system(
  { bob: num(), sight: num(), speed: num(), lungeEvery: num(), lungeTicks: num(), lungeSpeed: num() },
  "잠수 인어: 주인공을 보면 헤엄쳐 다가오다 가끔 달려든다. knocked 앞에 둔다",
  (ctx, p) => {
    const h = heroAt(ctx);
    eachFoe(ctx, C.diver, (c, r, id, st, tk, homeX, homeY) => {
      const dx = h ? h.x - c.x[r] : 1e9, dy = h ? h.y - c.y[r] : 1e9, d = len(dx, dy) || 1;
      if (h) c.facing[r] = sign(dx);
      if (st === "idle") {
        const [, s] = cosSin((tk * 3) % 360);
        [c.vx[r], c.vy[r]] = [(homeX - c.x[r]) * 2, (homeY + s * p.bob - c.y[r]) * 3];
        if (h && d < p.sight && clearLine(ctx, c.x[r], c.y[r], h.x, h.y)) ctx.setFsm(id, "chase");
        return;
      }
      if (d > p.sight * 2) return ctx.setFsm(id, "idle");
      const lunging = st === "lunge";
      const sp = lunging ? p.lungeSpeed : p.speed;
      [c.vx[r], c.vy[r]] = [(dx / d) * sp, (dy / d) * sp];
      if (lunging && tk >= p.lungeTicks) ctx.setFsm(id, "chase");
      if (!lunging && tk >= p.lungeEvery) ctx.setFsm(id, "lunge");
    });
  },
);

/**
 * 탐사율: counts 의 변수(유물·조각·칼날·쓰러뜨린 보스·보물·가게 물건) 중 참인 것과 이번 판에 거둔 영혼(runSouls, soul 컴포넌트가 있는 프리팹 수 중. souls 는 판을 넘어 남는다)을 세어 percent 에 0~100 으로 적는다.
 * bossEvent(마지막 보스가 쓰러짐)가 나면 percent 가 at 이상인 endings 중 마지막 것의 title·text 를 endTitle·endText 에 적는다 (엔딩 화면이 보여 준다). rules 앞에 둔다 (rules 가 그 틱에 엔딩으로 넘어간다)
 */
const progress = system(
  { counts: arr(ref("var")), percent: ref("numberVar"), bossEvent: ref("event"), endings: arr(obj({ at: num(), title: str(), text: str() })), endTitle: ref("var"), endText: ref("var") },
  "유물·조각·보스·영혼을 모은 비율(탐사율)을 적고, 마지막 보스가 쓰러지면 탐사율에 맞는 엔딩 글을 고른다. rules 앞에 둔다",
  (ctx, p) => {
    const g = ctx.game.vars, v = vars(ctx.game);
    const kinds = Object.keys(ctx.def.prefabs ?? {}).filter((n) => soulOf(ctx, n));
    const got = p.counts.filter((n) => !!g[n]).length + kinds.filter((n) => listHas(v[V.runSouls], n)).length;
    g[p.percent] = Math.floor((100 * got) / (p.counts.length + kinds.length));
    if (!ctx.events(p.bossEvent).length) return;
    const end = p.endings.filter((e) => Number(g[p.percent]) >= e.at).pop();
    if (end) [g[p.endTitle], g[p.endText]] = [end.title, end.text];
  },
);

/** 엔딩 화면: 첫 틱에 percent(탐사율)가 at 이상인 cast 의 사람(prefab)을 x·y 에 세운다 (엔딩 씬에 둔다) */
const endingCast = system(
  { percent: ref("numberVar"), cast: arr(obj({ at: num(), prefab: ref("prefab"), x: num(), y: num() })) },
  "엔딩 화면 첫 틱에 탐사율에 맞춰 마을 사람들을 세운다 (엔딩 씬에 둔다)",
  (ctx, p) => {
    if (ctx.game.sceneTick !== 0) return;
    for (const c of p.cast) if (Number(ctx.game.vars[p.percent]) >= c.at) ctx.spawn(c.prefab, { pos: { x: c.x, y: c.y } });
  },
);

export const systems: SystemRegistry = { resume, arrive, mapTrack, mapDraw, heroAct, swordFollow, pose, foes, forestFoes, crows, cavernFoes, wreckFoes, swim, ogreAI, lampAI, demonAI, blades, rules, progress, endingCast, arenas, souls, soulMenu, npcs, talk };
