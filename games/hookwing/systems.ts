// Hookwing 전용 시스템 (게임 규칙): 달리기·뛰기·벽 타기·줄 걸기 조종, 활공(날개), 지붕 배달·보석·시간, 줄·날개·조준점 그리기, 길 안내 화살표, 타이틀 카메라 돌리기, 하루의 흐름(낮밤 시계·가로등).
import { core, fieldCol, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { angleOf, clamp, cosSin, len, wrapAngle } from "../../engine/sim/math.ts";
import { arr, emits, num, obj, ref, str, system, tags } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { F, V, vars } from "./components.gen.ts";

type Pt = { x: number; y: number; z: number };
const dist = (a: Pt, b: Pt) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y) + (a.z - b.z) * (a.z - b.z));
const flat = (a: { x: number; y: number }, b: { x: number; y: number }) => len(a.x - b.x, a.y - b.y);
/** 발 자리 (x, y, 발 높이) */
const feet = (t: SystemTable, r: number): Pt => ({ x: core(t).x[r], y: core(t).y[r], z: numCol(t, F.height.z)?.[r] ?? 0 });
/** 상자 하나 (바닥 사각형 × 높이 구간) */
type Box = { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number };
const boxOf = (t: SystemTable, r: number): Box => {
  const c = core(t), z = numCol(t, F.height.z)?.[r] ?? 0;
  return { x0: c.x[r] - c.w[r] / 2, x1: c.x[r] + c.w[r] / 2, y0: c.y[r] - c.h[r] / 2, y1: c.y[r] + c.h[r] / 2, z0: z, z1: z + (numCol(t, F.height.tall)?.[r] ?? 0) };
};

/** 바닥 평면에서 카메라가 보는 쪽(yaw 도) 기준 입력 방향 (길이 0~1). 스틱이 있으면 스틱, 없으면 방향키 */
function wish(ctx: Parameters<Parameters<typeof system>[2]>[0], p: { left: string; right: string; up: string; down: string }, yaw: number) {
  const s = ctx.stick;
  let ix = s ? s.x : (ctx.input.has(p.right) ? 1 : 0) - (ctx.input.has(p.left) ? 1 : 0);
  let iy = s ? -s.y : (ctx.input.has(p.up) ? 1 : 0) - (ctx.input.has(p.down) ? 1 : 0);
  const mag = len(ix, iy);
  if (mag > 1) (ix /= mag), (iy /= mag);
  const [fx, fy] = cosSin(yaw); // 앞
  const [rx, ry] = [-fy, fx]; // 오른쪽 (위에서 보아 시계 방향 90도)
  return { x: fx * iy + rx * ix, y: fy * iy + ry * ix, n: Math.min(1, mag) };
}

