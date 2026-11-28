// (임시) CI 브라우저에서 WebGPU 어댑터를 얻을 수 있는 실행 옵션을 찾는다.
import { createRequire } from "node:module";
import { resolve } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");
const base = ["--enable-unsafe-webgpu"];
const sets = [
  [],
  ["--ignore-gpu-blocklist", "--enable-gpu"],
  ["--enable-unsafe-swiftshader"],
  ["--enable-unsafe-swiftshader", "--use-webgpu-adapter=swiftshader"],
  ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--enable-features=Vulkan"],
  ["--enable-unsafe-swiftshader", "--use-angle=vulkan", "--enable-features=Vulkan,VulkanFromANGLE,DefaultANGLEVulkan"],
  ["--enable-unsafe-swiftshader", "--use-vulkan=swiftshader", "--use-webgpu-adapter=swiftshader", "--enable-features=Vulkan"],
];
for (const channel of [undefined, "chromium"]) {
  for (const extra of sets) {
    const args = [...base, ...extra];
    try {
      const b = await chromium.launch({ args, ...(channel ? { channel } : {}) });
      const p = await b.newPage();
      await p.goto("file://" + resolve("dist/dodge.html") + "?seed=1");
      const r = await p.evaluate(async () => {
        if (!navigator.gpu) return "no navigator.gpu";
        const a = await navigator.gpu.requestAdapter();
        const f = a ? null : await navigator.gpu.requestAdapter({ forceFallbackAdapter: true });
        const x = a ?? f;
        if (!x) return "no adapter";
        return (a ? "default " : "fallback ") + JSON.stringify({ vendor: x.info?.vendor, arch: x.info?.architecture, desc: x.info?.description });
      });
      await p.waitForFunction(() => window.__engine && window.__engine.renderer() !== "pending").catch(() => {});
      const kind = await p.evaluate(() => window.__engine?.renderer());
      console.log(`[${channel ?? "default"}] ${extra.join(" ") || "(기본)"} => ${r} renderer=${kind}`);
      await b.close();
    } catch (e) {
      console.log(`[${channel ?? "default"}] ${extra.join(" ")} => launch 실패 ${String(e).split("\n")[0]}`);
    }
  }
}
