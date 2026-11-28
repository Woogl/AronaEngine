// WebGPU 렌더러 (유일한 렌더러): 그리기 목록(draw.ts)을 인스턴스 사각형으로 그린다. 스프라이트는 아틀라스 텍스처 한 장, 원·선은 셰이더 거리 계산.
// 글자(HUD)는 2D 캔버스에 그려 텍스처로 올리고, 명령 순서 그대로 화면 크기 사각형으로 겹친다 (뒤 명령이 글자를 덮을 수 있게).
// post 가 있으면 화면을 텍스처에 그린 뒤 후처리(render-post.ts)를 거쳐 출력한다.
// WebGPU 를 쓸 수 없으면 null (renderer.ts → 미지원 안내).
import { createPost, MAX_RIPPLES } from "./render-post.ts";
import { drawText, measurer } from "./text-layer.ts";
import { BLEND_MODES, type DrawCmd, type Frame } from "../sim/draw.ts";
import type { Blend, ImageSpriteDef, PixelSpriteDef, PostDef } from "../sim/types.ts";

const SHADER = /* wgsl */ `
struct View { size: vec2f, scale: f32 }; // size: 게임 좌표 화면 크기, scale: 게임 1px 당 출력 픽셀 수
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var atlas: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;   // 가까운 픽셀 (도트를 선명하게)
@group(0) @binding(3) var soft: sampler;  // 선형 보간 (smooth 그림을 부드럽게)

struct Inst {
  @location(0) rect: vec4f,   // x, y, w, h (px)
  @location(1) uv: vec4f,     // u0, v0, u1, v1
  @location(2) color: vec4f,  // 위 색 (rgba 0..1)
  @location(3) color2: vec4f, // 아래 색 (세로 그라데이션)
  @location(4) mode: vec2f,   // x: 0 단색, 1 텍스처, 2 원, 3 선 / y: 원 고리 굵기 (0 = 채움), 선 반폭 (px), 텍스처는 1 이면 부드럽게
  @location(5) turn: vec4f,   // x, y: 사각형을 가운데 기준으로 돌리는 cos, sin / z: 투명도 배수 / w: 1 이면 돌린 사각형 (가장자리를 부드럽게)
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
};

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
  return o;
}

@fragment fn fs(o: Out) -> @location(0) vec4f {
  var col = o.color;
  if (o.mode > 2.5) {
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
  }
  if (o.fade.y > 0.5) {
    let edge = clamp((o.half - abs(o.local)) * view.scale + 0.5, vec2f(0.0), vec2f(1.0)); // 돌린 사각형: 변까지 거리로 가장자리 출력 1px 을 부드럽게
    col.a = col.a * edge.x * edge.y;
  }
  let a = col.a * o.fade.x;
  return vec4f(col.rgb * a, a); // 미리 곱한 알파: 섞는 방식(blend)마다 파이프라인의 섞기 식만 바꾼다
}
`;

/** 섞는 방식 (그리기 명령 blend, 없으면 normal) → 색 섞기 식. 원본 색은 미리 곱한 알파. 파이프라인은 BLEND_MODES 순서 */
const BLEND_COLOR: Record<Blend, GPUBlendComponent> = {
  normal: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }, // 덮기
  add: { srcFactor: "one", dstFactor: "one" }, // 더하기: 빛·네온·불꽃 (겹칠수록 밝다)
  multiply: { srcFactor: "dst", dstFactor: "one-minus-src-alpha" }, // 곱하기: 그림자·물감 (겹칠수록 어둡다)
  screen: { srcFactor: "one", dstFactor: "one-minus-src" }, // 스크린: 부드러운 빛 (하양을 넘지 않게 밝힌다)
};

// WebGPU 사용 플래그 (사양의 값. TS 표준 타입에 상수가 없어 여기 둔다)
const BUF = { MAP_READ: 1, COPY_DST: 8, VERTEX: 32, UNIFORM: 64 };
const TEX = { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, RENDER_ATTACHMENT: 16 };
const STAGE = { VERTEX: 1, FRAGMENT: 2 };

const FLOATS = 22; // 인스턴스 하나: rect 4 + uv 4 + color 4 + color2 4 + mode 2 + turn 4