const courier = system(
  {
    tag: tags(), anchors: ref("component"), walls: ref("component"), yaw: ref("numberVar"), left: ref("action"), right: ref("action"), up: ref("action"), down: ref("action"), line: ref("action"),
    run: num(), accel: num(), airAccel: num(), glideTurn: num(), glideMin: num(), swingAccel: num(), top: num(), jump: num(), lineDelay: num(), minTall: num(), ahead: num(), rise: num(), minRise: num(), minLen: num(), maxLen: num(), reel: num(), minRope: num(), fling: num(), climb: num(), reach: num(), letGo: num(), fore: num(), back: num(), dead: num(), push: num(), still: num(), meter: num(),
    hook: emits(),
  },
  "배달부 조종: 방향 입력은 카메라(yaw 변수)가 보는 쪽 기준. 땅·지붕에서는 run 속력으로 달리고 (초당 accel 비율로 따라붙는다) line 을 누르면 jump 로 뛴다. 공중에서 line 을 누르고 있으면 (뛴 뒤 lineDelay 틱부터) 입력 쪽(없으면 가는 쪽) ahead·위 rise 에 가장 가까운 anchors 상자(높이 minTall 넘는 건물)의 면에 줄(tether)을 건다: 고정점이 몸 위끝보다 minRise 넘게 높고 거리 minLen~maxLen 이고 앞쪽(줄 길이의 fore 비율 넘게)일 때만. 매달린 동안 줄을 초당 reel 씩 minRope 까지 줄이고 입력 쪽으로 swingAccel 로 민다. line 을 떼거나 고정점 letGo 아래까지 올라가면 줄을 풀고 위로 fling 만큼 튀어 오른다. 줄 없이 떨어지고 발밑(땅·walls 윗면)에서 glideMin 넘게 떠 있으면 날개(glide)를 편다 (활공 중 입력은 가는 쪽을 초당 glideTurn 비율로 튼다, 가는 쪽과 내적이 -back 보다 작게 뒤로 당기면 늦춘다). 그 밖의 공중 입력은 airAccel, 가로 속력은 top 까지. walls 상자(건물·차·나무)를 향해 push 넘게 밀면 (몸 옆 reach 안에 벽) climb 속력으로 기어오른다. courier.aim·ax·ay·az 에 지금 걸 수 있는 고정점, courier.pose 에 그림 상태 (idle·run·jump·fall·swing·glide·climb). 입력은 dead 넘어야, 가는 쪽은 still 속력 넘어야 친다. speed 변수 = km/h (meter px = 1 m).  줄을 걸면 hook(a=몸)",
  (ctx, p) => {
    const dt = ctx.dt, v = vars(ctx.game), held = ctx.input.has(p.line), pressed = ctx.pressed.has(p.line);
    const walls = ctx.rows(p.walls).map(({ t, row }) => boxOf(t, row)), blocks = ctx.rows(p.anchors).map(({ t, row }) => boxOf(t, row)).filter((b) => b.z1 - b.z0 > p.minTall);
    for (const t of ctx.tables(p.tag)) {
      const c = core(t), zs = numCol(t, F.height.z), vzs = numCol(t, F.height.vz), talls = numCol(t, F.height.tall), angle = numCol(t, F.look.angle);
      const on = fieldCol(t, F.tether.on), tx = numCol(t, F.tether.x), ty = numCol(t, F.tether.y), tz = numCol(t, F.tether.z), tl = numCol(t, F.tether.length);
      const gl = fieldCol(t, F.courier.glide), pose = fieldCol(t, F.courier.pose), air = numCol(t, F.courier.air), climbing = fieldCol(t, F.courier.climb);
      const aim = fieldCol(t, F.courier.aim), ax = numCol(t, F.courier.ax), ay = numCol(t, F.courier.ay), az = numCol(t, F.courier.az);
      if (!zs || !vzs || !talls || !angle || !on || !tx || !ty || !tz || !tl || !gl || !pose || !air || !climbing || !aim || !ax || !ay || !az) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const id = t.ids[r], ground = !!c.onGround[r], top = zs[r] + talls[r];
        const w = wish(ctx, p, Number(ctx.game.vars[p.yaw]));
        air[r] = ground ? 0 : air[r] + 1;
        // 줄을 걸 쪽: 입력이 있으면 그쪽, 없으면 가로로 움직이는 쪽, 멈춰 있으면 보는 쪽
        const h = len(c.vx[r], c.vy[r]);
        const [fx, fy] = w.n > p.dead ? [w.x / w.n, w.y / w.n] : h > p.still ? [c.vx[r] / h, c.vy[r] / h] : cosSin(angle[r]);
        // 걸 수 있는 고정점: 앞 ahead·위 rise 의 점에 가장 가까운 건물 면의 점
        const want = { x: c.x[r] + fx * p.ahead, y: c.y[r] + fy * p.ahead, z: top + p.rise };
        let best: Pt | undefined, score = Infinity;
        if (!on[r])
          for (const b of blocks) {
            const q = { x: clamp(want.x, b.x0, b.x1), y: clamp(want.y, b.y0, b.y1), z: clamp(want.z, b.z0, b.z1) };
            const len = dist(q, { x: c.x[r], y: c.y[r], z: top }), s = dist(q, want);
            const fore = (q.x - c.x[r]) * fx + (q.y - c.y[r]) * fy; // 앞쪽으로 얼마나 (뒤·옆으로 당기는 줄은 걸지 않는다)
            if (q.z - top > p.minRise && len >= p.minLen && len <= p.maxLen && fore > len * p.fore && s < score) [best, score] = [q, s];
          }
        aim[r] = !!best;
        if (best) [ax[r], ay[r], az[r]] = [best.x, best.y, best.z];
        if (ground) {
          if (on[r]) on[r] = false;
          // 달리기: 입력 쪽 run 속력으로 따라붙는다
          const k = Math.min(1, p.accel * dt);
          c.vx[r] += (w.x * p.run - c.vx[r]) * k;
          c.vy[r] += (w.y * p.run - c.vy[r]) * k;
          if (pressed) vzs[r] = p.jump;
        } else if (on[r]) {
          // 매달려 흔들리기: 줄을 감고, 입력 쪽으로 민다. 떼거나 고정점보다 높이 오르면 놓으며 튀어 오른다
          tl[r] = Math.max(p.minRope, tl[r] - p.reel * dt);
          c.vx[r] += w.x * p.swingAccel * dt;
          c.vy[r] += w.y * p.swingAccel * dt;
          if (!held || top > tz[r] - p.letGo) {
            on[r] = false;
            vzs[r] = Math.max(vzs[r], 0) + p.fling;
          }
        } else {
          if (gl[r] && h > 1 && w.n > p.dead) {
            // 활공 중에는 속력은 그대로 두고 가는 쪽을 입력 쪽으로 튼다 (뒤로 당기면 늦춘다)
            const ux = w.x / w.n, uy = w.y / w.n, back = (c.vx[r] * ux + c.vy[r] * uy) / h < -p.back;
            const k = Math.min(1, p.glideTurn * dt), nx = c.vx[r] / h + ux * k, ny = c.vy[r] / h + uy * k, nl = len(nx, ny) || 1;
            const speed = back ? Math.max(0, h - p.airAccel * dt) : h;
            if (!back) [c.vx[r], c.vy[r]] = [(nx / nl) * speed, (ny / nl) * speed];
            else [c.vx[r], c.vy[r]] = [(c.vx[r] / h) * speed, (c.vy[r] / h) * speed];
          } else {
            c.vx[r] += w.x * p.airAccel * dt;
            c.vy[r] += w.y * p.airAccel * dt;
          }
          if (held && best && (air[r] >= p.lineDelay || pressed)) {
            on[r] = true;
            [tx[r], ty[r], tz[r], tl[r]] = [best.x, best.y, best.z, dist(best, { x: c.x[r], y: c.y[r], z: top })];
            aim[r] = false;
            ctx.emit(p.hook, id);
          }
        }
        // 벽 타기: 입력 쪽 몸 옆 reach 안에 건물 벽이 있고 아직 그 지붕보다 낮으면 기어오른다
        // 몸 상자를 입력 쪽으로 reach 만큼 옮겨 벽에 닿는지 본다 (두 건물 사이 틈에 낀 몸도 벽을 찾는다)
        const hx = c.w[r] / 2, hy = c.h[r] / 2, px = c.x[r] + w.x * p.reach, py = c.y[r] + w.y * p.reach;
        climbing[r] = !on[r] && w.n > p.push && walls.some((b) => px + hx > b.x0 && px - hx < b.x1 && py + hy > b.y0 && py - hy < b.y1 && zs[r] < b.z1 && top > b.z0);
        if (climbing[r]) vzs[r] = Math.max(vzs[r], p.climb);
        // 가로 속력 한도
        const hs = len(c.vx[r], c.vy[r]);
        if (hs > p.top) (c.vx[r] *= p.top / hs), (c.vy[r] *= p.top / hs);
        // 날개: 떨어지는 중이고 발밑(땅·지붕)에서 glideMin 넘게 떠 있을 때만 (낮은 턱·벽 꼭대기에서는 그냥 내려선다)
        const below = walls.reduce((f, b) => (c.x[r] > b.x0 && c.x[r] < b.x1 && c.y[r] > b.y0 && c.y[r] < b.y1 && b.z1 <= zs[r] + 1 ? Math.max(f, b.z1) : f), 0);
        gl[r] = !ground && !on[r] && !climbing[r] && vzs[r] < 0 && zs[r] - below > p.glideMin;
        // 보는 쪽 (카메라가 따라온다): 입력이 있으면 입력 쪽, 땅·활공 중에는 가는 쪽. 줄에 매달려 오가는 동안은 그대로 (카메라가 흔들리지 않게)
        if (w.n > p.dead) angle[r] = angleOf(w.x, w.y);
        else if (!on[r] && hs > p.still) angle[r] = angleOf(c.vx[r], c.vy[r]);
        pose[r] = climbing[r] ? "climb" : ground ? (hs > p.still ? "run" : "idle") : on[r] ? "swing" : gl[r] ? "glide" : vzs[r] > 0 ? "jump" : "fall";
        v[V.speed] = Math.round((len(hs, vzs[r]) / p.meter) * 3.6) // m/s → km/h;
      }
    }
  },
);

