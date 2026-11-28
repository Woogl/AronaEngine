// 화면 후처리 (game.json post): 화면 텍스처 → 블룸(밝은 부분을 반 해상도로 뽑아 가로·세로로 두 번 흐림) → 합성(파문·색수차·블룸·비네트·스캔라인).
// render-webgpu.ts 가 화면을 scene 텍스처에 그린 뒤 run() 으로 최종 출력에 옮긴다. 렌더 전용이라 시뮬레이션·해시와 무관.
import type { PostDef } from "../sim/types.ts";

export const MAX_RIPPLES = 8; // 동시에 보이는 파문 수 (넘치면 최근 것만)

const SHADER = /* wgsl */ `
struct Post {
  size: vec2f, threshold: f32, strength: f32,
  radius: f32, vignette: f32, scanlines: f32, aberration: f32,
  count: f32, p0: f32, p1: f32, p2: f32,
  ripples: array<vec4f, ${MAX_RIPPLES}>, // x, y, 반지름, 세기 (화면 px)
};
@group(0) @binding(0) var<uniform> u: Post;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var glow: texture_2d<f32>;

struct FOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) vi: u32) -> FOut {
  let p = vec2f(f32((vi << 1u) & 2u), f32(vi & 2u)); // 화면을 덮는 삼각형 하나
  var o: FOut;
  o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
  o.uv = vec2f(p.x, 1.0 - p.y);
  return o;
}
fn tap(uv: vec2f) -> vec3f { return textureSampleLevel(src, samp, uv, 0.0).rgb; }
@fragment fn bright(o: FOut) -> @location(0) vec4f {
  let c = tap(o.uv);
  return vec4f(c * smoothstep(u.threshold, u.threshold + 0.2, max(c.r, max(c.g, c.b))), 1.0);
}
fn blur(uv: vec2f, dir: vec2f) -> vec4f {
  let step = dir * (u.radius / 4.0) / u.size;
  var c = tap(uv) * 0.227;
  let w = array<f32, 4>(0.195, 0.122, 0.054, 0.016);
  for (var i = 0; i < 4; i++) {
    let d = step * f32(i + 1);
    c += (tap(uv + d) + tap(uv - d)) * w[i];
  }
  return vec4f(c, 1.0);
}
@fragment fn blurX(o: FOut) -> @location(0) vec4f { return blur(o.uv, vec2f(1.0, 0.0)); }
@fragment fn blurY(o: FOut) -> @location(0) vec4f { return blur(o.uv, vec2f(0.0, 1.0)); }
@fragment fn composite(o: FOut) -> @location(0) vec4f {
  var p = o.uv * u.size;
  for (var i = 0; i < i32(u.count); i++) {
    let r = u.ripples[i];
    let d = p - r.xy;
    let l = max(length(d), 0.001);
    let x = (l - r.z) / 28.0; // 고리 두께 28px
    if (abs(x) < 1.0) { p -= d / l * r.w * sin(x * 3.14159) * (1.0 - abs(x)); }
  }
  let uv = p / u.size;
  let off = (uv - 0.5) * 2.0 * u.aberration / u.size; // 가장자리에서 aberration px
  var c = vec3f(tap(uv + off).r, tap(uv).g, tap(uv - off).b) + textureSampleLevel(glow, samp, uv, 0.0).rgb * u.strength;
  let v = uv - 0.5;
  c *= 1.0 - u.vignette * smoothstep(0.1, 0.5, dot(v, v));
  c *= 1.0 - u.scanlines * (0.5 + 0.5 * sin(o.uv.y * u.size.y * 2.0944)); // 게임 좌표 3px 주기 (출력 해상도와 무관하게 같은 모양)
  return vec4f(c, 1.0);
}
`;

// WebGPU 사용 플래그 (사양의 값)
const BUF_COPY_DST = 8, BUF_UNIFORM = 64;
const TEX_TEXTURE_BINDING = 4, TEX_RENDER_ATTACHMENT = 16;
const STAGE_FRAGMENT = 2;

