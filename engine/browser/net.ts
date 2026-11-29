// 온라인 연결 (WebRTC P2P): 두 브라우저를 서버 없이 직접 잇는다. 방을 만든 쪽의 초대 코드와 참가한 쪽의 응답 코드를 사람이 서로 건네면(메신저 등) 연결된다.
// 무료로 굴리려고 공개 STUN 만 쓴다 (중계 TURN 서버 없음): 양쪽 다 엄격한 공유기·회사망 뒤면 직접 연결이 안 될 수 있다.
// 채널은 둘: ctl = 순서대로 반드시 가는 것 (판 시작 등), in = 잃어버려도 되는 것 (틱 입력: 넷플레이 세션이 다시 싣는다).

/** 공개 STUN 서버 (내 공인 주소를 알아내는 데만 쓴다. 게임 데이터는 지나가지 않는다) */
const ICE_SERVERS: RTCIceServer[] = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];
/** 연결 후보를 모으는 시간 상한 (ms). STUN 에 닿지 못하는 망에서는 끝났다는 신호가 늦게 온다 */
const GATHER_MS = 3000;
/** 코드 머리말 (다른 글을 붙여 넣은 것과 구분, 숫자는 형식 판) */
const CODE_HEAD = "ARONA1-";
/** 받는 코드·메시지 글자 수 상한 (밖에서 온 값은 믿지 않는다) */
const MAX_CODE_CHARS = 20_000;
const MAX_MESSAGE_CHARS = 200_000;

export type LinkKind = "ctl" | "in";

/** 이어진 상대 하나 */
export interface Link {
  send(kind: LinkKind, message: unknown): void;
  /** 듣기 시작한다 (한 번): onMessage = 받은 메시지 (JSON 으로 푼 값: 꼴은 받는 쪽이 검사한다. 듣기 전에 온 것도 순서대로 준다), onClose = 끊겼다 (한 번만) */
  listen(onMessage: (kind: LinkKind, message: unknown) => void, onClose: () => void): void;
  close(): void;
}

const b64 = (bytes: Uint8Array): string => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join("")).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const unb64 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
const pipe = async (bytes: Uint8Array<ArrayBuffer>, through: CompressionStream | DecompressionStream): Promise<Uint8Array> => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(through)).arrayBuffer());

/** 연결 정보(SDP)를 사람이 복사해 건넬 코드 한 줄로 (압축 + URL 에 안전한 글자) */
export async function packCode(kind: "offer" | "answer", sdp: string): Promise<string> {
  return CODE_HEAD + b64(await pipe(new TextEncoder().encode(JSON.stringify([kind, sdp])), new CompressionStream("deflate-raw")));
}

/** 코드를 연결 정보로. 코드가 아니거나 kind 가 다르면 undefined */
export async function unpackCode(kind: "offer" | "answer", code: string): Promise<string | undefined> {
  const text = code.trim();
  if (!text.startsWith(CODE_HEAD) || text.length > MAX_CODE_CHARS) return undefined;
  try {
    const v: unknown = JSON.parse(new TextDecoder().decode(await pipe(unb64(text.slice(CODE_HEAD.length)), new DecompressionStream("deflate-raw"))));
    return Array.isArray(v) && v[0] === kind && typeof v[1] === "string" ? v[1] : undefined;
  } catch {
    return undefined;
  }
}

/** 후보 모으기가 끝날 때까지 (또는 GATHER_MS 까지) 기다린다: 코드 하나에 후보를 다 담아야 한 번만 주고받으면 된다 */
const gathered = (pc: RTCPeerConnection): Promise<void> =>
  new Promise((done) => {
    if (pc.iceGatheringState === "complete") return done();
    const timer = setTimeout(done, GATHER_MS);
    pc.addEventListener("icegatheringstatechange", () => pc.iceGatheringState === "complete" && (clearTimeout(timer), done()));
  });

