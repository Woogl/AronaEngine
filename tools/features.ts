// 게임이 쓰는 엔진 기능 목록: game.json(조립된 정의)·게임 폴더 파일에서 뽑는다. 게임 목록 카드에 칩으로 보여 준다 (tools/gallery.ts).
// 손으로 적는 목록이 아니라 정의에서 뽑으므로 게임을 고치면 저절로 맞는다. 모든 게임이 쓰는 기능(글꼴·소리)은 빼고 눈에 띄는 것만.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import type { BackdropDef, GameDef, SceneDef, SystemRef } from "../engine/sim/types.ts";

const TRANSITION: Record<string, string> = { fade: "페이드", wipe: "와이프", iris: "아이리스" };
const POST: [keyof NonNullable<GameDef["post"]>, string][] = [
  ["bloom", "블룸"],
  ["vignette", "비네트"],
  ["aberration", "색수차"],
  ["scanlines", "스캔라인"],
  ["ripple", "파문"],
];

/** 게임 폴더 파일에서만 알 수 있는 것 (게임 목록을 만드는 도구가 읽는다) */
export interface GameFiles {
  tiledMaps: boolean; // maps/*.json (Tiled 맵)
  aseprite: boolean; // images/*.json (Aseprite 내보내기)
  pushInCode: boolean; // 게임 코드가 ctx.push 로 씬을 겹친다
}

export function gameFiles(id: string): GameFiles {
  const json = (dir: string) => existsSync(`games/${id}/${dir}`) && readdirSync(`games/${id}/${dir}`).some((f) => f.endsWith(".json"));
  const code = readdirSync(`games/${id}`)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => readFileSync(`games/${id}/${f}`, "utf8"))
    .join("\n");
  return { tiledMaps: json("maps"), aseprite: json("images"), pushInCode: /\bctx\.push\(/.test(code) };
}

/** 게임이 쓰는 엔진 기능 이름들 (목록에 보이는 순서) */
export function engineFeatures(def: GameDef, files: GameFiles): string[] {
  const scenes: SceneDef[] = [def, ...Object.values(def.scenes ?? {})];
  const systems: SystemRef[] = scenes.flatMap((s) => s.systems ?? []);
  const uses = (name: string) => systems.some((s) => s.use === name);
  const withs = (key: string, ok: (v: unknown) => boolean = (v) => v !== undefined && v !== false) => systems.some((s) => s.with && ok(s.with[key]));
  const backdrops = scenes.map((s) => s.backdrop).filter((b): b is BackdropDef => !!b);
  const cameras = scenes.map((s) => s.camera).filter((c) => !!c);
  const legend = scenes.flatMap((s) => Object.values(s.tilemap?.legend ?? {}));
  const transitions = [...new Set(scenes.map((s) => s.transition?.kind).filter((k) => !!k))];

  const out: string[] = [];
  const add = (cond: boolean, name: string) => cond && out.push(name);
  // 화면
  add(cameras.length > 0 && backdrops.some((b) => b.layers?.some((l) => (l.parallax ?? 0.5) > 0 && (l.parallax ?? 0.5) < 1)), "패럴랙스 배경");
  add(cameras.length > 0, "스크롤 카메라");
  add(cameras.some((c) => c.zoom), "카메라 줌");
  add(!!def.shake && Object.keys(def.shake).length > 0, "화면 흔들림");
  add(!!def.particles && !!def.fx && Object.keys(def.fx).length > 0, "파티클");
  const post = POST.filter(([k]) => def.post?.[k] !== undefined).map(([, n]) => n);
  add(post.length > 0, `후처리 (${post.join("·")})`);
  add(transitions.length > 0, `화면 전환 (${transitions.map((k) => TRANSITION[k]).join("·")})`);
  // 물리·맵
  add(legend.some((t) => t.slope), "경사로");
  add(legend.some((t) => t.platform), "한쪽 통과 발판");
  add(withs("platforms"), "움직이는 발판");
  add(files.tiledMaps, "Tiled 맵");
  add(withs("enterEvent") || withs("exitEvent"), "트리거 영역");
  add(withs("lineOfSight", (v) => v === true), "시야 판정");
  // 흐름·UI
  add(uses("scenePush") || files.pushInCode, "겹치는 씬 (일시정지·메뉴)");
  add(uses("focus"), "UI 버튼");
  add(uses("dialogue"), "대화");
  add(!!def.locale && def.locale.langs.length > 1, "다국어");
  // 에셋
  add(!!def.images && Object.keys(def.images).length > 0, "PNG 가져오기");
  add(files.aseprite, "Aseprite 애니메이션");
  return out;
}
