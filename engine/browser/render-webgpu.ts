// WebGPU 렌더러 (유일한 렌더러): 그리기 목록(draw.ts)을 인스턴스 사각형으로 그린다. 스프라이트는 아틀라스 텍스처 한 장(render-atlas.ts), 원·선·삼각형은 셰이더(render-shader.ts) 거리 계산.
// 글자(HUD)는 2D 캔버스에 그려 텍스처로 올리고, 명령 순서 그대로 화면 크기 사각형으로 겹친다 (뒤 명령이 글자를 덮을 수 있게).
// post 가 있으면 화면을 텍스처에 그린 뒤 후처리(render-post.ts)를 거쳐 출력한다.
// 3D 그림을 쓰는 게임(use3d)은 깊이 버퍼와 멀티샘플(가장자리 계단 줄이기)을 붙이고 mesh 명령을 render-mesh.ts 가 같은 패스에 그린다. 2D 게임은 둘 다 없이 전과 같다.
// 2D 어둠(shade 명령)은 빛들을 따로 둔 빛 지도 텍스처에 더해 그린 뒤, 그 텍스처를 화면에 곱한다.
// WebGPU 를 쓸 수 없으면 null (renderer.ts → 미지원 안내).
import { createPost, MAX_RIPPLES } from "./render-post.ts";
import { buildAtlas, parseColor, type AtlasSprite, type DecodedImages } from "./render-atlas.ts";
import { createMeshRenderer, DEPTH_FORMAT, type DecodedModels, type MeshCmd } from "./render-mesh.ts";
import { SHADER } from "./render-shader.ts";
import { drawText, measurer } from "./text-layer.ts";
import { BLEND_MODES, type DrawCmd, type Frame, type PostLook } from "../sim/draw.ts";
import type { Blend } from "../sim/types.ts";
import { clamp } from "../sim/math.ts";

/** 3D 그리기 코드를 싣는가. 빌드가 3D 그림·지형이 없으면 false 를 넣는다 (engine/browser/parts.ts) */
declare const ARONA_3D: boolean | undefined;


/** 섞는 방식 (그리기 명령 blend, 없으면 normal) → 색 섞기 식. 원본 색은 미리 곱한 알파. 파이프라인은 BLEND_MODES 순서 */
const BLEND_COLOR: Record<Blend, GPUBlendComponent> = {
  normal: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }, // 덮기
  add: { srcFactor: "one", dstFactor: "one" }, // 더하기: 빛·네온·불꽃 (겹칠수록 밝다)
  multiply: { srcFactor: "dst", dstFactor: "one-minus-src-alpha" }, // 곱하기: 그림자·물감 (겹칠수록 어둡다)
  screen: { srcFactor: "one", dstFactor: "one-minus-src" }, // 스크린: 부드러운 빛 (하양을 넘지 않게 밝힌다)
};

// WebGPU 사용 플래그 (사양의 값. TS 표준 타입에 상수가 없어 여기 둔다)
const BUF = { MAP_READ: 1, COPY_SRC: 4, COPY_DST: 8, VERTEX: 32, UNIFORM: 64, QUERY_RESOLVE: 512 };
const TEX = { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, RENDER_ATTACHMENT: 16 };
/** 3D 를 쓰는 게임의 멀티샘플 수 */
const SAMPLES_3D = 4;
const STAGE = { VERTEX: 1, FRAGMENT: 2 };
/** GPU 시각을 적는 칸 수: 첫 패스의 시작 하나 + 패스마다 끝 하나 (한 프레임에 패스가 이보다 많으면 앞의 것들만 잰다) */
const STAMPS = 16;

