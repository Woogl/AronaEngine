// Barrage 전용 시스템: 보스 좌우 흔들기·보스 위치 표지·정밀 이동(느리게·판정 점 보이기)·음악 켜고 끄기·게임 규칙(2번 플레이어 끼어들기·보스 피해·스치기·단계 전환·격파·피격). 수치는 전부 game.json 파라미터.
import { core } from "../../engine/sim/ecs.ts";
import { cosSin } from "../../engine/sim/math.ts";
import { dict, emits, num, pair, ref, stageOf, str, system, tags } from "../../engine/sim/params.ts";
import type { Ctx, SystemRegistry } from "../../engine/sim/types.ts";
import { C, E, F, P, playerVars, V, vars } from "./components.gen.ts";

/** 보스 좌우 흔들기: x = 월드 가운데 + amplitude·sin(2π·sceneTick/periodTicks) */
const sway = system({ tag: ref("component"), amplitude: num(), periodTicks: num() }, "tag 엔티티를 월드 가운데 기준 좌우로 amplitude 만큼 periodTicks 틱 주기로 흔든다", (ctx, p) => {
  const cx = ctx.def.world.width / 2 + p.amplitude * cosSin((360 * (ctx.game.sceneTick % p.periodTicks)) / p.periodTicks)[1];
  for (const t of ctx.tables(p.tag)) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) c.x[r] = cx;
  }
});

/** 보스 위치 표지: tag 엔티티의 x 를 target 첫 엔티티의 x 로 맞춘다 (화면 아래 가장자리에서 보스가 어디 있는지 보여 준다). target 이 없으면(격파) tag 엔티티를 지운다 */
const trackX = system({ tag: ref("component"), target: ref("component") }, "tag 엔티티 x = target 첫 엔티티 x (followParent 앞). target 이 없으면 tag 엔티티 삭제", (ctx, p) => {
  const from = ctx.tables(p.target).find((t) => t.ids.length > 0);
  for (const t of ctx.tables(p.tag)) {
    if (!from) {
      for (const id of t.ids) ctx.destroy(id);
      continue;
    }
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) c.x[r] = core(from).x[0];
  }
});

/** 엔티티가 속한 플레이어 번호: 쏜 사람(owner), 조종하는 사람(pawn), 없으면 부모(판정 점·스치기 원의 기체)의 pawn */
const pawnOf = (ctx: Ctx, id: number): number | undefined => {
  const e = ctx.get(id);
  const own = e?.components[C.owner]?.player ?? e?.components.pawn?.player ?? ctx.get(Number(e?.components.parent?.id ?? 0))?.components.pawn?.player;
  return typeof own === "number" ? own : undefined;
};

/** 정밀 이동: 조종하는 플레이어가 action 을 누르는 동안 tag 속도에 factor 를 곱하고, 그 기체의 dot 엔티티(판정 점)를 보이게 한다 */
const preciseMove = system(
  { tag: tags(), action: ref("action"), factor: num(), dot: ref("component") },
  "조종하는 플레이어(pawn)가 action 을 누르는 동안 tag 엔티티 속도 ×factor (이동 시스템들 뒤, move 앞). 그 엔티티의 자식 dot 의 look.alpha 를 누르면 1, 아니면 0",
  (ctx, p) => {
    const on = (id: number) => ctx.player(pawnOf(ctx, id) ?? 1).input.has(p.action);
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) if (on(t.ids[r])) (c.vx[r] *= p.factor), (c.vy[r] *= p.factor);
    }
    for (const t of ctx.tables(p.dot)) for (const id of t.ids) ctx.setField(id, F.look.alpha, on(id) ? 1 : 0);
  },
  { stages: stageOf("steer") },
);

/** 온라인 방 열기: 타이틀에서 action 을 새로 누르면 event 를 낸다 (game.json online 이 그 이벤트로 방 화면을 띄운다) */
const invite = system({ action: ref("action"), event: emits() }, "action 을 새로 누르면 event 발생", (ctx, p) => {
  if (ctx.pressed.has(p.action)) ctx.emit(p.event);
});