const deliver = system(
  {
    tag: ref("component"), roofs: ref("component"), drops: ref("component"), drop: ref("prefab"), gems: ref("component"),
    tripMin: num(), tripMax: num(), radius: num(), gemRadius: num(), pace: num(), bonus: num(), gemBonus: num(),
    places: arr(obj({ name: str(), x: num(), y: num() })), delivered: emits(), gem: emits(), win: emits(), lose: emits(),
  },
  "지붕 배달: 배달할 곳(drops)이 없으면 tag 배달부에서 tripMin~tripMax 떨어진 roofs 자리 하나(그 높이)에 drop 을 세우고 (맞는 거리가 없으면 가장 먼 자리), 남은 시간 + 거리 ÷ pace 초, target 변수 = 가장 가까운 places 이름. 배달부 몸 가운데가 drop 에서 radius 안에 들면 parcels+1, 남은 시간 + bonus 초, drop 을 지우고 delivered(a=배달부). parcels 가 quota 가 되면 남은 초로 best 를 고치고 승리(win). gems 보석에 gemRadius 안으로 닿으면 지우고 gems+1, 남은 시간 + gemBonus 초, gem(a=보석). 남은 시간(ticksLeft, 화면은 seconds)이 다 되면 패배(lose)",
  (ctx, p) => {
    const v = vars(ctx.game), rate = ctx.def.tickRate;
    const me = ctx.rows(p.tag)[0];
    if (!me) return;
    const at = feet(me.t, me.row), body = { ...at, z: at.z + (numCol(me.t, F.height.tall)?.[me.row] ?? 0) / 2 };
    const id = me.t.ids[me.row];
    let drops = ctx.rows(p.drops).filter(({ t, row }) => ctx.alive(t.ids[row]));
    for (const { t, row } of drops) {
      if (dist(feet(t, row), body) >= p.radius) continue;
      v[V.parcels] += 1;
      v[V.ticksLeft] += p.bonus * rate;
      ctx.destroy(t.ids[row]);
      ctx.emit(p.delivered, id);
    }
    if (v[V.parcels] >= v[V.quota]) {
      v[V.best] = Math.max(v[V.best], v[V.seconds]);
      ctx.emit(p.win, id);
      ctx.game.status = "won";
      return;
    }
    drops = drops.filter(({ t, row }) => ctx.alive(t.ids[row]));
    if (!drops.length) {
      const roofs = ctx.rows(p.roofs).map(({ t, row }) => feet(t, row));
      const far = (s: Pt) => flat(s, at);
      const fit = roofs.filter((s) => far(s) >= p.tripMin && far(s) <= p.tripMax);
      const to = fit.length ? fit[ctx.rng.int(0, fit.length - 1)] : roofs.reduce<Pt | undefined>((a, b) => (!a || far(b) > far(a) ? b : a), undefined);
      if (to) {
        ctx.setField(ctx.spawn(p.drop, { pos: { x: to.x, y: to.y } }), F.height.z, to.z);
        const place = p.places.reduce((a, b) => (flat(b, to) < flat(a, to) ? b : a), p.places[0]);
        v[V.target] = place?.name ?? "";
        v[V.ticksLeft] += Math.round((far(to) / p.pace) * rate);
      }
    }
    for (const { t, row } of ctx.rows(p.gems)) {
      if (!ctx.alive(t.ids[row]) || dist(feet(t, row), body) >= p.gemRadius) continue;
      v[V.gems] += 1;
      v[V.ticksLeft] += p.gemBonus * rate;
      ctx.destroy(t.ids[row]);
      ctx.emit(p.gem, t.ids[row]);
    }
    v[V.ticksLeft] = Math.min(v[V.ticksLeft], v[V.secondsMax] * rate) - 1;
    v[V.seconds] = Math.max(0, Math.ceil(v[V.ticksLeft] / rate));
    if (v[V.ticksLeft] > 0) return;
    ctx.emit(p.lose, id);
    ctx.game.status = "lost";
  },
);