/** CSS 색 → [r, g, b, a] (0..1). 16진수와 rgba(r, g, b, a) 는 직접, 그 밖은 2D 캔버스로 정규화  */
const colorCache = new Map<string, [number, number, number, number]>();
let probe: CanvasRenderingContext2D | null = null;
export function parseColor(css: string): [number, number, number, number] {
  const hit = colorCache.get(css);
  if (hit) return hit;
  let out: [number, number, number, number] = [0, 0, 0, 1];
  const s = css.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(s)?.[1];
  // 브라우저 정규형 "rgba(r, g, b, a)" 만 직접 읽고, 나머지(이름·hsl·CSS4 문법)는 2D 캔버스로 정규화
  const fn = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(s);
  if (hex && [3, 4, 6, 8].includes(hex.length)) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join("") : hex;
    const n = (i: number) => parseInt(full.slice(i * 2, i * 2 + 2), 16) / 255;
    out = [n(0), n(1), n(2), full.length === 8 ? n(3) : 1];
  } else if (fn) {
    out = [Number(fn[1]) / 255, Number(fn[2]) / 255, Number(fn[3]) / 255, fn[4] === undefined ? 1 : Number(fn[4])];
  } else {
    probe ??= document.createElement("canvas").getContext("2d");
    if (probe) {
      probe.fillStyle = "#000";
      probe.fillStyle = s; // 브라우저가 이름 있는 색 등을 #rrggbb / rgba() 로 정규화
      const norm = String(probe.fillStyle);
      if (norm !== s) out = parseColor(norm);
    }
  }
  colorCache.set(css, out);
  return out;
}

/** 아틀라스에 올리는 그림: 문자 픽셀아트, 또는 가져온 PNG 의 한 조각 */
export type AtlasSprite = PixelSpriteDef | ImageSpriteDef;
/** 풀어 놓은 PNG (이름 → RGBA 픽셀). renderer.ts 가 정의의 images 를 풀어 넘긴다 */
export type DecodedImages = Record<string, { width: number; height: number; data: Uint8ClampedArray }>;

/** 스프라이트 아틀라스: 픽셀아트와 PNG 조각을 모두 한 텍스처에 (사이 1px 투명 여백). PNG 는 조각마다 따로 복사해 옆 조각 색이 번지지 않는다.
 *  smooth 조각은 투명 픽셀의 색을 이웃 불투명 색으로 채운다 (투명도는 0 그대로): 선형 보간이 투명 칸의 검정을 섞어 가장자리가 어둡게 번지지 않게 */
export function buildAtlas(sprites: AtlasSprite[], images: DecodedImages) {
  const size = (sp: AtlasSprite) => ("image" in sp ? [sp.frame[2], sp.frame[3]] : [sp.pixels[0].length, sp.pixels.length]);
  const aw = Math.max(1024, ...sprites.map((sp) => size(sp)[0] + 2)); // 넓은 그림도 한 줄에 들어가게
  const rects = new Map<AtlasSprite, [number, number, number, number]>();
  let x = 1, y = 1, rowH = 0;
  for (const sp of sprites) {
    const [w, h] = size(sp);
    if (x + w + 1 > aw) (x = 1), (y += rowH + 1), (rowH = 0);
    rects.set(sp, [x, y, w, h]);
    x += w + 1;
    rowH = Math.max(rowH, h);
  }
  let ah = 1;
  while (ah < y + rowH + 1) ah *= 2;
  const data = new Uint8Array(aw * ah * 4);
  for (const [sp, [ax, ay, w, h]] of rects) {
    if ("image" in sp) {
      const im = images[sp.image];
      if (!im) continue; // 풀지 못한 이미지는 투명하게 남긴다 (renderer.ts 가 오류를 알린다)
      const [fx, fy] = sp.frame;
      for (let py = 0; py < h; py++) data.set(im.data.subarray(((fy + py) * im.width + fx) * 4, ((fy + py) * im.width + fx + w) * 4), ((ay + py) * aw + ax) * 4);
      if (sp.smooth) bleed(data, aw, ax, ay, w, h);
      continue;
    }
    sp.pixels.forEach((row, py) =>
      [...row].forEach((ch, px) => {
        if (ch === ".") return;
        const [r, g, b, a] = parseColor(sp.palette[ch]);
        const i = ((ay + py) * aw + ax + px) * 4;
        data.set([Math.round(r * 255), Math.round(g * 255), Math.round(b * 255), Math.round(a * 255)], i);
      }),
    );
  }
  return { W: aw, H: ah, data, rects };
}