/** 소리 켜고 끄기: action 을 새로 누르면 var(소리 크기 0~100, game.json musicVolume·sfxVolume 이 가리키는 변수)를 0 ↔ on 으로 바꾼다 */
const soundToggle = system({ action: ref("action"), var: ref("numberVar"), on: num() }, "action 을 새로 누르면 var 가 0 보다 크면 0, 아니면 on", (ctx, p) => {
  if (!ctx.pressed.has(p.action)) return;
  const v = ctx.game.vars;
  v[p.var] = Number(v[p.var]) > 0 ? 0 : p.on;
});

/**
 * 규칙: 1번은 처음부터, 2번은 join 액션을 누르면 끼어든다 (플레이어마다 목숨·점수). 플레이어 탄이 보스에 맞으면(strike, a=탄) 탄 삭제·damage(둘이 쏘면 한 발의 피해는 반)·쏜 플레이어와 팀 score 증가. 적 탄이 스치면(graze, a=스치기 원, b=탄) 탄마다 한 번 점수.
 * 보스 단계가 올라가면 적 탄을 모두 지우고 단계 이름을 띄운다. 피해가 winDamage 에 닿으면 보스를 잔해로 바꾸고 defeatTicks 동안 폭발한 뒤 승리.
 * 기체가 탄에 맞으면(hurt 모듈이 낸 hurt, 무적은 모듈) 그 플레이어의 목숨이 줄고 (없으면 기체가 터진다), 화면의 적 탄을 모두 지워 숨 돌릴 틈을 준다. best 는 score 의 최댓값. 끼어든 플레이어 모두 목숨이 없으면 패배.
 */
