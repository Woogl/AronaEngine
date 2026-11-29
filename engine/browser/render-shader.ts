// WebGPU 셰이더 (WGSL): 인스턴스 사각형 하나를 단색·텍스처·원·선·삼각형·빛으로 칠한다. 인스턴스 칸 배치는 render-webgpu.ts 의 put 과 맞춘다.
export const SHADER = /* wgsl */ `
struct View { size: vec2f, scale: f32, scaleY: f32 }; // size: 게임 좌표 화면 크기, scale·scaleY: 게임 1px 당 출력 픽셀 수 (가로·세로)
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var atlas: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;   // 가까운 픽셀 (도트를 선명하게)
@group(0) @binding(3) var soft: sampler;  // 선형 보간 (smooth 그림을 부드럽게)

struct Inst {
  @location(0) rect: vec4f,   // x, y, w, h (px)
  @location(1) uv: vec4f,     // u0, v0, u1, v1
  @location(2) color: vec4f,  // 위 색 (rgba 0..1). 텍스처: 바꿀 색 rgb 와 그 정도 a (0 = 그림 그대로)
  @location(3) color2: vec4f, // 아래 색 (세로 그라데이션)
  @location(4) mode: vec2f,   // x: 0 단색, 1 텍스처, 2 원, 3 선, 4 삼각형, 5 빛 (가운데에서 가장자리로 흐려지는 원) / y: 원 고리 굵기 (0 = 채움), 선 반폭 (px), 텍스처는 1 이면 부드럽게
  @location(5) turn: vec4f,   // x, y: 사각형을 가운데 기준으로 돌리는 cos, sin (삼각형은 셋째 꼭짓점) / z: 투명도 배수 / w: 1 이면 돌린 사각형 (가장자리를 부드럽게)
  @location(6) color3: vec4f, // 삼각형: 셋째 꼭짓점 색 (첫째·둘째는 color·color2)
};
struct Out {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) color: vec4f,
  @location(2) local: vec2f,
  @location(3) @interpolate(flat) mode: f32,
  @location(4) @interpolate(flat) radius: f32,
  @location(5) @interpolate(flat) seg: vec4f, // 선: 끝점 x1, y1, x2, y2 (px) / 텍스처: 그림 칸 u0, v0, u1, v1
  @location(6) px: vec2f,
  @location(7) @interpolate(flat) param: f32,
  @location(8) @interpolate(flat) half: vec2f, // 사각형 절반 크기 (px)
  @location(9) @interpolate(flat) fade: vec2f, // x: 투명도 배수, y: 1 이면 가장자리를 부드럽게
  @location(10) @interpolate(flat) p3: vec2f, // 삼각형: 셋째 꼭짓점 (px)
  @location(11) @interpolate(flat) c1: vec4f, // 삼각형: 꼭짓점 색
  @location(12) @interpolate(flat) c2: vec4f,
  @location(13) @interpolate(flat) c3: vec4f,
};

// 삼각형 변 p→q 에서 점 x 까지의 거리 (s 가 삼각형 방향 부호: 안쪽이 양수).
// 두 끝점을 늘 같은 순서로 계산한다: 이웃 삼각형이 같은 변을 반대로 지나도 값이 정확히 부호만 달라 안쪽 변에 틈(빠진 픽셀)이 생기지 않는다
fn edgeDist(p: vec2f, q: vec2f, x: vec2f, s: f32) -> f32 {
  let swap = p.x > q.x || (p.x == q.x && p.y > q.y);
  let a = select(p, q, swap);
  let b = select(q, p, swap);
  let e = b - a;
  let d = (e.x * (x.y - a.y) - e.y * (x.x - a.x)) / max(length(e), 0.000001);
  return select(d, -d, swap) * s;
}
// 변 덮임: 바깥 변(soft)은 가장자리 출력 1px 을 부드럽게, 안쪽 변은 이웃 조각과 딱 맞게 자른다
fn edgeCover(d: f32, soft: bool) -> f32 {
  if (soft) {
    return clamp(d * view.scale + 0.5, 0.0, 1.0);
  }
  return select(0.0, 1.0, d >= 0.0);
}

@vertex fn vs(@builtin(vertex_index) vi: u32, i: Inst) -> Out {
  let corner = vec2f(f32(vi & 1u), f32((vi >> 1u) & 1u));
  var px = i.rect.xy + corner * i.rect.zw;
  var local = (corner - 0.5) * i.rect.zw;
  var at = corner;
  if (i.turn.w > 0.5) {
    // 돌린 사각형: 가장자리를 부드럽게 깎을 자리로 출력 1px 씩 넓히고 가운데 기준으로 돌린다 (uv 도 같이 늘려 그림 크기는 그대로)
    local = (corner - 0.5) * (i.rect.zw + 2.0 / view.scale);
    at = 0.5 + local / max(i.rect.zw, vec2f(0.000001));
    px = i.rect.xy + i.rect.zw * 0.5 + vec2f(local.x * i.turn.x - local.y * i.turn.y, local.x * i.turn.y + local.y * i.turn.x);
  }
  var o: Out;
  o.pos = vec4f(px.x / view.size.x * 2.0 - 1.0, 1.0 - px.y / view.size.y * 2.0, 0.0, 1.0);
  o.uv = mix(i.uv.xy, i.uv.zw, at);
  o.color = mix(i.color, i.color2, corner.y);
  o.local = local;
  o.half = i.rect.zw * 0.5;
  o.fade = i.turn.zw;
  o.mode = i.mode.x;
  o.param = i.mode.y;
  o.radius = i.rect.z * 0.5;
  o.seg = i.uv;
  o.px = px;
  o.p3 = i.turn.xy;
  o.c1 = i.color;
  o.c2 = i.color2;
  o.c3 = i.color3;
  return o;
}

@fragment fn fs(o: Out) -> @location(0) vec4f {
  var col = o.color;
  if (o.mode > 4.5) {
    // 빛: 가운데가 가장 밝고 반지름에서 0 (부드러운 곡선)
    col.a = col.a * smoothstep(0.0, 1.0, 1.0 - length(o.local) / max(o.radius, 0.000001));
  } else if (o.mode > 3.5) {
    // 삼각형: 세 변까지의 거리로 덮임, 넓이 비율(무게중심 좌표)로 꼭짓점 색을 섞는다
    let a = o.seg.xy;
    let b = o.seg.zw;
    let c = o.p3;
    let area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    let s = select(-1.0, 1.0, area >= 0.0);
    let bits = u32(o.param + 0.5);
    // 점은 보간한 px 대신 화면 픽셀 자리(builtin position)에서: 보간값은 조각마다 감싼 상자가 달라 미세하게 갈려 안쪽 변에 틈이 생긴다
    let x = o.pos.xy / vec2f(view.scale, view.scaleY);
    let dab = edgeDist(a, b, x, s);
    let dbc = edgeDist(b, c, x, s);
    let dca = edgeDist(c, a, x, s);
    let cover = edgeCover(dab, (bits & 1u) != 0u) * edgeCover(dbc, (bits & 2u) != 0u) * edgeCover(dca, (bits & 4u) != 0u);
    let wa = clamp(dbc * length(c - b) / max(abs(area), 0.000001), 0.0, 1.0);
    let wb = clamp(dca * length(a - c) / max(abs(area), 0.000001), 0.0, 1.0);
    let wc = clamp(1.0 - wa - wb, 0.0, 1.0);
    col = o.c1 * wa + o.c2 * wb + o.c3 * wc;
    col.a = col.a * cover;
  } else if (o.mode > 2.5) {
    let pa = o.px - o.seg.xy;
    let ba = o.seg.zw - o.seg.xy;
    let h = clamp(dot(pa, ba) / max(dot(ba, ba), 0.000001), 0.0, 1.0);
    col.a = col.a * clamp((o.param - length(pa - ba * h)) * view.scale + 0.5, 0.0, 1.0); // 선분까지 거리, 끝은 둥글게 (가장자리 출력 1px)
  } else if (o.mode > 1.5) {
    let l = length(o.local);
    var a = clamp((o.radius - l) * view.scale + 0.5, 0.0, 1.0); // 원: 가장자리 출력 1px 부드럽게
    if (o.param > 0.0) {
      a = a * clamp((l - (o.radius - o.param)) * view.scale + 0.5, 0.0, 1.0); // 고리: 안쪽도 깎는다
    }
    col.a = col.a * a;
  } else if (o.mode > 0.5) {
    // 그림 가장자리 픽셀에서 보간된 uv 가 칸 밖(아틀라스의 투명 여백)으로 넘지 않게 그림 칸 안쪽 반 텍셀로 묶는다.
    // 안 묶으면 출력 배율이 정수가 아닐 때 타일 경계에 여백(투명)이 찍혀 뒤 배경이 가는 선으로 보인다
    let half = 0.5 / vec2f(textureDimensions(atlas));
    let uv = clamp(o.uv, min(o.seg.xy, o.seg.zw) + half, max(o.seg.xy, o.seg.zw) - half);
    if (o.param > 0.5) {
      col = textureSampleLevel(atlas, soft, uv, 0.0);
    } else {
      col = textureSampleLevel(atlas, samp, uv, 0.0);
    }
    col = vec4f(mix(col.rgb, o.color.rgb, o.color.a), col.a); // 색 바꾸기 (tint·mix): 그림 색을 color.a 만큼 color.rgb 로, 투명도는 그림 그대로
  }
  if (o.fade.y > 0.5) {
    let edge = clamp((o.half - abs(o.local)) * view.scale + 0.5, vec2f(0.0), vec2f(1.0)); // 돌린 사각형: 변까지 거리로 가장자리 출력 1px 을 부드럽게
    col.a = col.a * edge.x * edge.y;
  }
  let a = col.a * o.fade.x;
  return vec4f(col.rgb * a, a); // 미리 곱한 알파: 섞는 방식(blend)마다 파이프라인의 섞기 식만 바꾼다
}
`;