/** 칸 (ax, ay, w, h) 안의 투명 픽셀 색을 불투명 이웃의 평균으로 채운다 (몇 번 퍼뜨린다, 투명도는 그대로) */
const BLEED_PASSES = 4;
function bleed(data: Uint8Array, aw: number, ax: number, ay: number, w: number, h: number) {
  const done = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) done[y * w + x] = data[((ay + y) * aw + ax + x) * 4 + 3] > 0 ? 1 : 0;
  for (let pass = 0; pass < BLEED_PASSES; pass++) {
    const next = done.slice();
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (done[y * w + x]) continue;
        let r = 0, g = 0, b = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h || !done[ny * w + nx]) continue;
            const j = ((ay + ny) * aw + ax + nx) * 4;
            r += data[j], g += data[j + 1], b += data[j + 2], n++;
          }
        if (!n) continue;
        const i = ((ay + y) * aw + ax + x) * 4;
        data[i] = Math.round(r / n), data[i + 1] = Math.round(g / n), data[i + 2] = Math.round(b / n);
        next[y * w + x] = 1;
      }
    done.set(next);
  }
}

/**
 * present: "canvas" = WebGPU 캔버스에 바로 출력 (기본). "readback" = WebGPU 로 텍스처에 그린 뒤 픽셀을 읽어 2D 캔버스에 옮긴다.
 * readback 은 캔버스 출력이 안 되는 소프트웨어 GPU 환경(CI 의 헤드리스 브라우저)용이다. 그리기는 똑같이 WebGPU 가 한다.
 */