const rules = system(
  {
    lives: num(), join: ref("action"), second: ref("prefab"), secondAt: pair(num()), hint: ref("component"), tally: ref("prefab"), downEvent: emits(),
    strikeDamage: num(), strikeScore: num(), grazeScore: num(), winDamage: num(),
    phaseNames: dict(str()), banner: ref("prefab"), wreck: ref("prefab"), defeatTicks: num(), blastEvery: num(),
    blastEvent: emits(), defeatEvent: emits(),
  },
  "씬 첫 틱: 1번 플레이어 lives·joined / 2번이 join 을 새로 누르면: lives·joined·secondAt 에 second 생성·hint 엔티티 삭제·그 자리에 tally / strike: 탄 삭제·damage+strikeDamage/살아 있는 기체 수·score 와 쏜 플레이어(owner) score +strikeScore / graze(b=적 탄): 처음 스친 탄이면 graze 와 그 플레이어 graze +1·score 둘 다 +grazeScore / fsm(a=보스): 적 탄 전부 삭제·banner 에 phaseNames[새 상태] (없으면 글자 없이) / " +
    "hurt(a=기체): 그 플레이어 lives-1 (0 이면 기체 삭제·downEvent)·적 탄 전부 삭제 / damage 가 winDamage 이상이면 damage=winDamage·보스 → wreck(blink 는 defeatTicks)·탄 삭제·defeatEvent, blastEvery 틱마다 blastEvent(a=잔해), defeatTicks 뒤 승리 / 끼어든 플레이어 모두 목숨이 없으면 패배. bossHp = winDamage - damage, bossMax = winDamage (HUD 막대)",
  (ctx, p) => {
    const v = vars(ctx.game);
    const one = playerVars(ctx.game, 1), two = playerVars(ctx.game, 2);
    const clearBullets = () => {
      for (const t of ctx.tables(C.bullet)) for (const id of t.ids) ctx.destroy(id);
    };
    const bannerText = (text: string) => {
      const n = ctx.spawn(p.banner, { pos: { x: ctx.def.world.width / 2, y: ctx.def.world.height / 2 } });
      ctx.setField(n, F.label.text, text);
    };
    if (ctx.game.sceneTick === 0) (one[P.lives] = p.lives), (one[P.joined] = true);
    // 끼어들기: 2번이 join 을 누르면 기체가 생기고, 안내 글 자리에 2번 점수가 뜬다
    if (!two[P.joined] && v[V.defeat] === 0 && ctx.player(2).pressed.has(p.join)) {
      two[P.lives] = p.lives;
      two[P.joined] = true;
      ctx.spawn(p.second, { pos: { x: p.secondAt[0], y: p.secondAt[1] } });
      for (const t of ctx.tables(p.hint))
        for (const id of t.ids) {
          ctx.spawn(p.tally, { at: id });
          ctx.destroy(id);
        }
    }
    // 맞은 틱에는 스치기를 세지 않는다 (hurt 모듈이 기체마다 한 틱에 한 번만 낸다)
    const hurts = ctx.events(E.hurt);
    for (const ev of hurts) {
      const who = playerVars(ctx.game, pawnOf(ctx, ev.a) ?? 1);
      who[P.lives] -= 1;
      if (who[P.lives] > 0 || !ctx.alive(ev.a)) continue;
      ctx.emit(p.downEvent, ev.a);
      ctx.destroy(ev.a);
    }
    const hit = hurts.length > 0;
    const ships = Math.max(1, ctx.rows(C.player).filter(({ t, row }) => ctx.alive(t.ids[row])).length); // 둘이 쏘면 한 발의 피해는 반 (보스가 버티는 시간은 그대로)
    for (const ev of ctx.events(E.strike, E.graze, E.fsm)) {
      if (ev.type === E.strike && ctx.alive(ev.a) && v[V.defeat] === 0) {
        playerVars(ctx.game, pawnOf(ctx, ev.a) ?? 1)[P.score] += p.strikeScore;
        ctx.destroy(ev.a);
        v[V.damage] += p.strikeDamage / ships;
        v[V.score] += p.strikeScore;
      } else if (ev.type === E.graze && !hit && ctx.get(ev.b)?.components.bullet?.grazed === 0) {
        const who = playerVars(ctx.game, pawnOf(ctx, ev.a) ?? 1);
        ctx.setField(ev.b, F.bullet.grazed, 1);
        who[P.graze] += 1;
        who[P.score] += p.grazeScore;
        v[V.graze] += 1;
        v[V.score] += p.grazeScore;
      } else if (ev.type === E.fsm && ctx.get(ev.a)?.components.boss) {
        // 보스 단계가 바뀌면(phases 모듈의 setFsm) 탄을 지우고 단계 이름을 띄운다
        clearBullets();
        const name = p.phaseNames[String(ctx.get(ev.a)?.components.fsm?.state)];
        if (name) bannerText(name);
      }
    }
    if (hit) clearBullets();

    v[V.best] = Math.max(v[V.best], v[V.score]);
    v[V.damage] = Math.min(v[V.damage], p.winDamage);
    v[V.bossHp] = p.winDamage - v[V.damage];
    v[V.bossMax] = p.winDamage;
    if ([one, two].every((w) => !w[P.joined] || w[P.lives] <= 0)) return void (ctx.game.status = "lost");

    // 격파: 보스를 잔해로 바꾸고 잠시 폭발한 뒤 승리
    if (v[V.defeat] === 0 && v[V.damage] >= p.winDamage) {
      for (const t of ctx.tables(C.boss))
        for (let r = 0; r < t.ids.length; r++) {
          const c = core(t), id = t.ids[r];
          ctx.emit(p.defeatEvent, id);
          ctx.setField(ctx.spawn(p.wreck, { pos: { x: c.x[r], y: c.y[r] } }), F.blink.ticks, p.defeatTicks);
          ctx.destroy(id);
        }
      clearBullets();
      v[V.defeat] = 1;
    } else if (v[V.defeat] > 0) {
      v[V.defeat] += 1;
      if (v[V.defeat] % p.blastEvery === 0) for (const t of ctx.tables(C.wreck)) for (const id of t.ids) ctx.emit(p.blastEvent, id);
      if (v[V.defeat] >= p.defeatTicks) ctx.game.status = "won";
    }
  },
);

export const systems: SystemRegistry = { sway, trackX, preciseMove, invite, soundToggle, rules };
