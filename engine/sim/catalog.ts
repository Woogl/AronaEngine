// 시스템 카탈로그 schema/systems.md 만들기: 빌트인·기능 모듈 시스템의 파라미터·단계·설명 한 줄씩 (npm run schema 가 쓴다). 3D 전용(topic "3d")은 schema/systems-3d.md, 2D 전용(topic "2d")은 schema/systems-2d.md 에 따로.
import { CHILDREN_TAG, STAGES, systemDoc } from "./params.ts";
import { BUILTIN_COMPONENTS } from "./components.ts";
import { builtinSystems } from "./systems.ts";
import type { SystemRegistry, Topic } from "./types.ts";

/** 기능 모듈 하나 (engine/modules/<name>/index.ts). 엔진은 모듈을 모르고, tools 가 모아서 넘긴다 */
export interface ModuleInfo {
  name: string;
  doc: string;
  systems: SystemRegistry;
}

/** schema/systems.md 내용 (npm run schema 가 쓴다. 손으로 고치지 않는다). topic 을 주면 그 차원 전용 시스템·컴포넌트만 담은 schema/systems-3d.md·systems-2d.md 내용 */
export function systemsMarkdown(modules: ModuleInfo[], topic?: Topic): string {
  const own = (v: SystemRegistry[string]) => Object.entries(v.components ?? {}).map(([c, d]) => ` (전용 컴포넌트 ${c}${JSON.stringify(d.fields)}: ${d.doc})`).join("");
  const stage = (v: SystemRegistry[string]) => {
    // 파라미터 값 자리에 파라미터 이름을 넣어 어느 엔티티를 다루는지 보인다 (예: move(tag)·sense(platforms))
    const probe = Object.fromEntries(Object.keys(v.shape).map((k) => [k, k]));
    const who = (tag: unknown) => (tag === undefined ? "모두" : tag === CHILDREN_TAG ? "부모" : tag === "parent" ? "자식" : [tag].flat().join(","));
    const uses = (v.stages?.(probe) ?? []).map((u) => `${u.stage}(${who(u.tag)})`);
    return uses.length ? ` [단계 ${uses.join("·")}]` : "";
  };
  const line = ([k, v]: [string, SystemRegistry[string]]) => `- **${k}** \`${systemDoc({ ...v, doc: "" }).trim()}\`${stage(v)} ${v.doc}${own(v)}`;
  const mine = <T extends { topic?: Topic }>(e: [string, T]) => e[1].topic === topic;
  const lines = Object.entries(builtinSystems).filter(mine).map(line);
  const mods = modules.flatMap((m) => {
    const own = Object.entries(m.systems).filter(mine);
    return own.length ? [`### ${m.name} (\`engine/modules/${m.name}\`) ${m.doc}`, ...own.map(line)] : [];
  });
  const components = `빌트인 컴포넌트 (선언 없이 사용): ${Object.entries(BUILTIN_COMPONENTS).filter(mine).map(([k, c]) => `${k}${JSON.stringify(c.fields)} ${c.doc}`).join(" / ")}`;
  const intro = { "3d": ["3D", "3D 씬(camera.orbit)에서 쓰는 것만 모았다. 표기와 나머지 시스템은 schema/systems.md, 쓰는 법은 docs/reference/game-3d.md."], "2d": ["2D", "2D 씬(타일맵·2D 물리)에서만 쓰는 것을 모았다 (3D 씬은 move3d·rigid3d). 표기와 나머지 시스템은 schema/systems.md, 쓰는 법은 docs/reference/game-tiles.md."] };
  if (topic) return [`# ${intro[topic][0]} 시스템 카탈로그 (자동 생성: npm run schema)`, "", intro[topic][1], "", ...lines, ...mods, "", components, ""].join("\n");
  return [
    "# 빌트인 시스템 카탈로그 (자동 생성: npm run schema)",
    "",
    `game.json \`systems: [{ use, with }]\` 에 순서대로 적는다. [단계 단계(다루는 엔티티의 파라미터)] 가 있는 시스템은 같은 엔티티를 다루면 ${Object.entries(STAGES).map(([k, d]) => `${k}(${d})`).join(" → ")} 순서로 (검증기가 막는다, 단계 없는 게임 규칙은 어디든).` +
    " 파라미터 표기: `키?` 선택, `=값` 기본값, `:component`·`:field`(\"컴포넌트.필드\", `numberField` 는 숫자 필드)·`:prefab`·`:scene`·`:action`·`:picture`·`:var` 는 그 이름이 실제로 있어야 함(검증됨), `:event` 는 이 시스템이 발생시키는 이벤트. 키 이름과 종류가 같으면 생략(`{scene}` = `scene:scene`). 원본은 engine/sim/systems.ts 의 system() 정의. 2D 전용(타일 충돌·2D 강체)은 schema/systems-2d.md, 3D 전용은 schema/systems-3d.md.",
    "",
    ...lines,
    "",
    "## 기능 모듈",
    "",
    "빌트인처럼 game.json `systems` 에 `{ use, with }` 로 적기만 하면 켜진다 (import 없음, 조립이 쓰는 모듈만 `games/<분류>/<id>/systems.gen.ts` 에 넣는다).",
    "",
    ...mods,
    "",
    components,
    "",
  ].join("\n");
}