const gear = system(
  { tag: ref("component"), ropes: ref("component"), wing: ref("component"), aim: ref("component"), hand: num(), back: num() },
  "보이는 장비: 줄이 걸려 있으면 ropes 조각들을 tag 배달부의 손(발 + hand)에서 고정점까지 이어 늘어놓고 (남는 조각은 숨긴다), wing 을 등(발 + back)에 붙여 활공 중에만 보이고, aim 표시를 걸 수 있는 고정점에 둔다 (공중에서 줄이 없을 때만 보인다)",
  (ctx, p) => {
    const me = ctx.rows(p.tag)[0];
    if (!me) return;
    const { t, row: r } = me, at = feet(t, r);
    const on = !!fieldCol(t, F.tether.on)?.[r], gliding = !!fieldCol(t, F.courier.glide)?.[r], canAim = !!fieldCol(t, F.courier.aim)?.[r];
    const angle = numCol(t, F.look.angle)?.[r] ?? 0, ground = !!core(t).onGround[r];
    const hand = { x: at.x, y: at.y, z: at.z + p.hand };
    const anchor = { x: numCol(t, F.tether.x)?.[r] ?? 0, y: numCol(t, F.tether.y)?.[r] ?? 0, z: numCol(t, F.tether.z)?.[r] ?? 0 };
    const len = on ? dist(hand, anchor) : 0;
    const d = len > 0 ? { x: (anchor.x - hand.x) / len, y: (anchor.y - hand.y) / len, z: (anchor.z - hand.z) / len } : { x: 0, y: 0, z: 1 };
    // +z 를 d 로 돌리는 쿼터니언 (반쪽 각): (−d.y, d.x, 0, 1 + d.z) 를 정규화
    const qw = 1 + d.z, qn = Math.sqrt(d.y * d.y + d.x * d.x + qw * qw) || 1;
    const ropes = ctx.rows(p.ropes);
    for (let i = 0; i < ropes.length; i++) {
      const { t: rt, row } = ropes[i], seg = numCol(rt, F.height.tall)?.[row] ?? 40;
      const from = i * seg, show = on && from < len;
      const mid = Math.min(from + seg / 2, len - seg / 2);
      const rc = core(rt), hz = numCol(rt, F.height.z), alpha = numCol(rt, F.look.alpha);
      const qx = numCol(rt, F.tilt.x), qy = numCol(rt, F.tilt.y), qz = numCol(rt, F.tilt.z), qwc = numCol(rt, F.tilt.w);
      if (!hz || !alpha || !qx || !qy || !qz || !qwc) continue;
      alpha[row] = show ? 1 : 0;
      rc.x[row] = hand.x + d.x * mid;
      rc.y[row] = hand.y + d.y * mid;
      hz[row] = hand.z + d.z * mid - seg / 2;
      [qx[row], qy[row], qz[row], qwc[row]] = [-d.y / qn, d.x / qn, 0, qw / qn];
    }
    for (const { t: wt, row } of ctx.rows(p.wing)) {
      const wc = core(wt), hz = numCol(wt, F.height.z), a = numCol(wt, F.look.angle), alpha = numCol(wt, F.look.alpha);
      [wc.x[row], wc.y[row]] = [at.x, at.y];
      if (hz) hz[row] = at.z + p.back;
      if (a) a[row] = angle;
      if (alpha) alpha[row] = gliding ? 1 : 0;
    }
    for (const { t: at2, row } of ctx.rows(p.aim)) {
      const ac = core(at2), hz = numCol(at2, F.height.z), alpha = numCol(at2, F.look.alpha);
      [ac.x[row], ac.y[row]] = [numCol(t, F.courier.ax)?.[r] ?? 0, numCol(t, F.courier.ay)?.[r] ?? 0];
      if (hz) hz[row] = numCol(t, F.courier.az)?.[r] ?? 0;
      if (alpha) alpha[row] = canAim && !on && !ground ? 1 : 0;
    }
  },
);

