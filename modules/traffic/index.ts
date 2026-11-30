// 기능 모듈 traffic: 차가 타일맵의 도로 칸을 따라 오른쪽 차로로 달리고, 갈림길에서는 한 대씩 들어가며, 앞을 막는 것 앞에서 서고, 둘레를 잴 엔티티 가까이에서 생기고 멀어지면 사라진다.
import { core, numCol } from "../../engine/sim/ecs.ts";
import { angleOf, clamp, cosSin, len, wrapAngle } from "../../engine/sim/math.ts";
import { arr, num, ref, stageOf, system, tags } from "../../engine/sim/params.ts";
import type { ComponentDecl, SystemRegistry } from "../../engine/sim/types.ts";

/** 이 모듈 전용 컴포넌트 (달리는 차 프리팹에 붙인다) */
const DRIVER: ComponentDecl = {
  fields: { dir: 0, wx: 0, wy: 0, speed: 0, long: 90, wide: 50 },
  doc: "traffic 으로 달리는 차: dir 은 가는 쪽(0..3 = 동·남·서·북), (wx, wy) 는 향하는 문(칸 변의 차로 자리), speed 는 지금 속력, long·wide 는 차의 길이·너비 (몸 상자를 향한 쪽에 맞춰 바꾼다)",
};
const flat = (a: { x: number; y: number }, b: { x: number; y: number }) => len(a.x - b.x, a.y - b.y);

/** 길의 네 방향 (dir 0..3 = 동·남·서·북) */
const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

const traffic = system(
  { tag: tags(), around: ref("component"), yieldTo: tags(), cars: arr(ref("prefab")), roads: arr(ref("prefab")), count: num(), near: num(), far: num(), leave: num(), speed: num(), accel: num(), brake: num(), lane: num(), gap: num(), side: num(), close: num(), back: num(), apart: num(), over: num(), turnRate: num() },
  "교통: tag 차(driver 컴포넌트)가 타일맵의 도로 칸(roads 프리팹)을 따라 오른쪽 차로(가운데에서 lane 만큼)로 speed 까지 달린다. 칸을 나갈 때마다 다음 칸에서 이어진 길 가운데 하나를 무작위로 고르고 (돌아가기는 막다른 길에서만), 앞 gap 안 (옆으로는 차 너비의 절반 + side) 에 yieldTo 엔티티(발 높이가 over 보다 낮은 것만: 위로 날아가는 것은 막지 않는다)나 같은 쪽으로 가는 차가 있으면 (같은 쪽 차는 앞쪽 close 거리 안이면 옆으로 벗어나 있어도: 길을 돌아 막 들어선 때) brake 로 서고, 갈림길(세 갈래 이상)에는 먼저 닿은 차부터 한 대씩 들어가며 기다리는 차는 문에서 back 만큼 물러서 있다. 차는 around 엔티티 둘레 near~far 거리에 있는 칸 가운데 두 갈래 길에 (apart 안에 차·사람이 없을 때) cars 프리팹 가운데 하나로 count 대까지 생기고 leave 보다 멀어지면 사라진다. 방향은 초당 turnRate 도까지 돈다",
  (ctx, p) => {
    const tm = ctx.def.tilemap, me = ctx.rows(p.around)[0];
    if (!tm || !me) {
      for (const { t, row } of ctx.rows(p.tag)) [core(t).vx[row], core(t).vy[row]] = [0, 0]; // 둘레를 잴 엔티티가 없으면 모두 선다
      return;
    }
    const size = tm.tileSize, hub = { x: core(me.t).x[me.row], y: core(me.t).y[me.row] };
    const road = (tx: number, ty: number) => p.roads.includes(tm.legend[tm.rows[ty]?.[tx] ?? ""]?.prefab ?? "");
    /** 칸 (tx, ty) 에서 나갈 수 있는 쪽들 (from 쪽으로 들어왔으면 돌아가는 쪽은 뺀다) */
    const exits = (tx: number, ty: number, from = -1) => [0, 1, 2, 3].filter((d) => (from < 0 || d !== (from + 2) % 4) && road(tx + DIRS[d][0], ty + DIRS[d][1]));
    /** 칸 (tx, ty) 를 d 쪽으로 나가는 문: 그 변의 가운데에서 오른쪽으로 lane */
    const gate = (tx: number, ty: number, d: number) => ({ x: (tx + 0.5) * size + (DIRS[d][0] * size) / 2 - DIRS[d][1] * p.lane, y: (ty + 0.5) * size + (DIRS[d][1] * size) / 2 + DIRS[d][0] * p.lane });
    const stops = ctx.rows(p.yieldTo).filter(({ t, row }) => (numCol(t, "height.z")?.[row] ?? 0) < p.over).map(({ t, row }) => ({ x: core(t).x[row], y: core(t).y[row] }));
    // 차마다 자리와 가는 쪽 (문을 향한 단위 벡터)
    const cars = ctx.rows(p.tag).map(({ t, row }) => {
      const c = core(t), wx = numCol(t, "driver.wx")?.[row] ?? 0, wy = numCol(t, "driver.wy")?.[row] ?? 0, d = flat({ x: wx, y: wy }, { x: c.x[row], y: c.y[row] });
      const dir = DIRS[(numCol(t, "driver.dir")?.[row] ?? 0) % 4];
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
      if (flat(car, hub) > p.leave) {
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
        [dir[row], wx[row], wy[row]] = [pick, to.x, to.y];
        const far = flat(to, car);
        [car.ux, car.uy, car.left] = far > 0 ? [(to.x - car.x) / far, (to.y - car.y) / far, far] : [DIRS[pick][0], DIRS[pick][1], 0];
        [car.tx, car.ty, car.nx, car.ny] = [tx, ty, Math.floor((to.x + DIRS[pick][0]) / size), Math.floor((to.y + DIRS[pick][1]) / size)];
      }
      const blocked = stops.some((o) => ahead(car, o)) || cars.some((o) => o !== car && o.ux * car.ux + o.uy * car.uy > 0 && (ahead(car, o) || ((o.x - car.x) * car.ux + (o.y - car.y) * car.uy > 0 && flat(o, car) < p.close)));
      speed[row] = blocked ? Math.max(0, speed[row] - p.brake * ctx.dt) : Math.min(p.speed, speed[row] + p.accel * ctx.dt);
      if (wait) speed[row] = Math.min(speed[row], Math.sqrt(2 * p.brake * Math.max(0, car.left - p.back))); // 기다릴 자리에서 설 수 있는 속도까지만
      [c.vx[row], c.vy[row]] = [car.ux * speed[row], car.uy * speed[row]];
      angle[row] = wrapAngle(angle[row] + clamp(wrapAngle(angleOf(car.ux, car.uy) - angle[row]), -p.turnRate * ctx.dt, p.turnRate * ctx.dt));
      // 몸 상자는 축에 나란하므로 향한 쪽에 따라 가로·세로를 바꾼다
      const [cos, sin] = cosSin(angle[row]), long = numCol(t, "driver.long")?.[row] ?? 0, wide = numCol(t, "driver.wide")?.[row] ?? 0;
      [c.w[row], c.h[row]] = [Math.abs(cos) * long + Math.abs(sin) * wide, Math.abs(sin) * long + Math.abs(cos) * wide];
    }
    // 모자라면 틱마다 한 대: 둘레의 한 점을 골라 그 칸이 두 갈래 길이고 apart 안에 다른 차·사람이 없으면 세운다
    if (cars.length >= p.count) return;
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