const FLOATS = 26; // 인스턴스 하나: rect 4 + uv 4 + color 4 + color2 4 + mode 2 + turn 4 + color3 4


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
  post = false, // 후처리 패스를 둘까 (게임이 post·셰이더 화면 전환을 쓸 때)
  use3d = false,
  models: DecodedModels = {},
) {
  const gpu = navigator.gpu;
  if (!gpu) return null;
  const adapter = await gpu.requestAdapter();
  if (!adapter) return null;
  // GPU 시간 재기(timestamp-query)는 되는 기기에서만 켠다 (안 되면 gpuMs 는 늘 0)
  const timed = adapter.features.has("timestamp-query");
  const device = await adapter.requestDevice(timed ? { requiredFeatures: ["timestamp-query"] } : {});
  const format: GPUTextureFormat = present === "readback" ? "rgba8unorm" : gpu.getPreferredCanvasFormat();
  // 실패할 수 있는 준비(셰이더·파이프라인)를 캔버스를 잡기 전에 끝낸다
  device.pushErrorScope("validation");
  const module = device.createShaderModule({ code: SHADER });
  const attrs: GPUVertexAttribute[] = [0, 1, 2, 3].map((l) => ({ shaderLocation: l, offset: l * 16, format: "float32x4" as GPUVertexFormat }));
  attrs.push({ shaderLocation: 4, offset: 64, format: "float32x2" }, { shaderLocation: 5, offset: 72, format: "float32x4" }, { shaderLocation: 6, offset: 88, format: "float32x4" });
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
  const samples = use3d ? SAMPLES_3D : 1;
  const pipelines = await Promise.all(
    BLEND_MODES.map((b) =>
      device.createRenderPipelineAsync({
        layout: pipelineLayout,
        vertex: { module, entryPoint: "vs", buffers: [{ arrayStride: FLOATS * 4, stepMode: "instance", attributes: attrs }] },
        fragment: { module, entryPoint: "fs", targets: [{ format, blend: { color: BLEND_COLOR[b], alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" } } }] },
        primitive: { topology: "triangle-strip" },
        multisample: { count: samples },
        // 3D 게임: 같은 패스에 깊이 버퍼가 붙는다. 2D 명령은 깊이를 보지도 쓰지도 않고 적힌 순서대로 덮는다
        ...(use3d ? { depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: "always" as GPUCompareFunction } } : {}),
      }),
    ),
  );
  // 빛 지도에 빛을 더하는 파이프라인 (멀티샘플·깊이 없이 출력 크기 텍스처에)
  const lightPipe = await device.createRenderPipelineAsync({
    layout: pipelineLayout,
    vertex: { module, entryPoint: "vs", buffers: [{ arrayStride: FLOATS * 4, stepMode: "instance", attributes: attrs }] },
    fragment: { module, entryPoint: "fs", targets: [{ format, blend: { color: BLEND_COLOR.add, alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" } } }] },
    primitive: { topology: "triangle-strip" },
  });
  const meshes = (typeof ARONA_3D === "undefined" || ARONA_3D) && use3d ? await createMeshRenderer(device, format, samples, models) : null;
  const postFx = post ? await createPost(device, format, canvas.width, canvas.height) : null;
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
  let multi: GPUTexture | null = null, depth: GPUTexture | null = null; // 3D 게임: 멀티샘플 색 텍스처와 깊이 텍스처
  let reading = false; // 읽는 중이면 다음 프레임은 건너뛴다
  let presented = 0; // 화면에 오른 프레임 수
  // GPU 시간: 프레임의 첫 패스 시작(0번 칸)과 패스마다의 끝(1번 칸부터 차례로)에 GPU 가 시각을 적고, 첫 시작과 마지막 끝의 차를 몇 프레임 뒤에 읽는다
  const stamps = timed ? device.createQuerySet({ type: "timestamp", count: STAMPS }) : null;
  const stampOut = timed ? device.createBuffer({ size: STAMPS * 8, usage: BUF.QUERY_RESOLVE | BUF.COPY_SRC }) : null;
  const stampReads = timed ? [0, 1, 2].map(() => ({ buf: device.createBuffer({ size: STAMPS * 8, usage: BUF.MAP_READ | BUF.COPY_DST }), busy: false })) : [];
  let gpuMs = 0; // GPU 가 가장 최근에 읽힌 프레임의 패스들을 그리는 데 쓴 시간 (못 재면 0)
  device.addEventListener("uncapturederror", (e) => console.error("WebGPU 오류:", (e as GPUUncapturedErrorEvent).error.message));
  let lost = false;
  void device.lost.then((info) => {
    lost = true;
    onLost?.(`WebGPU 장치를 잃었다: ${info.message}`);
  });

  const maxAtlas = device.limits.maxTextureDimension2D;
  let atlas = buildAtlas(sprites, images, maxAtlas);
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
  // 빛 지도: shade 명령마다 출력 크기 텍스처 하나 (보통 한 장)
  const lightMaps: { texture: GPUTexture; bind: GPUBindGroup }[] = [];
  const resize = () => {
    if (canvas.width === cw && canvas.height === ch) return;
    cw = canvas.width;
    ch = canvas.height;
    for (const l of [...layers, ...lightMaps]) l.texture.destroy();
    layers.length = lightMaps.length = 0;
    if (use3d) {
      multi?.destroy();
      depth?.destroy();
      multi = device.createTexture({ size: [cw, ch], format, sampleCount: samples, usage: TEX.RENDER_ATTACHMENT });
      depth = device.createTexture({ size: [cw, ch], format: DEPTH_FORMAT, sampleCount: samples, usage: TEX.RENDER_ATTACHMENT });
    }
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
  const lightMap = (i: number) => {
    while (lightMaps.length <= i) {
      const texture = device.createTexture({ size: [cw, ch], format, usage: TEX.TEXTURE_BINDING | TEX.RENDER_ATTACHMENT });
      const lb = device.createBindGroup({
        layout,
        entries: [{ binding: 0, resource: { buffer: uniform } }, { binding: 1, resource: texture.createView() }, { binding: 2, resource: sampler }, { binding: 3, resource: smoothSampler }],
      });
      lightMaps.push({ texture, bind: lb });
    }
    return lightMaps[i];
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
    a[o + 22] = a[o + 23] = a[o + 24] = a[o + 25] = 0;
  };
  /** 색 바꾸기 (tint·mix): 색을 mix 만큼 tint 로 (투명도는 그대로) */
  const tintOf = (col: readonly number[], c: { tint?: string; mix?: number }): readonly number[] => {
    if (!c.tint || !c.mix) return col;
    const t = parseColor(c.tint), m = clamp(c.mix, 0, 1);
    return [col[0] + (t[0] - col[0]) * m, col[1] + (t[1] - col[1]) * m, col[2] + (t[2] - col[2]) * m, col[3]];
  };
  /** 삼각형 하나: 꼭짓점 셋을 감싼 상자(가장자리를 부드럽게 깎을 1px 여유)에 그린다. 셋째 꼭짓점은 turn.xy, 셋째 색은 color3 */
  const putTri = (n: number, c: Extract<DrawCmd, { k: "tri" }>) => {
    const x0 = Math.min(c.x, c.x2, c.x3) - 1, y0 = Math.min(c.y, c.y2, c.y3) - 1;
    const x1 = Math.max(c.x, c.x2, c.x3) + 1, y1 = Math.max(c.y, c.y2, c.y3) + 1;
    const top = tintOf(parseColor(c.color), c), bottom = c.color2 ? tintOf(parseColor(c.color2), c) : top;
    const [c1, c2, c3] = (c.t ?? [0, 0, 0]).map((t) => top.map((v, k) => v + (bottom[k] - v) * t));
    put(n, x0, y0, x1 - x0, y1 - y0, c.x, c.y, c.x2, c.y2, c1, c2, 4, c.edges, c.alpha);
    const o = n * FLOATS, a = instances;
    a[o + 18] = c.x3, a[o + 19] = c.y3;
    a[o + 22] = c3[0], a[o + 23] = c3[1], a[o + 24] = c3[2], a[o + 25] = c3[3];
  };

  return {
    kind: "webgpu" as const,
    adapter, // 어댑터를 붙잡아 둔다 (일부 구현에서 참조가 사라지면 장치를 잃는다)
    measure: measureText,
    presented: () => presented,
    gpuMs: () => gpuMs,
    draw(frame: Frame) {
      if (lost || reading) return;
      resize();
      const sx = cw / frame.width, sy = ch / frame.height; // 게임 좌표 → 출력 픽셀
      // 새 스프라이트(다른 씬 정의 등)가 나오면 아틀라스를 다시 만든다
      const missing = new Set<AtlasSprite>();
      for (const c of frame.cmds) if (c.k === "sprite" && !atlas.rects.has(c.sprite)) missing.add(c.sprite);
      if (missing.size) {
        atlas = buildAtlas([...atlas.rects.keys(), ...missing], images, maxAtlas);
        upload();
      }
      // 명령 → 인스턴스. 바인드(아틀라스/글자 겹)나 섞는 방식이 바뀌는 곳에서 드로 콜을 나눈다
      let n = 0;
      // mesh: 같은 눈(view)으로 이어진 3D 명령 묶음의 번호 (meshBatches)
      const batches: ({ bind: GPUBindGroup; pipe: GPURenderPipeline; start: number; count: number } | { mesh: number })[] = [];
      const meshBatches: MeshCmd[][] = [];
      const mark = (b: GPUBindGroup, blend?: Blend) => {
        const pipe = pipelines[blend ? Math.max(0, BLEND_MODES.indexOf(blend)) : 0], last = batches[batches.length - 1];
        if (last && !("mesh" in last) && last.bind === b && last.pipe === pipe) last.count++;
        else batches.push({ bind: b, pipe, start: n, count: 1 });
      };
      const none = [0, 0, 0, 0];
      // 그림의 색 바꾸기 (tint·mix): 셰이더가 섞게 (rgb, 정도)를 준다 (단색 명령은 tintOf 로 미리 섞는다)
      type Tinted = { tint?: string; mix?: number };
      const swap = (c: Tinted): readonly number[] => {
        if (!c.tint || !c.mix) return none;
        const t = parseColor(c.tint);
        return [t[0], t[1], t[2], clamp(c.mix, 0, 1)];
      };
      let layerIndex = 0;
      let group: DrawCmd[] = [];
      // 글자 묶음이 차지하는 대략의 영역. 뒤 명령이 이 영역과 겹칠 때만 묶음을 닫는다 (HUD 아이콘 옆 글자는 한 겹으로)
      let gx0 = Infinity, gy0 = Infinity, gx1 = -Infinity, gy1 = -Infinity;
      const ripples: number[] = []; // 후처리 파문 (x, y, 반지름, 세기)
      const look: PostLook = {}; // 후처리 값: post 명령을 차례로 합친다
      const shades: { color: readonly number[]; start: number; count: number }[] = []; // 어둠마다: 어둠 색과 빛 인스턴스 구간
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
        if (c.k === "post") {
          const { k: _k, ...v } = c;
          Object.assign(look, v, { pixelate: Math.max(look.pixelate ?? 0, v.pixelate ?? 0) });
          continue;
        }
        if (c.k === "ripple") {
          if (ripples.length < MAX_RIPPLES * 4) ripples.push(c.x, c.y, c.r, c.strength);
          continue;
        }
        if (c.k === "shade") {
          flushText(); // 앞에 적힌 글자도 어두워진다
          // 빛은 본 패스에서 그리지 않는 인스턴스 (빛 지도 패스가 이 구간을 그린다). 그 뒤에 빛 지도를 화면에 곱하는 사각형 하나
          const start = n;
          for (const l of c.lights) {
            const col = parseColor(l.color);
            put(n++, l.x - l.r, l.y - l.r, l.r * 2, l.r * 2, 0, 0, 0, 0, col, col, 5, 0, l.alpha);
          }
          const map = lightMap(shades.push({ color: parseColor(c.color), start, count: n - start }) - 1);
          mark(map.bind, "multiply");
          put(n++, c.x, c.y, c.w, c.h, 0, 0, 1, 1, none, none, 1, 1);
          continue;
        }
        if (c.k === "mesh") {
          flushText(); // 입체는 앞에 적힌 글자 위에 그려진다
          const last = meshBatches[meshBatches.length - 1], tail = batches[batches.length - 1];
          if (last && tail && "mesh" in tail && last[0].view === c.view) last.push(c);
          else batches.push({ mesh: meshBatches.push([c]) - 1 });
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
          const col = tintOf(parseColor(c.color), c);
          mark(bind, c.blend);
          put(n++, c.x, c.y, c.w, c.h, 0, 0, 0, 0, col, col, 0, 0, c.alpha, c.angle);
        } else if (c.k === "circle") {
          const d = c.r * 2;
          if (group.length && overlapsText(c.x - c.r, c.y - c.r, d, d)) flushText();
          const col = tintOf(parseColor(c.color), c);
          mark(bind, c.blend);
          put(n++, c.x - c.r, c.y - c.r, d, d, 0, 0, 0, 0, col, col, 2, c.ring ?? 0, c.alpha);
        } else if (c.k === "line") {
          const hw = c.width / 2 + 1; // 끝점 상자 + 반폭 + 1px 여백
          const x = Math.min(c.x, c.x2) - hw, y = Math.min(c.y, c.y2) - hw, w = Math.abs(c.x2 - c.x) + hw * 2, h = Math.abs(c.y2 - c.y) + hw * 2;
          if (group.length && overlapsText(x, y, w, h)) flushText();
          const col = tintOf(parseColor(c.color), c);
          mark(bind, c.blend);
          put(n++, x, y, w, h, c.x, c.y, c.x2, c.y2, col, col, 3, c.width / 2, c.alpha);
        } else if (c.k === "tri") {
          const x = Math.min(c.x, c.x2, c.x3), y = Math.min(c.y, c.y2, c.y3);
          if (group.length && overlapsText(x, y, Math.max(c.x, c.x2, c.x3) - x, Math.max(c.y, c.y2, c.y3) - y)) flushText();
          mark(bind, c.blend);
          putTri(n++, c);
        } else if (c.k === "sprite") {
          if (group.length && overlapsText(c.x, c.y, c.w, c.h, c.angle)) flushText();
          const [rx, ry, rw, rh] = atlas.rects.get(c.sprite)!;
          const [ax, ay, w, h] = c.part ? [rx + c.part[0], ry + c.part[1], c.part[2], c.part[3]] : [rx, ry, rw, rh];
          const u0 = ax / atlas.W, u1 = (ax + w) / atlas.W, v0 = ay / atlas.H, v1 = (ay + h) / atlas.H;
          mark(bind, c.blend);
          const sw = swap(c);
          put(n++, c.x, c.y, c.w, c.h, c.flip ? u1 : u0, v0, c.flip ? u0 : u1, v1, sw, sw, 1, "image" in c.sprite && c.sprite.smooth ? 1 : 0, c.alpha, c.angle);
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
      if (frame.width !== size[0] || frame.height !== size[1] || sx !== size[2] || sy !== size[3]) {
        size[0] = frame.width;
        size[1] = frame.height;
        size[2] = sx;
        size[3] = sy;
        device.queue.writeBuffer(uniform, 0, size);
      }
      if (n) device.queue.writeBuffer(vbuf, 0, instances, 0, n * FLOATS);
      if (meshBatches.length) meshes?.prepare(meshBatches, frame.width, frame.height);
      const enc = device.createCommandEncoder();
      if (meshBatches.length) meshes?.shadows(enc); // 그림자 지도는 본 패스 전에
      // 이번 프레임의 시각을 읽어 올 버퍼 (셋 다 읽는 중이면 이번 프레임은 재지 않는다)
      const stampRead = stamps ? stampReads.find((r) => !r.busy) : undefined;
      let stamped = 0; // 시각을 적은 패스 수 (칸이 모자라면 그 뒤 패스는 재지 않는다)
      const stamp = (): GPURenderPassTimestampWrites | undefined => {
        if (!stamps || !stampRead || stamped >= STAMPS - 1) return undefined;
        stamped++;
        return { querySet: stamps, ...(stamped === 1 ? { beginningOfPassWriteIndex: 0 } : {}), endOfPassWriteIndex: stamped };
      };
      // 빛 지도: 어둠 색으로 지우고 빛을 더한다 (본 패스가 이 텍스처를 곱한다)
      shades.forEach((s, i) => {
        const [r, g, b] = s.color;
        const lp = enc.beginRenderPass({ colorAttachments: [{ view: lightMaps[i].texture.createView(), loadOp: "clear", storeOp: "store", clearValue: { r, g, b, a: 1 } }], timestampWrites: stamp() });
        if (s.count) {
          lp.setPipeline(lightPipe);
          lp.setVertexBuffer(0, vbuf);
          lp.setBindGroup(0, bind);
          lp.draw(4, s.count, 0, s.start);
        }
        lp.end();
      });
      const out = target ?? ctx!.getCurrentTexture();
      const shown = (postFx?.sceneFor(out.width, out.height) ?? out).createView();
      // 3D 게임은 멀티샘플 텍스처에 그려 shown 으로 내리고 깊이 버퍼를 붙인다. 패스를 새로 열면 색은 이어 그리고 깊이만 지운다
      const begin = (first: boolean) =>
        enc.beginRenderPass({
          colorAttachments: [{ view: multi ? multi.createView() : shown, ...(multi ? { resolveTarget: shown } : {}), loadOp: first ? "clear" : "load", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
          ...(depth ? { depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "discard" } } : {}),
          timestampWrites: stamp(),
        });
      let pass = begin(true);
      let pipe: GPURenderPipeline | null = null;
      let flat = false; // 2D 인스턴스 버퍼가 0번 자리에 걸려 있는가
      let deep: MeshCmd["view"] | undefined; // 이 패스에 이미 그린 3D 묶음의 눈
      for (const b of batches) {
        if ("mesh" in b) {
          if (!meshes) continue;
          // 다른 눈의 3D 묶음(겹친 3D 씬)은 앞 묶음의 깊이에 가려지지 않게 새 패스에서 깊이를 지우고 그린다
          const view = meshBatches[b.mesh][0].view;
          if (deep && deep !== view) (pass.end(), (pass = begin(false)));
          meshes.draw(pass, b.mesh);
          (deep = view), (flat = false), (pipe = null);
          continue;
        }
        if (!flat) (pass.setVertexBuffer(0, vbuf), (flat = true));
        if (b.pipe !== pipe) pass.setPipeline((pipe = b.pipe));
        pass.setBindGroup(0, b.bind);
        pass.draw(4, b.count, 0, b.start);
      }
      pass.end();
      postFx?.run(enc, out, frame.width, frame.height, ripples, look, stamp);
      if (stamps && stampOut && stampRead) {
        enc.resolveQuerySet(stamps, 0, stamped + 1, stampOut, 0);
        enc.copyBufferToBuffer(stampOut, 0, stampRead.buf, 0, STAMPS * 8);
      }
      if (target && readBuf) enc.copyTextureToBuffer({ texture: target }, { buffer: readBuf, bytesPerRow: rowBytes }, [cw, ch]);
      device.queue.submit([enc.finish()]);
      if (stampRead) {
        const r = stampRead, last = stamped;
        r.busy = true;
        void r.buf.mapAsync(BUF.MAP_READ).then(() => {
          const at = new BigInt64Array(r.buf.getMappedRange());
          const ms = Number(at[last] - at[0]) / 1e6;
          if (ms > 0 && ms < 1000) gpuMs = ms; // 시각이 거꾸로 가거나 터무니없으면 버린다 (GPU 시계는 가끔 다시 맞춰진다)
          r.buf.unmap();
          r.busy = false;
        }, () => undefined); // 장치를 잃으면 거부된다 (그때는 lost 가 그리기를 막는다)
      }
      if (!target) presented++; // 캔버스 출력: 이번 프레임에 오른다
      if (target && readBuf && ctx2d) {
        reading = true;
        const buf = readBuf, w = cw, h = ch, row = rowBytes; // 읽는 사이 크기가 바뀌어도 이번 결과는 이번 크기로
        void buf.mapAsync(1 /* GPUMapMode.READ */).then(() => {
          const src = new Uint8Array(buf.getMappedRange());
          const img = ctx2d.createImageData(w, h);
          for (let y = 0; y < h; y++) img.data.set(src.subarray(y * row, y * row + w * 4), y * w * 4);
          buf.unmap();
          ctx2d.putImageData(img, 0, 0);
          presented++;
          reading = false;
        }, () => void (reading = false)); // 장치를 잃으면 거부된다 (그때는 lost 가 그리기를 막는다)
      }
    },
  };
}