/** 두 채널이 열리면 끝나는 Link (끝내 이어지지 못하면 거부된다). 채널은 방을 만든 쪽이 만들고 참가한 쪽은 받는다 */
function linkOf(pc: RTCPeerConnection, channels: Promise<Record<LinkKind, RTCDataChannel>>): Promise<Link> {
  const kinds: LinkKind[] = ["ctl", "in"];
  const failed = new Promise<never>((_, fail) => pc.addEventListener("connectionstatechange", () => (pc.connectionState === "failed" || pc.connectionState === "closed") && fail(new Error(pc.connectionState))));
  const opened = channels.then(async (ch) => {
    // 듣는 쪽이 붙기 전에 온 메시지(연결되자마자 오는 판 시작)는 모아 두었다가 준다
    let waiting: [LinkKind, unknown][] | undefined = [];
    let onMessage = (kind: LinkKind, message: unknown): void => void waiting?.push([kind, message]);
    let onClose = () => {};
    let closed = false;
    const shut = () => {
      if (closed) return;
      closed = true;
      pc.close();
      onClose();
    };
    for (const k of kinds) {
      ch[k].addEventListener("close", shut);
      ch[k].addEventListener("message", (e) => {
        if (typeof e.data !== "string" || e.data.length > MAX_MESSAGE_CHARS) return;
        let message: unknown;
        try {
          message = JSON.parse(e.data);
        } catch {
          return;
        }
        onMessage(k, message);
      });
    }
    await Promise.all(kinds.map((k) => ch[k].readyState === "open" || new Promise((done) => ch[k].addEventListener("open", done, { once: true }))));
    pc.addEventListener("connectionstatechange", () => (pc.connectionState === "failed" || pc.connectionState === "closed") && shut());
    const link: Link = {
      send: (kind, message) => {
        if (!closed && ch[kind].readyState === "open") ch[kind].send(JSON.stringify(message));
      },
      listen: (message, close) => {
        const early = waiting ?? [];
        waiting = undefined;
        onMessage = message;
        onClose = close;
        if (closed) return close();
        for (const [k, m] of early) message(k, m);
      },
      close: shut,
    };
    return link;
  });
  return Promise.race([opened, failed]);
}

/** 방 만들기: code = 상대에게 건넬 초대 코드. accept(응답 코드) 를 부르면 이어진다 (코드가 틀리면 false). link 는 이어진 뒤에 끝난다 */
export async function hostLink(): Promise<{ code: string; accept(answer: string): Promise<boolean>; link: Promise<Link>; cancel(): void }> {
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  const ch = { ctl: pc.createDataChannel("ctl"), in: pc.createDataChannel("in", { ordered: false, maxRetransmits: 0 }) };
  await pc.setLocalDescription(await pc.createOffer());
  await gathered(pc);
  return {
    code: await packCode("offer", pc.localDescription?.sdp ?? ""),
    accept: async (answer) => {
      const sdp = await unpackCode("answer", answer);
      if (sdp === undefined || pc.signalingState !== "have-local-offer") return false;
      try {
        await pc.setRemoteDescription({ type: "answer", sdp });
        return true;
      } catch {
        return false;
      }
    },
    link: linkOf(pc, Promise.resolve(ch)),
    cancel: () => pc.close(),
  };
}

/** 참가하기: 초대 코드를 받아 응답 코드를 만든다 (초대 코드가 틀리면 undefined). 방을 만든 쪽이 응답 코드를 넣으면 link 가 끝난다 */
export async function joinLink(invite: string): Promise<{ code: string; link: Promise<Link>; cancel(): void } | undefined> {
  const sdp = await unpackCode("offer", invite);
  if (sdp === undefined) return undefined;
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  const channels = new Promise<Record<LinkKind, RTCDataChannel>>((done) => {
    const got: Partial<Record<LinkKind, RTCDataChannel>> = {};
    pc.addEventListener("datachannel", (e) => {
      if (e.channel.label === "ctl" || e.channel.label === "in") got[e.channel.label] = e.channel;
      if (got.ctl && got.in) done({ ctl: got.ctl, in: got.in });
    });
  });
  try {
    await pc.setRemoteDescription({ type: "offer", sdp });
    await pc.setLocalDescription(await pc.createAnswer());
  } catch {
    pc.close();
    return undefined;
  }
  await gathered(pc);
  return { code: await packCode("answer", pc.localDescription?.sdp ?? ""), link: linkOf(pc, channels), cancel: () => pc.close() };
}
