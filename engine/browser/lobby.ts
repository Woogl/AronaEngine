// 온라인 방 화면 (게임 위의 DOM): 방 만들기·참가하기를 고르고 초대 코드·응답 코드를 서로 건네 연결한다 (연결 자체는 net.ts). 열려 있는 동안 키 입력은 이 화면만 받는다.
import { langIndex } from "../sim/locale.ts";
import type { GameDef, State } from "../sim/types.ts";
import { hostLink, joinLink, type Link } from "./net.ts";
import { FONT_FAMILY } from "./text-layer.ts";

const TEXT = {
  title: ["온라인 2인", "Online for two"],
  host: ["방 만들기", "Create a room"],
  join: ["참가하기", "Join a room"],
  close: ["닫기", "Close"],
  back: ["처음으로", "Back"],
  copy: ["복사", "Copy"],
  copied: ["복사했습니다", "Copied"],
  making: ["코드를 만드는 중…", "Making a code…"],
  sendInvite: ["1. 이 초대 코드를 상대에게 보내세요 (메신저 등)", "1. Send this invite code to your friend"],
  pasteAnswer: ["2. 상대가 보낸 응답 코드를 붙여 넣고 연결을 누르세요", "2. Paste the reply code your friend sent, then press Connect"],
  pasteInvite: ["1. 받은 초대 코드를 붙여 넣고 응답 코드 만들기를 누르세요", "1. Paste the invite code you got, then press Make reply code"],
  sendAnswer: ["2. 이 응답 코드를 상대에게 보내세요. 상대가 넣으면 시작합니다", "2. Send this reply code back. The game starts when your friend enters it"],
  connect: ["연결", "Connect"],
  reply: ["응답 코드 만들기", "Make reply code"],
  connecting: ["연결하는 중…", "Connecting…"],
  failed: ["연결하지 못했습니다. 처음으로 돌아가 코드를 새로 만들어 주세요 (두 사람의 망이 직접 연결을 막고 있을 수 있습니다)", "Could not connect. Go back and make new codes (your networks may be blocking direct connections)"],
  badCode: ["코드가 맞지 않습니다. 통째로 다시 복사해 주세요", "That code does not look right. Copy the whole code again"],
  note: [
    "서버 없이 두 브라우저를 직접 잇습니다. 양쪽 다 엄격한 공유기나 회사·학교 망 뒤에 있으면 연결되지 않을 수 있습니다. 두 사람 모두 같은 주소의 같은 판(버전)을 열어야 합니다.",
    "This connects two browsers directly, with no server. It may fail when both of you are behind a strict router or an office or school network. Both of you must open the same version of the game.",
  ],
  waiting: ["상대를 기다리는 중…", "Waiting for your friend…"],
  lost: ["연결이 끊겨 혼자 하는 판으로 돌아왔습니다", "Connection lost. Back to playing alone"],
  desync: ["두 화면의 게임이 어긋나 연결을 끊었습니다", "The two games went out of sync, so the connection was closed"],
  version: ["상대와 게임 버전이 달라 함께 할 수 없습니다. 둘 다 새로고침해 주세요", "Your friend has a different version of the game. Both of you should reload"],
};

/** 온라인 화면·알림의 글 (엔진 글은 한국어·영어만: 게임의 지금 언어가 ko 로 시작하면 한국어, 언어 표가 없어도 한국어. 키 설정 화면과 같은 규칙) */
export const onlineText = (def: GameDef, state: Pick<State, "vars">) => {
  const lang = def.locale?.langs ? (def.locale.langs[langIndex(def, state.vars)].startsWith("ko") ? 0 : 1) : 0;
  return (k: keyof typeof TEXT): string => TEXT[k][lang];
};