/** 후처리 준비. sceneFor: 화면을 그릴 텍스처, run: 그 텍스처를 후처리해 out 에 그린다 */
export async function createPost(device: GPUDevice, format: GPUTextureFormat, width: number, height: number, post: PostDef) {
  const module = device.createShaderModule({ code: SHADER });
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: STAGE_FRAGMENT, buffer: { type: "uniform" } },
      { binding: 1, visibility: STAGE_FRAGMENT, texture: {} },
      { binding: 2, visibility: STAGE_FRAGMENT, sampler: {} },
      { binding: 3, visibility: STAGE_FRAGMENT, texture: {} },
    ],
  });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const pipe = (entryPoint: string) =>
    device.createRenderPipelineAsync({
      layout: pipelineLayout,
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint, targets: [{ format }] },
      primitive: { topology: "triangle-list" },
    });
  const [bright, blurX, blurY, composite] = await Promise.all(["bright", "blurX", "blurY", "composite"].map(pipe));
  const tex = (w: number, h: number) => device.createTexture({ size: [w, h], format, usage: TEX_TEXTURE_BINDING | TEX_RENDER_ATTACHMENT });
  const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
  const uniform = device.createBuffer({ size: (12 + MAX_RIPPLES * 4) * 4, usage: BUF_UNIFORM | BUF_COPY_DST });
  const group = (src: GPUTexture, glow: GPUTexture) =>
    device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer: uniform } },
        { binding: 1, resource: src.createView() },
        { binding: 2, resource: sampler },
        { binding: 3, resource: glow.createView() }, // 같은 패스의 그리기 대상과 겹치지 않게 고른다
      ],
    });
  // 텍스처는 출력 크기를 따라간다 (캔버스 크기가 바뀌면 다시 만든다)
  let scene!: GPUTexture, glowA!: GPUTexture, glowB!: GPUTexture;
  let gBright!: GPUBindGroup, gBlurX!: GPUBindGroup, gBlurY!: GPUBindGroup, gComposite!: GPUBindGroup;
  const resize = (w: number, h: number) => {
    if (scene && scene.width === w && scene.height === h) return;
    for (const t of [scene, glowA, glowB]) t?.destroy();
    scene = tex(w, h);
    glowA = tex(Math.max(1, Math.ceil(w / 2)), Math.max(1, Math.ceil(h / 2))); // 블룸 반 해상도 (A↔B 번갈아 흐림)
    glowB = tex(glowA.width, glowA.height);
    [gBright, gBlurX, gBlurY, gComposite] = [group(scene, glowB), group(glowA, scene), group(glowB, scene), group(scene, glowA)];
  };
  resize(width, height);
  const bloom = post.bloom;
  const data = new Float32Array(12 + MAX_RIPPLES * 4);

  const draw = (enc: GPUCommandEncoder, pipeline: GPURenderPipeline, bind: GPUBindGroup, to: GPUTexture) => {
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: to.createView(), loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } }] });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bind);
    pass.draw(3);
    pass.end();
  };

  return {
    /** 화면을 그릴 텍스처 (출력 크기에 맞춰 준비) */
    sceneFor(w: number, h: number) {
      resize(w, h);
      return scene;
    },
    /** ripples: [x, y, 반지름, 세기, ...] 화면 px */
    run(enc: GPUCommandEncoder, out: GPUTexture, w: number, h: number, ripples: number[]) {
      resize(out.width, out.height);
      data.set([w, h, bloom?.threshold ?? 0.6, bloom?.strength ?? 0, bloom?.radius ?? 8, post.vignette ?? 0, post.scanlines ?? 0, post.aberration ?? 0, ripples.length / 4, 0, 0, 0]);
      data.fill(0, 12);
      data.set(ripples, 12);
      device.queue.writeBuffer(uniform, 0, data);
      if (bloom) {
        draw(enc, bright, gBright, glowA);
        for (let i = 0; i < 2; i++) {
          draw(enc, blurX, gBlurX, glowB);
          draw(enc, blurY, gBlurY, glowA);
        }
      }
      draw(enc, composite, gComposite, out);
    },
  };
}