const guide = system(
  { tag: ref("component"), arrow: ref("component"), goals: ref("component"), lift: num(), meter: num(), level: num(), above: str(), below: str() },
  "길 안내: arrow 엔티티를 tag 배달부 위 lift 높이에 두고 goals(배달할 곳)를 가리키게 돌린다. meters 변수 = 거기까지 바닥 거리(px ÷ meter), rise 변수 = 높이 차이 글 (above·below 앞에 m 수, level m 미만이면 빈 글). 갈 곳이 없으면 화살표를 숨긴다",
  (ctx, p) => {
    const me = ctx.rows(p.tag)[0];
    if (!me) return;
    const at = feet(me.t, me.row), v = vars(ctx.game);
    const to = ctx.rows(p.goals).map(({ t, row }) => feet(t, row))[0];
    v[V.meters] = to ? Math.round(flat(to, at) / p.meter) : 0;
    const up = to ? Math.round((to.z - at.z) / p.meter) : 0;
    v[V.rise] = up >= p.level ? `${p.above} ${up} m` : up <= -p.level ? `${p.below} ${-up} m` : "";
    for (const { t, row } of ctx.rows(p.arrow)) {
      const a = core(t), hz = numCol(t, F.height.z), angle = numCol(t, F.look.angle), alpha = numCol(t, F.look.alpha);
      [a.x[row], a.y[row]] = [at.x, at.y];
      if (hz) hz[row] = at.z + p.lift;
      if (angle && to) angle[row] = angleOf(to.x - at.x, to.y - at.y);
      if (alpha) alpha[row] = to ? 1 : 0;
    }
  },
);

