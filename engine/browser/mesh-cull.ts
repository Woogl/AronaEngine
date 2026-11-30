// 3D 입체 걸러 내기: 눈의 시야(절두체) 밖에 있는 입체는 GPU 에 보내지 않는다 (렌더 전용, 시뮬레이션·해시와 무관).
import { MESH_VERTEX_FLOATS } from "./mesh-build.ts";
import { viewAxes, type View3d } from "../sim/camera.ts";

/** 입체를 감싸는 공 (그림 좌표, 발 원점 기준): 가운데 (x, y, z) 와 반지름 r */
export interface Sphere {
  x: number;
  y: number;
  z: number;
  r: number;
}

/** 꼭짓점 배열들(MESH_VERTEX_FLOATS 칸씩, 앞 셋이 자리)을 감싸는 공: 상자의 가운데와 대각선 절반. 꼭짓점이 없으면 undefined (걸러 내지 않는다) */
export function boundOf(parts: Float32Array[]): Sphere | undefined {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const v of parts)
    for (let i = 0; i + 2 < v.length; i += MESH_VERTEX_FLOATS)
      for (let k = 0; k < 3; k++) (b[k] = Math.min(b[k], v[i + k])), (b[k + 3] = Math.max(b[k + 3], v[i + k]));
  if (!(b[0] <= b[3])) return undefined;
  const dx = b[3] - b[0], dy = b[4] - b[1], dz = b[5] - b[2];
  return { x: (b[0] + b[3]) / 2, y: (b[1] + b[4]) / 2, z: (b[2] + b[5]) / 2, r: Math.sqrt(dx * dx + dy * dy + dz * dz) / 2 };
}

/** 반올림을 덮는 여유 (시야각 탄젠트에 곱한다) */
const SLACK = 1.05;

/**
 * 눈 view 로 width×height 화면을 볼 때, 공 s 를 자리 (x, y, z)·배율 scale·자세 쿼터니언 (qx, qy, qz, qw) 로 놓은 입체가 보일 수 있는가.
 * 보수적이다: 조금이라도 시야에 걸칠 수 있으면 true (빠뜨리지 않는다). far: 렌더러의 먼 평면 거리
 */
export function frustum(view: View3d, width: number, height: number, far: number) {
  const { right, up, forward, t } = viewAxes(view);
  // 화면 흔들림(view.shift)만큼 시야가 옆으로 밀리므로 그만큼 넓힌다 (렌더러의 클립 좌표 shift 와 같은 셈)
  const sx = (Math.abs(view.shift?.x ?? 0) * 2) / width, sy = (Math.abs(view.shift?.y ?? 0) * 2) / height;
  const tv = (SLACK * (1 + sy)) / t, th = (SLACK * (1 + sx) * width) / (height * t);
  const sv = Math.sqrt(1 + tv * tv), sh = Math.sqrt(1 + th * th);
  const [ex, ey, ez] = view.eye;
  return (s: Sphere, x: number, y: number, z: number, scale: number, qx: number, qy: number, qz: number, qw: number): boolean => {
    // 공의 가운데를 자세대로 돌린다 (v + 2w(q×v) + 2q×(q×v))
    const cx = s.x * scale, cy = s.y * scale, cz = s.z * scale;
    const tx = 2 * (qy * cz - qz * cy), ty = 2 * (qz * cx - qx * cz), tz = 2 * (qx * cy - qy * cx);
    const px = x + cx + qw * tx + (qy * tz - qz * ty) - ex;
    const py = y + cy + qw * ty + (qz * tx - qx * tz) - ey;
    const pz = z + cz + qw * tz + (qx * ty - qy * tx) - ez;
    const r = s.r * Math.abs(scale);
    const d = px * forward[0] + py * forward[1] + pz * forward[2];
    if (d < -r || d - r > far) return false;
    const h = px * right[0] + py * right[1] + pz * right[2], v = px * up[0] + py * up[1] + pz * up[2];
    return Math.abs(h) <= d * th + r * sh && Math.abs(v) <= d * tv + r * sv;
  };
}