/** 방 화면을 띄운다. 이어지면 onDone(link, 내 플레이어 번호: 방을 만든 쪽이 1번), 그냥 닫으면 onDone() */
export function openLobby(def: GameDef, state: Pick<State, "vars">, onDone: (link?: Link, local?: number) => void) {
  const t = onlineText(def, state);
  const root = document.createElement("div");
  root.id = "arona-online";
  root.style.cssText = `position:fixed;inset:0;z-index:20;display:flex;align-items:center;justify-content:center;background:rgba(2,6,23,.8);color:#e2e8f0;font:bold 15px/1.5 ${FONT_FAMILY}`;
  const panel = document.createElement("div");
  panel.style.cssText = "width:420px;max-width:92vw;max-height:92vh;overflow:auto;padding:20px 24px;background:#0f172a;border:2px solid #334155;border-radius:12px";
  root.append(panel);
  let cancel = () => {}; // 만들던 연결을 버린다
  let open = true;
  const finish = (link?: Link, local?: number) => {
    if (!open) return;
    open = false;
    removeEventListener("keydown", onKey, true);
    removeEventListener("keyup", onUp, true);
    root.remove();
    if (!link) cancel();
    onDone(link, local);
  };
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, css: string, text = ""): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    e.style.cssText = css;
    e.textContent = text;
    return e;
  };
  const button = (act: string, text: string, run: () => void) => {
    const b = el("button", "display:block;width:100%;padding:10px 12px;margin:6px 0;border-radius:8px;border:2px solid #334155;background:#1e293b;color:#e2e8f0;font:inherit;cursor:pointer", text);
    b.dataset.act = act;
    b.addEventListener("click", run);
    return b;
  };
  const box = (which: "mine" | "theirs") => {
    const a = el("textarea", "display:block;box-sizing:border-box;width:100%;height:72px;margin:6px 0;padding:8px;border-radius:8px;border:2px solid #334155;background:#020617;color:#ffd166;font:12px/1.3 monospace;resize:none;word-break:break-all");
    a.dataset.code = which;
    a.readOnly = which === "mine";
    a.spellcheck = false;
    if (which === "mine") a.addEventListener("focus", () => a.select());
    return a;
  };
  const step = (text: string) => el("div", "margin-top:10px;color:#94a3b8;font-size:13px", text);
  const status = el("div", "min-height:22px;margin-top:8px;text-align:center;color:#ffd166;font-size:13px");
  status.dataset.status = "";
  const copyButton = (from: HTMLTextAreaElement) =>
    button("copy", t("copy"), () => {
      from.select();
      void navigator.clipboard?.writeText(from.value).then(() => (status.textContent = t("copied")), () => {});
    });
  const page = (...body: HTMLElement[]) => {
    status.textContent = "";
    panel.replaceChildren(el("div", "font-size:22px;text-align:center;margin-bottom:8px", t("title")), ...body, status);
  };
  const menu = () => {
    cancel();
    cancel = () => {};
    page(button("host", t("host"), host), button("join", t("join"), join), button("close", t("close"), () => finish()), el("div", "margin-top:12px;color:#94a3b8;font-size:12px;font-weight:normal", t("note")));
  };
  const host = () => {
    const mine = box("mine"), theirs = box("theirs");
    page(step(t("sendInvite")), mine, copyButton(mine), step(t("pasteAnswer")), theirs, button("connect", t("connect"), () => void connect()), button("back", t("back"), menu));
    status.textContent = t("making");
    let room: Awaited<ReturnType<typeof hostLink>> | undefined;
    let stale = false;
    cancel = () => ((stale = true), room?.cancel());
    let accepted = false;
    const connect = async () => {
      if (!room || accepted) return;
      accepted = true; // 응답 코드는 한 번만 받는다 (받는 중에 또 눌러도)
      accepted = await room.accept(theirs.value);
      if (!stale && status.textContent !== t("failed")) status.textContent = accepted ? t("connecting") : t("badCode");
    };
    void hostLink().then((r) => {
      if (stale) return r.cancel();
      room = r;
      mine.value = r.code;
      status.textContent = "";
      r.link.then((link) => (stale ? link.close() : finish(link, 1)), () => stale || (status.textContent = t("failed")));
    });
  };
  const join = () => {
    const mine = box("mine"), theirs = box("theirs");
    const second = [step(t("sendAnswer")), mine, copyButton(mine)];
    const show = (on: boolean) => second.forEach((e) => (e.style.display = on ? "block" : "none"));
    show(false);
    let stale = false;
    let seat: Awaited<ReturnType<typeof joinLink>> = undefined;
    cancel = () => ((stale = true), seat?.cancel());
    let busy = false;
    const reply = async () => {
      if (seat || busy) return;
      busy = true;
      status.textContent = t("making");
      const s = await joinLink(theirs.value);
      busy = false;
      if (stale) return s?.cancel();
      if (!s) return void (status.textContent = t("badCode"));
      seat = s;
      mine.value = s.code;
      show(true);
      status.textContent = "";
      s.link.then((link) => (stale ? link.close() : finish(link, 2)), () => stale || (status.textContent = t("failed")));
    };
    page(step(t("pasteInvite")), theirs, button("reply", t("reply"), () => void reply()), ...second, button("back", t("back"), menu));
  };
  // 게임 입력·R(다시 시작)이 이 화면의 키를 보지 않게 (코드 붙여 넣기는 그대로 된다). Esc 는 닫는다
  const onUp = (e: KeyboardEvent) => e.stopImmediatePropagation();
  const onKey = (e: KeyboardEvent) => {
    e.stopImmediatePropagation();
    if (e.key === "Escape") finish();
  };
  addEventListener("keydown", onKey, true);
  addEventListener("keyup", onUp, true);
  menu();
  document.body.append(root);
}