const glide = system(
  { tag: tags(), sink: num(), brake: num(), lift: num(), cruise: num(), drag: num() },
  "날개: courier.glide 이고 공중인 tag 의 낙하 속력을 sink 까지 초당 brake 씩 줄여 그 lift 배를 앞으로 (cruise 까지, 앞은 가로 속도 쪽, 멈춰 있으면 look.angle). cruise 넘는 가로 속력은 초당 drag 비율씩 준다. 중력 뒤·move3d 앞",
  (ctx, p) => {
    const dt = ctx.dt;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t), on = fieldCol(t, F.courier.glide), vzs = numCol(t, F.height.vz), angle = numCol(t, F.look.angle);
      if (!on || !vzs) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (!on[r] || c.onGround[r]) continue;
        let h = len(c.vx[r], c.vy[r]);
        let fx = 1, fy = 0;
        if (h > 0) (fx = c.vx[r] / h), (fy = c.vy[r] / h);
        else if (angle) [fx, fy] = cosSin(angle[r]);
        const slow = clamp(-p.sink - vzs[r], 0, p.brake * dt); // 이번 틱에 줄일 낙하 속력
        vzs[r] += slow;
        if (h < p.cruise) h = Math.min(p.cruise, h + slow * p.lift); // 떨어지는 힘은 cruise 까지만 앞으로 바꾼다 (그보다 빠른 것은 줄·다이빙 몫)
        else h -= (h - p.cruise) * Math.min(1, p.drag * dt);
        c.vx[r] = fx * h;
        c.vy[r] = fy * h;
      }
    }
  },
);

const pan = system({ yaw: ref("numberVar"), rate: num() }, "yaw 변수(카메라가 보는 쪽)를 초당 rate 도씩 돌린다 (타이틀·결과 화면에서 도시를 천천히 둘러본다)", (ctx, p) => {
  ctx.game.vars[p.yaw] = (Number(ctx.game.vars[p.yaw]) + p.rate * ctx.dt) % 360;
});

const daytime = system(
  { clock: ref("numberVar"), dayTicks: num(), lamps: ref("component"), dusk: num(), dawn: num(), fade: num() },
  "하루의 흐름: clock 변수(0..1, 0 = 한밤·0.5 = 한낮)를 dayTicks 틱에 한 바퀴 돌린다 (빛·하늘은 light.cycle 이 이 값으로 정한다). lamps(가로등 불)는 dusk 부터 다음 날 dawn 까지 켜지고 fade 동안 서서히 밝아지고 꺼진다 (look.alpha)",
  (ctx, p) => {
    const t = (Number(ctx.game.vars[p.clock]) + 1 / p.dayTicks) % 1;
    ctx.game.vars[p.clock] = t;
    const lit = clamp(Math.max((t - p.dusk) / p.fade, (p.dawn - t) / p.fade), 0, 1);
    for (const tb of ctx.tables(p.lamps)) {
      const alpha = numCol(tb, F.look.alpha);
      if (alpha) for (let r = 0; r < tb.ids.length; r++) alpha[r] = lit; // 스트리밍으로 방금 올라온 가로등도 지금 밝기로
    }
  },
);


export const systems: SystemRegistry = { courier, deliver, gear, glide, guide, pan, daytime };

