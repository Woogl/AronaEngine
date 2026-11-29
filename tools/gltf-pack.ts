// .gltf (JSON + 따로 둔 .bin·그림 파일이나 data URI) 를 .glb 하나로 묶는다. 엔진은 .glb 만 읽으므로 (engine/browser/gltf.ts) 조립이 models/ 의 .gltf 를 이것으로 바꾼다.
type Json = Record<string, unknown>;
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const GLB_MAGIC = 0x46546c67, CHUNK_JSON = 0x4e4f534a, CHUNK_BIN = 0x004e4942;
const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };

/** JSON 과 BIN 을 .glb 바이트로 (청크는 4바이트 경계에 맞춘다) */
export function makeGlb(json: unknown, bin: Uint8Array): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = Math.ceil(text.length / 4) * 4, binLen = Math.ceil(bin.length / 4) * 4;
  const out = new Uint8Array(12 + 8 + jsonLen + (binLen ? 8 + binLen : 0));
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, out.length, true);
  view.setUint32(12, jsonLen, true);
  view.setUint32(16, CHUNK_JSON, true);
  out.fill(0x20, 20, 20 + jsonLen); // JSON 은 빈칸으로 채운다
  out.set(text, 20);
  if (binLen) {
    view.setUint32(20 + jsonLen, binLen, true);
    view.setUint32(24 + jsonLen, CHUNK_BIN, true);
    out.set(bin, 28 + jsonLen);
  }
  return out;
}

/** .gltf JSON → .glb. read(uri) 는 옆 파일(.bin·그림)의 바이트를 준다 (없으면 던진다). data URI 는 여기서 푼다 */
export function gltfToGlb(json: Json, read: (uri: string) => Uint8Array): Uint8Array {
  const load = (uri: unknown, what: string): Uint8Array => {
    if (typeof uri !== "string") throw new Error(`${what}: uri 가 없다`);
    const m = /^data:[^;,]*;base64,(.*)$/s.exec(uri);
    return m ? Uint8Array.from(Buffer.from(m[1], "base64")) : read(decodeURIComponent(uri));
  };
  const chunks: Uint8Array[] = [];
  let length = 0;
  const append = (bytes: Uint8Array): number => {
    const at = length;
    chunks.push(bytes);
    const pad = (4 - (bytes.length % 4)) % 4;
    if (pad) chunks.push(new Uint8Array(pad));
    length += bytes.length + pad;
    return at;
  };
  const offsets = list(json.buffers).map((b, i) => append(load(b.uri, `buffers[${i}]`)));
  const views: Json[] = list(json.bufferViews).map((v) => ({ ...v, buffer: 0, byteOffset: Number(v.byteOffset ?? 0) + (offsets[Number(v.buffer)] ?? 0) }));
  const images = list(json.images).map((im, i) => {
    if (typeof im.bufferView === "number") return im;
    const bytes = load(im.uri, `images[${i}]`);
    const ext = typeof im.uri === "string" && !im.uri.startsWith("data:") ? (im.uri.split(".").pop() ?? "").toLowerCase() : "";
    const mime = typeof im.mimeType === "string" ? im.mimeType : (MIME[ext] ?? (/^data:([^;,]+)/.exec(String(im.uri))?.[1] ?? "image/png"));
    views.push({ buffer: 0, byteOffset: append(bytes), byteLength: bytes.length });
    const { uri: _uri, ...rest } = im;
    return { ...rest, bufferView: views.length - 1, mimeType: mime };
  });
  const bin = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) (bin.set(c, at), (at += c.length));
  return makeGlb({ ...json, buffers: [{ byteLength: length }], bufferViews: views, ...(images.length ? { images } : {}) }, bin);
}
