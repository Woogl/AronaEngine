// 게임이 쓰는 엔진 기능 목록: game.json(조립된 정의)·게임 폴더 파일에서 뽑는다. 개발자·AI 가 읽는 llms.txt 의 게임 목록에 싣는다 (tools/gallery.ts. 게임 목록 카드에는 플레이어용 game.json tags 가 보인다).
// 손으로 적는 목록이 아니라 정의에서 뽑으므로 게임을 고치면 저절로 맞는다. 모든 게임이 쓰는 기능(글꼴·소리)은 빼고 눈에 띄는 것만.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import type { GameDef, PostDef, SceneDef, SystemRef, TransitionDef } from "../engine/sim/types.ts";
import { IMAGES_DIR, MAPS_DIR } from "./assemble.ts";

const TRANSITION: Record<TransitionDef["kind"], string> = { fade: "페이드", wipe: "와이프", iris: "아이리스", pixelate: "픽셀화", dissolve: "흩어짐" };
const POST: Record<keyof PostDef, string> = { bloom: "블룸", vignette: "비네트", aberration: "색수차", scanlines: "스캔라인", ripple: "파문", grade: "색 보정", pixelate: "픽셀화", curve: "CRT 휘어짐", flash: "화면 번쩍임" };

/** 게임 폴더 파일에서만 알 수 있는 것 (게임 목록을 만드는 도구가 읽는다) */
export interface GameFiles {
  tiledMaps: boolean; // tilemap {"tiled"} 이 maps/*.json (Tiled 맵) 을 가리킨다
  cityMaps: boolean; // tilemap {"city"} 이 maps/*.json (도시 레시피) 을 가리킨다
  aseprite: boolean; // images/*.json (Aseprite 내보내기)
  pushInCode: boolean; // 게임 코드(게임 폴더의 *.ts)에 ctx.push( 가 있다 (글자로 찾는 추정: 모듈 안에서 부르는 push 는 못 본다)
}

/** dir: 게임 폴더 (games/<id> 또는 community/<id>) */
export function gameFiles(dir: string): GameFiles {
  const json = (sub: string) => existsSync(`${dir}/${sub}`) && readdirSync(`${dir}/${sub}`).some((f) => f.endsWith(".json"));
  const code = readdirSync(dir)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => readFileSync(`${dir}/${f}`, "utf8"))
    .join("\n");
  // maps/ 의 맵이 어느 꼴인지는 game.json·씬 파일의 tilemap 이 적은 열쇠로 안다
  const files = [`${dir}/game.json`, ...(existsSync(`${dir}/scenes`) ? readdirSync(`${dir}/scenes`).map((f) => `${dir}/scenes/${f}`) : [])];
  const holders = files.flatMap((f): unknown[] => {
    try {
      const raw = JSON.parse(readFileSync(f, "utf8")) as { tilemap?: unknown; scenes?: Record<string, { tilemap?: unknown }> };
      return [raw.tilemap, ...Object.values(raw.scenes ?? {}).map((sc) => sc?.tilemap)];
    } catch {
      return []; // 깨진 JSON 은 조립이 오류로 알린다
    }
  });
  const keyed = (key: string) => holders.some((t) => typeof t === "object" && t !== null && Object.hasOwn(t, key));
  const maps = json(MAPS_DIR);
  return { tiledMaps: maps && keyed("tiled"), cityMaps: maps && keyed("city"), aseprite: json(IMAGES_DIR), pushInCode: /\bctx\.push\(/.test(code) };
}

/** 게임이 쓰는 엔진 기능 이름들 (목록에 보이는 순서) */
export function engineFeatures(def: GameDef, files: GameFiles): string[] {
  const scenes: SceneDef[] = [def, ...Object.values(def.scenes ?? {})];
  const systems: SystemRef[] = scenes.flatMap((s) => s.systems ?? []);
  const uses = (name: string) => systems.some((s) => s.use === name);
  /** 빌트인 시스템 use 의 파라미터 key 를 쓰는가 */
  const withs = (use: string, key: string, ok: (v: unknown) => boolean = (v) => v !== undefined && v !== false) =>
    systems.some((s) => s.use === use && s.with && ok(s.with[key]));
  // 씬의 카메라는 없으면 게임의 camera 를 쓴다. 패럴랙스는 카메라가 움직이는 씬의 배경에서만 보인다
  const cameras = scenes.map((s) => s.camera ?? def.camera).filter((c) => !!c);
  const parallax = scenes.some(
    (s) => (s.camera ?? def.camera) && (s.backdrop ?? def.backdrop)?.layers?.some((l) => (l.parallax ?? 0.5) > 0 && (l.parallax ?? 0.5) < 1),
  );
  const legend = scenes.flatMap((s) => Object.values(s.tilemap?.legend ?? {}));
  const transitions = [...new Set(scenes.flatMap((s) => [s.transition, ...Object.values(s.transitionOn ?? {})].map((t) => t?.kind)).filter((k) => !!k))];

  const out: string[] = [];
  const add = (cond: boolean, name: string) => cond && out.push(name);
  // 화면
  add(parallax, "패럴랙스 배경");
  add(cameras.length > 0, "스크롤 카메라");
  add(cameras.some((c) => c.zoom), "카메라 줌");
  add(!!def.shake && Object.keys(def.shake).length > 0, "화면 흔들림");
  add(!!def.particles && ((!!def.fx && Object.keys(def.fx).length > 0) || Object.values(def.prefabs).some((p) => p.components?.emitter)), "파티클");
  const post = Object.entries(POST)
    .filter(([k]) => scenes.some((s) => s.post?.[k as keyof PostDef] !== undefined))
    .map(([, n]) => n);
  add(post.length > 0, `후처리 (${post.join("·")})`);
  add(transitions.length > 0, `화면 전환 (${transitions.map((k) => TRANSITION[k]).join("·")})`);
  // 물리·맵
  add(legend.some((t) => t.slope), "경사로");
  add(legend.some((t) => t.platform), "한쪽 통과 발판");
  add(withs("moveAndCollide", "platforms"), "올라타는 발판");
  add(withs("moveAndCollide", "obstacles"), "엔티티끼리 막기");
  add(withs("moveAndCollide", "pushables"), "미는 상자");
  add(scenes.some((s) => (s.tilemap?.layers?.length ?? 0) > 0), "타일 층 (배경·전경)");
  add(legend.some((t) => t.autotile), "오토타일");
  add(legend.some((t) => [t.sprite, ...(t.autotile?.rules.map((r) => r.sprite) ?? [])].some((n) => n && def.animations?.[n])), "애니메이션 타일");
  add(files.tiledMaps, "Tiled 맵");
  add(files.cityMaps, "도시 생성기");
  add(withs("overlap", "enterEvent") || withs("overlap", "exitEvent"), "트리거 영역");
  add(withs("shoot", "lineOfSight", (v) => v === true), "시야 판정");
  // 흐름·UI
  add(uses("scenePush") || files.pushInCode, "겹치는 씬 (일시정지·메뉴)");
  add(uses("focus"), "UI 버튼");
  add(uses("dialogue"), "대화");
  add((def.locale?.langs?.length ?? 0) > 1, "다국어");
  // 에셋
  add(!!def.images && Object.keys(def.images).length > 0, "PNG 가져오기");
  add(files.aseprite, "Aseprite 애니메이션");
  return out;
}
