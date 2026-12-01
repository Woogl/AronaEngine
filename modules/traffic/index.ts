// 기능 모듈 traffic: 도로 칸을 달리는 교통 (차로·갈림길·멈춤, 둘레에서 생기고 멀면 사라진다).
import { core, numCol } from "../../engine/sim/ecs.ts";
import { angleOf, clamp, cosSin, len, wrapAngle } from "../../engine/sim/math.ts";
import { arr, num, opt, ref, stageOf, system, tags } from "../../engine/sim/params.ts";
import type { ComponentDecl, SystemRegistry } from "../../engine/sim/types.ts";

/** 이 모듈 전용 컴포넌트 (달리는 차 프리팹에 붙인다) */
// dir 은 가는 쪽 (0..3 = 동·남·서·북), (wx, wy) 는 지금 칸을 나가는 문, speed 는 지금 속력, waited 는 yieldTo 앞에 서서 기다린 초
const DRIVER: ComponentDecl = {
  fields: { dir: 0, wx: 0, wy: 0, speed: 0, waited: 0, long: 90, wide: 50 },
  doc: "traffic 의 차 (long·wide 길이·너비)",
};
const flat = (a: { x: number; y: number }, b: { x: number; y: number }) => len(a.x - b.x, a.y - b.y);

/** 길의 네 방향 (dir 0..3 = 동·남·서·북) */
const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

type Box = { x: number; y: number; w: number; h: number };
/** (x, y) 에 angle 로 놓인 long × wide 차 몸(돌아간 사각형)이 축에 나란한 상자 o 와 겹치는가 (분리축: 두 상자의 축 넷) */
function touches(x: number, y: number, angle: number, long: number, wide: number, o: Box) {
  const [cos, sin] = cosSin(angle), dx = o.x - x, dy = o.y - y, [ac, as] = [Math.abs(cos), Math.abs(sin)];
  if (Math.abs(dx) >= ac * (long / 2) + as * (wide / 2) + o.w / 2 || Math.abs(dy) >= as * (long / 2) + ac * (wide / 2) + o.h / 2) return false;
  if (Math.abs(dx * cos + dy * sin) >= long / 2 + ac * (o.w / 2) + as * (o.h / 2)) return false;
  return Math.abs(dy * cos - dx * sin) < wide / 2 + as * (o.w / 2) + ac * (o.h / 2);
}