export async function createWebGpuRenderer(
  canvas: HTMLCanvasElement,
  sprites: AtlasSprite[],
  images: DecodedImages,
  onLost?: (reason: string) => void,
  present: "canvas" | "readback" = "canvas",
  post?: PostDef,
) {
  const gpu = navigator.gpu;
  if (!gpu) return null;
  const adapter = await gpu.requestAdapter();
  if (!adapter) return null;
  const device = await adapter.requestDevice();
  const format: GPUTextureFormat = present === "readback" ? "rgba8unorm" : gpu.getPreferredCanvasFormat();
  // 실패할 수 있는 준비(셰이더·파이프라인)를 캔버스를 잡기 전에 끝낸다
  device.pushErrorScope("validation");
  const module = device.createShaderModule({ code: SHADER });
  const attrs: GPUVertexAttribute[] = [0, 1, 2, 3].map((l) => ({ shaderLocation: l, offset: l * 16, format: "float32x4" as GPUVertexFormat }));
  attrs.push({ shaderLocation: 4, offset: 64, format: "float32x2" }, { shaderLocation: 5, offset: 72, format: "float32x4" });
  // 섞는 방식마다 파이프라인 하나 (셰이더·바인드 그룹은 같다). 셰이더가 미리 곱한 알파를 내므로 색 식만 다르다
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: STAGE.VERTEX | STAGE.FRAGMENT, buffer: {} },
      { binding: 1, visibility: STAGE.FRAGMENT, texture: {} },
      { binding: 2, visibility: STAGE.FRAGMENT, sampler: {} },
      { binding: 3, visibility: STAGE.FRAGMENT, sampler: {} },
    ],
  });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const pipelines = await Promise.all(
    BLEND_MODES.map((b) =>
      device.createRenderPipelineAsync({
        layout: pipelineLayout,
        vertex: { module, entryPoint: "vs", buffers: [{ arrayStride: FLOATS * 4, stepMode: "instance", attributes: attrs }] },
        fragment: { module, entryPoint: "fs", targets: [{ format, blend: { color: BLEND_COLOR[b], alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" } } }] },
        primitive: { topology: "triangle-strip" },
      }),
    ),
  );
  const postFx = post ? await createPost(device, format, canvas.width, canvas.height, post) : null;
  const err = await device.popErrorScope();
  if (err) throw new Error(`WebGPU 파이프라인 오류: ${err.message}`);
  // 출력: WebGPU 캔버스, 또는 (readback) 텍스처 → 버퍼 → 2D 캔버스
  const ctx = present === "canvas" ? (canvas.getContext("webgpu") as GPUCanvasContext | null) : null;
  const ctx2d = present === "readback" ? canvas.getContext("2d") : null;
  if (present === "canvas" ? !ctx : !ctx2d) {
    device.destroy();
    throw new Error(`캔버스에서 ${present === "canvas" ? "WebGPU" : "2D"} 컨텍스트를 얻지 못했다`);
  }
  ctx?.configure({ device, format, alphaMode: "opaque" });
  // 캔버스(출력) 크기는 창에 맞춰 바뀐다 (browser.ts). 출력 크기에 묶인 자원은 크기가 바뀌면 다시 만든다
  let cw = 0, ch = 0;
  let rowBytes = 0; // copyTextureToBuffer 는 줄 길이가 256 의 배수여야 한다
  let target: GPUTexture | null = null;
  let readBuf: GPUBuffer | null = null;
  let reading = false; // 읽는 중이면 다음 프레임은 건너뛴다
  device.addEventListener("uncapturederror", (e) => console.error("WebGPU 오류:", (e as GPUUncapturedErrorEvent).error.message));
  let lost = false;
  void device.lost.then((info) => {
    lost = true;
    onLost?.(`WebGPU 장치를 잃었다: ${info.message}`);
  });

  let atlas = buildAtlas(sprites, images);
  let texture: GPUTexture;
  const sampler = device.createSampler({ magFilter: "nearest", minFilter: "nearest" });
  const smoothSampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  const uniform = device.createBuffer({ size: 16, usage: BUF.UNIFORM | BUF.COPY_DST });
  let bind: GPUBindGroup;
  const upload = () => {
    texture?.destroy();
    texture = device.createTexture({ size: [atlas.W, atlas.H], format: "rgba8unorm", usage: TEX.TEXTURE_BINDING | TEX.COPY_DST });
    device.queue.writeTexture({ texture }, atlas.data, { bytesPerRow: atlas.W * 4 }, [atlas.W, atlas.H]);
    bind = device.createBindGroup({
      layout,
      entries: [{ binding: 0, resource: { buffer: uniform } }, { binding: 1, resource: texture.createView() }, { binding: 2, resource: sampler }, { binding: 3, resource: smoothSampler }],
    });
  };
  upload();

  const size = new Float32Array(4); // 화면 크기 (바뀔 때만 GPU 에 쓴다)
  let instances = new Float32Array(FLOATS * 1024);
  let vbuf = device.createBuffer({ size: instances.byteLength, usage: BUF.VERTEX | BUF.COPY_DST });

  // 글자 겹: 글자 묶음마다 출력 크기 2D 캔버스 하나 → 텍스처 하나 (보통 1~2개). box: 지난번에 그린 영역 (출력 px)
  type Box = [number, number, number, number];
  const layers: { canvas: HTMLCanvasElement; g: CanvasRenderingContext2D; texture: GPUTexture; bind: GPUBindGroup; key: string; box: Box | null }[] = [];
  const resize = () => {
    if (canvas.width === cw && canvas.height === ch) return;
    cw = canvas.width;
    ch = canvas.height;
    for (const l of layers) l.texture.destroy();
    layers.length = 0;
    if (present === "readback") {
      target?.destroy();
      readBuf?.destroy();
      rowBytes = Math.ceil((cw * 4) / 256) * 256;
      target = device.createTexture({ size: [cw, ch], format, usage: TEX.RENDER_ATTACHMENT | TEX.COPY_SRC });
      readBuf = device.createBuffer({ size: rowBytes * ch, usage: BUF.MAP_READ | BUF.COPY_DST });
    }
  };
  resize();
  const textLayer = (i: number) => {
    while (layers.length <= i) {
      const c = document.createElement("canvas");
      c.width = cw;
      c.height = ch;
      const texture = device.createTexture({
        size: [cw, ch],
        format: "rgba8unorm",
        usage: TEX.TEXTURE_BINDING | TEX.COPY_DST,
      });
      const tb = device.createBindGroup({
        layout,
        entries: [{ binding: 0, resource: { buffer: uniform } }, { binding: 1, resource: texture.createView() }, { binding: 2, resource: sampler }, { binding: 3, resource: smoothSampler }],
      });
      layers.push({ canvas: c, g: c.getContext("2d", { willReadFrequently: true })!, texture, bind: tb, key: "", box: null });
    }
    return layers[i];
  };
  // 글자 너비는 글꼴 크기만으로 정해진다 (변환·캔버스 크기와 무관) → 따로 둔 작은 캔버스로 잰다
  const measureText = measurer(document.createElement("canvas").getContext("2d")!);

  // 인스턴스 하나를 쓴다. 명령마다 불리므로 배열을 새로 만들지 않게 값을 낱개로 받는다 (색만 parseColor 가 돌려준 배열 그대로)
  const put = (n: number, x: number, y: number, w: number, h: number, u0: number, v0: number, u1: number, v1: number, c1: readonly number[], c2: readonly number[], mode: number, param: number, alpha = 1, angle = 0) => {
    if ((n + 1) * FLOATS > instances.length) {
      const bigger = new Float32Array(instances.length * 2);
      bigger.set(instances);
      instances = bigger;
    }
    const o = n * FLOATS, a = instances;
    a[o] = x, a[o + 1] = y, a[o + 2] = w, a[o + 3] = h;
    a[o + 4] = u0, a[o + 5] = v0, a[o + 6] = u1, a[o + 7] = v1;
    a[o + 8] = c1[0], a[o + 9] = c1[1], a[o + 10] = c1[2], a[o + 11] = c1[3];
    a[o + 12] = c2[0], a[o + 13] = c2[1], a[o + 14] = c2[2], a[o + 15] = c2[3];
    a[o + 16] = mode;
    a[o + 17] = param;
    // 돌리기: 각도는 도 (시계 방향). 여기는 렌더러라 Math.cos 를 쓴다 (화면에만 쓰이고 상태·해시와 무관)
    const rad = (angle * Math.PI) / 180;
    a[o + 18] = angle ? Math.cos(rad) : 1, a[o + 19] = angle ? Math.sin(rad) : 0, a[o + 20] = alpha, a[o + 21] = angle ? 1 : 0;
  };

  return {
    kind: "webgpu" as const,
    adapter, // 어댑터를 붙잡아 둔다 (일부 구현에서 참조가 사라지면 장치를 잃는다)
    measure: measureText,
    draw(frame: Frame) {
      if (lost || reading) return;
      resize();
      const sx = cw / frame.width, sy = ch / frame.height; // 게임 좌표 → 출력 픽셀
      // 새 스프라이트(다른 씬 정의 등)가 나오면 아틀라스를 다시 만든다
      const missing = new Set<AtlasSprite>();
      for (const c of frame.cmds) if (c.k === "sprite" && !atlas.rects.has(c.sprite)) missing.add(c.sprite);
      if (missing.size) {
        atlas = buildAtlas([...atlas.rects.keys(), ...missing], images);
        upload();
      }
      // 명령 → 인스턴스. 바인드(아틀라스/글자 겹)나 섞는 방식이 바뀌는 곳에서 드로 콜을 나눈다
      let n = 0;
      const batches: { bind: GPUBindGroup; pipe: GPURenderPipeline; start: number; count: number }[] = [];
      const mark = (b: GPUBindGroup, blend?: Blend) => {
        const pipe = pipelines[blend ? Math.max(0, BLEND_MODES.indexOf(blend)) : 0], last = batches[batches.length - 1];
        if (last && last.bind === b && last.pipe === pipe) last.count++;
        else batches.push({ bind: b, pipe, start: n, count: 1 });
      };
      const none = [0, 0, 0, 0];
      let layerIndex = 0;
      let group: DrawCmd[] = [];
      // 글자 묶음이 차지하는 대략의 영역. 뒤 명령이 이 영역과 겹칠 때만 묶음을 닫는다 (HUD 아이콘 옆 글자는 한 겹으로)
      let gx0 = Infinity, gy0 = Infinity, gx1 = -Infinity, gy1 = -Infinity;
      const ripples: number[] = []; // 후처리 파문 (x, y, 반지름, 세기)
      const flushText = () => {
        if (!group.length) return;
        const layer = textLayer(layerIndex++);
        const key = `${sx},${sy}:${JSON.stringify(group)}`; // 배율이 바뀌어도 다시 그린다
        if (layer.key !== key) {
          // 바뀐 글자만 다시 그려 올린다 (보통 HUD 는 점수가 바뀔 때만). 출력 해상도로 그려 글자가 선명하다
          // 올리는 영역은 지난번 영역 ∪ 이번 영역만 (출력이 커도 HUD 점수 한 줄이면 작은 사각형 하나)
          const x0 = Math.max(0, Math.floor((gx0 - 4) * sx)), y0 = Math.max(0, Math.floor((gy0 - 4) * sy));
          const x1 = Math.min(cw, Math.ceil((gx1 + 4) * sx)), y1 = Math.min(ch, Math.ceil((gy1 + 4) * sy));
          const box: Box | null = x1 > x0 && y1 > y0 ? [x0, y0, x1, y1] : null;
          const prev = layer.box;
          const u = prev && box ? [Math.min(prev[0], box[0]), Math.min(prev[1], box[1]), Math.max(prev[2], box[2]), Math.max(prev[3], box[3])] : (prev ?? box);
          if (u) {
            const [ux, uy, uw, uh] = [u[0], u[1], u[2] - u[0], u[3] - u[1]];
            const g = layer.g;
            g.save();
            g.clearRect(ux, uy, uw, uh);
            g.beginPath();
            g.rect(ux, uy, uw, uh);
            g.clip(); // 올리는 영역 밖에는 그리지 않는다 (캔버스와 텍스처가 늘 같게)
            g.setTransform(sx, 0, 0, sy, 0, 0);
            for (const c of group) if (c.k === "text") drawText(g, c);
            g.restore();
            // 픽셀을 CPU 로 읽어 올린다. copyExternalImageToTexture 는 일부 환경(소프트웨어 GPU 등)에서 장치를 잃게 만든다
            const img = layer.g.getImageData(ux, uy, uw, uh);
            device.queue.writeTexture({ texture: layer.texture, origin: [ux, uy] }, img.data, { bytesPerRow: uw * 4 }, [uw, uh]);
          }
          layer.box = box;
          layer.key = key;
        }
        mark(layer.bind);
        put(n++, 0, 0, frame.width, frame.height, 0, 0, 1, 1, none, none, 1, 0);
        group = [];
        gx0 = gy0 = Infinity;
        gx1 = gy1 = -Infinity;
      };
      // angle: 돌린 사각형은 가운데에서 대각선 절반보다 넉넉한 (w + h) / 2 만큼을 차지하는 것으로 본다
      const overlapsText = (x: number, y: number, w: number, h: number, angle = 0) => {
        const mx = angle ? h / 2 : 0, my = angle ? w / 2 : 0;
        return x - mx < gx1 && x + w + mx > gx0 && y - my < gy1 && y + h + my > gy0;
      };
      for (const c of frame.cmds) {
        if (c.k === "ripple") {
          if (ripples.length < MAX_RIPPLES * 4) ripples.push(c.x, c.y, c.r, c.strength);
          continue;
        }
        if (c.k === "text") {
          const w = measureText(c.text, c.size);
          const x0 = c.align === "center" ? c.x - w / 2 : c.x;
          gx0 = Math.min(gx0, x0 - 2);
          gx1 = Math.max(gx1, x0 + w + c.size / 10 + 2);
          gy0 = Math.min(gy0, c.y - c.size * 1.2);
          gy1 = Math.max(gy1, c.y + c.size * 0.4 + c.size / 10);
          group.push(c);
          continue;
        }
        if (c.k === "rect") {
          if (group.length && overlapsText(c.x, c.y, c.w, c.h, c.angle)) flushText();
          const col = parseColor(c.color);
          mark(bind, c.blend);
          put(n++, c.x, c.y, c.w, c.h, 0, 0, 0, 0, col, col, 0, 0, c.alpha, c.angle);
        } else if (c.k === "circle") {
          const d = c.r * 2;
          if (group.length && overlapsText(c.x - c.r, c.y - c.r, d, d)) flushText();
          const col = parseColor(c.color);
          mark(bind, c.blend);
          put(n++, c.x - c.r, c.y - c.r, d, d, 0, 0, 0, 0, col, col, 2, c.ring ?? 0, c.alpha);
        } else if (c.k === "line") {
          const hw = c.width / 2 + 1; // 끝점 상자 + 반폭 + 1px 여백
          const x = Math.min(c.x, c.x2) - hw, y = Math.min(c.y, c.y2) - hw, w = Math.abs(c.x2 - c.x) + hw * 2, h = Math.abs(c.y2 - c.y) + hw * 2;
          if (group.length && overlapsText(x, y, w, h)) flushText();
          const col = parseColor(c.color);
          mark(bind, c.blend);
          put(n++, x, y, w, h, c.x, c.y, c.x2, c.y2, col, col, 3, c.width / 2, c.alpha);
        } else if (c.k === "sprite") {
          if (group.length && overlapsText(c.x, c.y, c.w, c.h, c.angle)) flushText();
          const [ax, ay, w, h] = atlas.rects.get(c.sprite)!;
          const u0 = ax / atlas.W, u1 = (ax + w) / atlas.W, v0 = ay / atlas.H, v1 = (ay + h) / atlas.H;
          mark(bind, c.blend);
          put(n++, c.x, c.y, c.w, c.h, c.flip ? u1 : u0, v0, c.flip ? u0 : u1, v1, none, none, 1, "image" in c.sprite && c.sprite.smooth ? 1 : 0, c.alpha, c.angle);
        } else {
          if (group.length && overlapsText(c.x, c.y, c.w, c.h)) flushText();
          const k = c.colors.length - 1;
          for (let i = 0; i < k; i++) {
            const y0 = c.y + (c.h * i) / k, y1 = c.y + (c.h * (i + 1)) / k;
            mark(bind);
            put(n++, c.x, y0, c.w, y1 - y0, 0, 0, 0, 0, parseColor(c.colors[i]), parseColor(c.colors[i + 1]), 0, 0);
          }
        }
      }
      flushText();
      if (vbuf.size < n * FLOATS * 4) {
        vbuf.destroy();
        vbuf = device.createBuffer({ size: instances.byteLength, usage: BUF.VERTEX | BUF.COPY_DST });
      }
      if (frame.width !== size[0] || frame.height !== size[1] || sx !== size[2]) {
        size[0] = frame.width;
        size[1] = frame.height;
        size[2] = sx;
        device.queue.writeBuffer(uniform, 0, size);
      }
      if (n) device.queue.writeBuffer(vbuf, 0, instances, 0, n * FLOATS);
      const enc = device.createCommandEncoder();
      const out = target ?? ctx!.getCurrentTexture();
      const pass = enc.beginRenderPass({
        colorAttachments: [{ view: (postFx?.sceneFor(out.width, out.height) ?? out).createView(), loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
      });
      pass.setVertexBuffer(0, vbuf);
      let pipe: GPURenderPipeline | null = null;
      for (const b of batches) {
        if (b.pipe !== pipe) pass.setPipeline((pipe = b.pipe));
        pass.setBindGroup(0, b.bind);
        pass.draw(4, b.count, 0, b.start);
      }
      pass.end();
      postFx?.run(enc, out, frame.width, frame.height, ripples);
      if (target && readBuf) enc.copyTextureToBuffer({ texture: target }, { buffer: readBuf, bytesPerRow: rowBytes }, [cw, ch]);
      device.queue.submit([enc.finish()]);
      if (target && readBuf && ctx2d) {
        reading = true;
        const buf = readBuf, w = cw, h = ch, row = rowBytes; // 읽는 사이 크기가 바뀌어도 이번 결과는 이번 크기로
        void buf.mapAsync(1 /* GPUMapMode.READ */).then(() => {
          const src = new Uint8Array(buf.getMappedRange());
          const img = ctx2d.createImageData(w, h);
          for (let y = 0; y < h; y++) img.data.set(src.subarray(y * row, y * row + w * 4), y * w * 4);
          buf.unmap();
          ctx2d.putImageData(img, 0, 0);
          reading = false;
        }, () => void (reading = false)); // 장치를 잃으면 거부된다 (그때는 lost 가 그리기를 막는다)
      }
    },
  };
}