const traffic = system(
  { tag: tags(), around: ref("component"), yieldTo: tags(), cars: arr(ref("prefab")), roads: arr(ref("prefab")), count: num(), near: num(), far: num(), leave: num(), speed: num(), accel: num(), brake: num(), lane: num(), gap: num(), side: num(), close: num(), back: num(), apart: num(), over: num(), turnRate: num(), patience: opt(num(), 0) },
  "tag 차가 roads 칸의 오른쪽 차로(lane)로 speed 까지 달리며 칸마다 이어진 길을 무작위로 고른다 (막다른 길에서만 돈다). 앞 gap 안(옆 너비/2 + side)의 yieldTo(발 높이 over 미만)·같은 쪽(60도 안)으로 가는 차(close 안이면 옆으로 벗어나도) 앞에서 brake 로 선다. 차 몸(돌아간 long × wide)은 yieldTo 의 몸 상자로 파고들지 않는다 (나아가거나 돌면 파고들 때는 그 자리에 선다). yieldTo 앞에 서서 patience 초를 넘게 기다리면 (곧은 길 칸이고 apart 안에 뒤에 줄 선 차 말고 다른 차가 없을 때) 돌아서 왔던 쪽 맞은편 차로로 간다 (0 이면 계속 기다린다). 갈림길은 먼저 온 한 대씩, 고른 쪽 나갈 자리가 빌 때만 (막혔으면 문에서 서서 다음 틱에 다시 고른다. 기다리면 back 물러섬). around 엔티티(여럿이면 틱마다 돌아가며) 둘레 near~far 의 두 갈래 길에 (apart 안이 비면) cars 로 around 하나당 count 대까지 생기고 모든 around 에서 leave 밖이면 사라진다 (around 없으면 모두 선다). turnRate 도/초로 돈다",
  (ctx, p) => {
    const tm = ctx.def.tilemap, hubs = ctx.rows(p.around).map(({ t, row }) => ({ x: core(t).x[row], y: core(t).y[row] }));
    if (!tm || !hubs.length) {
      for (const { t, row } of ctx.rows(p.tag)) [core(t).vx[row], core(t).vy[row]] = [0, 0]; // 둘레를 잴 엔티티가 없으면 모두 선다
      return;
    }
    const size = tm.tileSize, hub = hubs[ctx.game.tick % hubs.length]; // 새 차는 틱마다 around 엔티티를 돌아가며 그 둘레에
    const road = (tx: number, ty: number) => p.roads.includes(tm.legend[tm.rows[ty]?.[tx] ?? ""]?.prefab ?? "");
    /** 칸 (tx, ty) 에서 나갈 수 있는 쪽들 (from 쪽으로 들어왔으면 돌아가는 쪽은 뺀다) */
    const exits = (tx: number, ty: number, from = -1) => [0, 1, 2, 3].filter((d) => (from < 0 || d !== (from + 2) % 4) && road(tx + DIRS[d][0], ty + DIRS[d][1]));
    /** 칸 (tx, ty) 를 d 쪽으로 나가는 문: 그 변의 가운데에서 오른쪽으로 lane */
    /** 칸 (tx, ty) 가 d 쪽과 그 맞은편으로만 이어진 곧은 길인가 */
    const straight = (tx: number, ty: number, d: number) => { const e = exits(tx, ty); return e.length === 2 && e.includes(d) && e.includes((d + 2) % 4); };
    const gate = (tx: number, ty: number, d: number) => ({ x: (tx + 0.5) * size + (DIRS[d][0] * size) / 2 - DIRS[d][1] * p.lane, y: (ty + 0.5) * size + (DIRS[d][1] * size) / 2 + DIRS[d][0] * p.lane });
    const stops = ctx.rows(p.yieldTo).filter(({ t, row }) => (numCol(t, "height.z")?.[row] ?? 0) < p.over).map(({ t, row }): Box => ({ x: core(t).x[row], y: core(t).y[row], w: core(t).w[row], h: core(t).h[row] }));
    // 차마다 자리와 가는 쪽 (문을 향한 단위 벡터)
    const cars = ctx.rows(p.tag).map(({ t, row }) => {
      const c = core(t), wx = numCol(t, "driver.wx")?.[row] ?? 0, wy = numCol(t, "driver.wy")?.[row] ?? 0;
      const dir = DIRS[(numCol(t, "driver.dir")?.[row] ?? 0) % 4];
      // 밀려서 같은 차로의 문을 지나쳤으면 문에 닿은 것으로 친다 (뒤돌아 문으로 돌아가지 않는다: 돌면 민 차와 마주 보고 서로 막힌다).
      // 막다른 길에서 돌 때의 문은 맞은편 차로(옆으로 2·lane)라 여기에 들지 않는다 (lane 이 0 이면 이 처리는 꺼진다)
      const [ax, ay] = [wx - c.x[row], wy - c.y[row]], passed = ax * dir[0] + ay * dir[1] <= 0 && Math.abs(ax * dir[1] - ay * dir[0]) < p.lane;
      const d = passed ? 0 : flat({ x: wx, y: wy }, { x: c.x[row], y: c.y[row] });
      // tx·ty: 지금 지나는 칸 (향하는 문이 있는 칸), nx·ny: 그 문을 지나 들어갈 칸
      return { t, row, id: t.ids[row], x: c.x[row], y: c.y[row], left: d, half: (numCol(t, "driver.wide")?.[row] ?? 0) / 2, ux: d > 0 ? (wx - c.x[row]) / d : dir[0], uy: d > 0 ? (wy - c.y[row]) / d : dir[1], tx: Math.floor((wx - dir[0]) / size), ty: Math.floor((wy - dir[1]) / size), nx: Math.floor((wx + dir[0]) / size), ny: Math.floor((wy + dir[1]) / size) };
    });
    /** 들어갈 칸이 갈림길인데 다른 차가 그 안에 있거나, 같은 갈림길 앞 gap 안에 문에 더 가까운 차가 와 있다 (갈림길에는 한 대씩, 먼저 닿은 차부터 들어간다) */
    const busy = (car: (typeof cars)[number]) => exits(car.nx, car.ny).length > 2 && cars.some((o) => o !== car && ((o.tx === car.nx && o.ty === car.ny) || (o.nx === car.nx && o.ny === car.ny && o.left < p.gap && (o.left < car.left || (o.left === car.left && o.id < car.id)))));
    /** 차가 가는 쪽으로 볼 때 o 가 앞 gap 안, 차 너비의 절반 + side 안에 있는가 */
    const ahead = (car: (typeof cars)[number], o: { x: number; y: number }) => {
      const along = (o.x - car.x) * car.ux + (o.y - car.y) * car.uy;
      return along > 0 && along < p.gap && Math.abs((o.x - car.x) * car.uy - (o.y - car.y) * car.ux) < car.half + p.side;
    };
    for (const car of cars) {
      const { t, row } = car, c = core(t);
      const dir = numCol(t, "driver.dir"), wx = numCol(t, "driver.wx"), wy = numCol(t, "driver.wy"), speed = numCol(t, "driver.speed"), angle = numCol(t, "look.angle");
      if (!dir || !wx || !wy || !speed || !angle) continue;
      if (hubs.every((h) => flat(car, h) > p.leave)) {
        ctx.destroy(car.id);
        continue;
      }
      const wait = busy(car);
      if (wait && car.left <= p.back + speed[row] * ctx.dt) {
        [speed[row], c.vx[row], c.vy[row]] = [0, 0, 0]; // 갈림길 문에서 back 만큼 물러선 자리에서 기다린다 (돌아 나오는 차가 지나갈 자리)
        continue;
      }
      if (car.left <= speed[row] * ctx.dt) {
        // 문에 닿았다: 다음 칸으로 들어가 나갈 쪽을 고른다 (이어진 길이 없으면 돌아가고, 길 밖이면 사라진다)
        const d = dir[row] % 4, tx = Math.floor((wx[row] + DIRS[d][0]) / size), ty = Math.floor((wy[row] + DIRS[d][1]) / size);
        const ways = road(tx, ty) ? exits(tx, ty, d) : [], back = road(tx, ty) && exits(tx, ty).length ? (d + 2) % 4 : undefined;
        const pick = ways.length ? ways[ctx.rng.int(0, ways.length - 1)] : back;
        if (pick === undefined) {
          ctx.destroy(car.id);
          continue;
        }
        const to = gate(tx, ty, pick);
        // 갈림길은 빠져나갈 자리(나가는 문 너머 차 한 대 + gap)가 비었을 때만 들어간다: 갈림길 안에 서서 길을 막지 않게 (서로 막혀 모두 서는 것을 막는다)
        const room = (numCol(t, "driver.long")?.[row] ?? 0) + p.gap;
        const full = (o: (typeof cars)[number]) => {
          const along = (o.x - to.x) * DIRS[pick][0] + (o.y - to.y) * DIRS[pick][1], side = (o.x - to.x) * DIRS[pick][1] - (o.y - to.y) * DIRS[pick][0];
          return o !== car && o.ux * DIRS[pick][0] + o.uy * DIRS[pick][1] > 0.5 && along > -size / 2 && along < room && Math.abs(side) < size / 4;
        };
        if (exits(tx, ty).length > 2 && cars.some(full)) {
          [speed[row], c.vx[row], c.vy[row]] = [0, 0, 0];
          continue;
        }
        [dir[row], wx[row], wy[row]] = [pick, to.x, to.y];
        const far = flat(to, car);
        [car.ux, car.uy, car.left] = far > 0 ? [(to.x - car.x) / far, (to.y - car.y) / far, far] : [DIRS[pick][0], DIRS[pick][1], 0];
        [car.tx, car.ty, car.nx, car.ny] = [tx, ty, Math.floor((to.x + DIRS[pick][0]) / size), Math.floor((to.y + DIRS[pick][1]) / size)];
      }
      const yielding = stops.some((o) => ahead(car, o));
      const blocked = yielding || cars.some((o) => o !== car && o.ux * car.ux + o.uy * car.uy > 0.5 && (ahead(car, o) || ((o.x - car.x) * car.ux + (o.y - car.y) * car.uy > 0 && flat(o, car) < p.close)));
      speed[row] = blocked ? Math.max(0, speed[row] - p.brake * ctx.dt) : Math.min(p.speed, speed[row] + p.accel * ctx.dt);
      if (wait) speed[row] = Math.min(speed[row], Math.sqrt(2 * p.brake * Math.max(0, car.left - p.back))); // 기다릴 자리에서 설 수 있는 속도까지만
      const long = numCol(t, "driver.long")?.[row] ?? 0, wide = numCol(t, "driver.wide")?.[row] ?? 0;
      const turned = wrapAngle(angle[row] + clamp(wrapAngle(angleOf(car.ux, car.uy) - angle[row]), -p.turnRate * ctx.dt, p.turnRate * ctx.dt));
      // 사람·내가 모는 차의 몸으로 파고들지 않는다 (앞만 보는 yield 는 굽는 동안 옆에서 몸이 닿는 것을 못 본다: 닿으면 그 안에 갇힌다).
      // 이미 겹쳐 있으면 멀어지는 쪽으로는 간다 (서로 낀 채 굳지 않게. 선 채로 더 돌지는 않는다)
      const next = { x: car.x + car.ux * speed[row] * ctx.dt, y: car.y + car.uy * speed[row] * ctx.dt };
      const into = stops.some((o) => touches(next.x, next.y, turned, long, wide, o) && (!touches(car.x, car.y, angle[row], long, wide, o) || flat(next, o) <= flat(car, o)));
      if (into) speed[row] = 0;
      else angle[row] = turned;
      [c.vx[row], c.vy[row]] = [car.ux * speed[row], car.uy * speed[row]];
      // 사람·내가 모는 차 앞에서 오래 섰으면 돌아서 왔던 쪽 맞은편 차로로 간다 (비켜 주지 않으면 서로 기다리며 길이 굳는다)
      const waited = numCol(t, "driver.waited");
      if (waited) waited[row] = (yielding || into) && speed[row] === 0 ? waited[row] + ctx.dt : 0;
      // 곧은 길 칸이 아니거나 (갈림길·굽은 길에서는 왔던 쪽 맞은편이 길이 아닐 수 있다) apart 안에 다른 차(뒤에 줄 선 차는 빼고)가 있을 때는 돌지 않는다 (돌며 비스듬히 선 차가 다른 차의 길을 막아 엉킨다)
      if (waited && p.patience > 0 && waited[row] > p.patience && straight(car.tx, car.ty, dir[row] % 4) && !cars.some((o) => o !== car && flat(o, car) < p.apart && !(o.ux * car.ux + o.uy * car.uy > 0.5 && (o.x - car.x) * car.ux + (o.y - car.y) * car.uy < 0))) {
        const back = (dir[row] + 2) % 4, to = gate(car.tx, car.ty, back);
        [dir[row], wx[row], wy[row], waited[row]] = [back, to.x, to.y, 0];
      }
      // 몸 상자는 축에 나란하므로 향한 쪽에 따라 가로·세로를 바꾼다
      const [cos, sin] = cosSin(angle[row]);
      [c.w[row], c.h[row]] = [Math.abs(cos) * long + Math.abs(sin) * wide, Math.abs(sin) * long + Math.abs(cos) * wide];
    }
    // 모자라면 틱마다 한 대: 둘레의 한 점을 골라 그 칸이 두 갈래 길이고 apart 안에 다른 차·사람이 없으면 세운다
    if (cars.length >= p.count * hubs.length) return;
    const [cos, sin] = cosSin(ctx.rng.range(0, 360)), far = ctx.rng.range(p.near, p.far), kind = p.cars[ctx.rng.int(0, p.cars.length - 1)];
    const tx = Math.floor((hub.x + cos * far) / size), ty = Math.floor((hub.y + sin * far) / size), ways = road(tx, ty) ? exits(tx, ty) : [];
    if (ways.length !== 2 || !kind) return;
    const d = ways[ctx.rng.int(0, 1)], to = gate(tx, ty, d), from = { x: to.x - (DIRS[d][0] * size) / 2, y: to.y - (DIRS[d][1] * size) / 2 };
    if (cars.some((o) => flat(o, from) < p.apart) || stops.some((o) => flat(o, from) < p.apart)) return;
    const id = ctx.spawn(kind, { pos: from });
    ctx.setField(id, "driver.dir", d);
    ctx.setField(id, "driver.wx", to.x);
    ctx.setField(id, "driver.wy", to.y);
    ctx.setField(id, "look.angle", angleOf(DIRS[d][0], DIRS[d][1]));
  },
  { components: { driver: DRIVER }, stages: stageOf("steer") },
);

export const systems: SystemRegistry = { traffic };
