// game.json 의 JSON Schema. 에디터 자동완성/검증용 (`npm run schema` 로 schema/game.schema.json 생성).
// types.ts 의 GameDef 를 바꾸면 여기도 같이 바꾼다. schema.test.ts 가 샘플 게임으로 어긋남을 잡는다.
import { SCHEMA_VERSION } from "./migrate.ts";
import { GAME_TAGS, MAX_GAME_TAGS, MIN_GAME_TAGS } from "./game-tags.ts";
import { dataDecls, systemDoc } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import { EASES } from "./tween.ts";
import { TRANSITION_KINDS } from "./draw.ts";
import type { SystemRegistry } from "./types.ts";

type S = Record<string, unknown>;

/** 스키마 노드의 주제 표시: "3d" 인 필드는 스키마 요약에서 빠지고 3D 요약(schema/game-3d.schema.md)에만 나온다 (2D 게임만 만드는 세션이 읽지 않게). 검증은 그대로 한다 */
const TOPIC = "x-topic";

const EASE_NAMES = Object.keys(EASES);
const num = { type: "number" };
const str = { type: "string" };
const bool = { type: "boolean" };
const scalarS = { type: ["number", "string", "boolean"] };
const vec = { type: "object", properties: { x: num, y: num }, additionalProperties: false };
const obj = (properties: S, required: string[] = []): S => ({ type: "object", properties, required, additionalProperties: false });
const map = (value: S): S => ({ type: "object", additionalProperties: value });
const arr = (items: S): S => ({ type: "array", items });

const wave = { enum: ["sine", "square", "triangle", "sawtooth"] };
const world = obj({ width: num, height: num, background: str }, ["width", "height", "background"]);
const numOrVar = { type: ["number", "string"] };
const orbit = {
  ...obj({ distance: numOrVar, pitch: { ...numOrVar, description: "내려다보는 각도 (도, 기본 35)" }, yaw: { ...numOrVar, description: "보는 방향 (도, 0 = +x, 기본 -90 = 2D 화면처럼 -y 쪽)" }, fov: { ...numOrVar, description: "세로 시야각 (도, 기본 40, 1~179 로 자른다)" }, avoid: { ...str, description: "카메라가 뚫지 않을 상자 컴포넌트 이름: 바라보는 점과 눈 사이를 이 상자(collider × height)나 지형이 막으면 그 앞까지 당겼다가 트이면 다시 물러난다 (3인칭)" } }, ["distance"]),
  description: "3D 카메라: follow 엔티티를 distance 만큼 떨어져 내려다본다. 값은 숫자나 숫자 vars 이름. 있으면 그 씬은 3D 로 그린다 (docs/reference/game-3d.md)",
  [TOPIC]: "3d",
};
const iso = { ...obj({ cell: num, tileW: num, tileH: num }, ["cell", "tileW", "tileH"]), description: "아이소메트릭 투영 (docs/reference/game-2d.md)" };
const camera = obj(
  {
    follow: { ...str, description: "따라갈 엔티티의 컴포넌트 이름 (2D 는 가진 엔티티 모두를 감싼 가운데)" },
    focus: { ...str, description: "문자열 vars 이름: 값이 컴포넌트 이름이면 follow 대신 그 엔티티를 따라간다 (빈 글이면 follow)" },
    lookahead: { ...num, description: "바라보는 쪽으로 앞을 보여줄 px" },
    lookdown: { ...num, description: "아래로 움직이는 동안 아래를 더 보여줄 px" },
    offset: { ...obj({ x: num, y: num }, ["x", "y"]), description: "따라갈 점을 옮기는 월드 px" },
    deadzone: { ...obj({ width: num, height: num }, ["width", "height"]), description: "화면 가운데 이 크기(화면 px) 안에서는 카메라가 서 있다" },
    speed: { ...numOrVar, description: "따라가는 빠르기 (초당, 기본 10). 숫자나 숫자 vars 이름" },
    fit: { ...obj({ margin: num, minZoom: num }, ["margin", "minZoom"]), description: "따라가는 엔티티 모두가 화면 안쪽 margin px 안에 들도록 줌을 줄인다 (minZoom 까지)" },
    rooms: { ...arr(obj({ x: num, y: num, width: num, height: num }, ["x", "y", "width", "height"])), description: "카메라가 머물 방(월드 px 사각형): 따라가는 엔티티(여럿이면 가운데)가 든 방 안에만 (없으면 월드, 겹친 곳에서는 지금 방)" },
    zoom: { ...str, description: "배율을 담은 vars 이름 (2 = 두 배로 크게, 바뀌면 부드럽게 따라감)" },
    perPlayer: { type: "boolean", description: "플레이어마다 카메라: n번은 pawn.player 가 n 인 follow 엔티티를 따라가고, 변수 이름이 players.vars 면 그 플레이어의 값. 온라인은 기기마다 제 카메라로 그린다" },
    orbit,
    iso,
  },
  ["follow"],
);
const light = {
  ...obj({ from: { ...arr(num), description: "빛이 오는 쪽 [x,y,z]" }, ambient: { ...num, description: "빛을 등진 면의 밝기 0..1" }, fog: obj({ color: str, start: num, end: num }, ["color", "start", "end"]), shadow: { ...obj({ range: { ...num, description: "그림자를 그리는 네모 한 변 (월드 px, 바라보는 점 둘레)" }, strength: { ...num, description: "그림자 진하기 0..1 (기본 0.7)" } }, ["range"]), description: "그림자 (빛 from 반대쪽으로 입체·모델·지형이 드리운다)" },
    color: { ...str, description: "빛의 색 (glow·unlit 은 그대로)" },
    cycle: {
      ...obj(
        {
          clock: { ...str, description: "숫자 vars 이름 (0..1, 게임 시스템이 돌린다)" },
          keys: { ...arr(obj({ at: num, from: arr(num), color: str, ambient: num, fog: obj({ color: str, start: num, end: num }, ["color", "start", "end"]), sky: arr(str) }, ["at"])), description: "at(0..1 오름차순) 때의 빛·하늘(backdrop.sky 대신). 이웃한 둘을 섞는다" },
        },
        ["clock", "keys"],
      ),
      description: "낮밤: clock 변수로 하루의 빛·하늘이 바뀐다",
    },
  }),
  description: "3D 빛과 안개 (camera.orbit 씬)",
  [TOPIC]: "3d",
};
const terrain = {
  ...obj(
    {
      cell: { ...num, description: "칸 한 변 px" },
      heights: { ...arr(arr({ type: ["number", "null"] })), description: "칸 모서리의 높이 z (줄 = y, 칸 수 + 1). null 이 낀 칸은 땅 없음" },
      color: str,
      bands: { ...arr(obj({ above: num, color: str }, ["above", "color"])), description: "면의 평균 높이가 above 이상이면 그 색 (오름차순)" },
      side: { ...obj({ color: str, to: num }, ["color", "to"]), description: "땅 가장자리 옆면을 z = to 까지 그린다" },
    },
    ["cell", "heights", "color"],
  ),
  description: "3D 지형 (높이맵, world 와 같은 크기)",
  [TOPIC]: "3d",
};
const stream = {
  ...obj(
    {
      cell: { ...num, description: "칸 한 변 px" },
      range: { ...num, description: "camera.follow 엔티티에서 이 거리 안에 걸친 칸을 올린다 (show 가 없으면 화면에 보이는 거리보다 크게)" },
      show: { ...num, description: "이 거리 안에 걸친 칸은 올리지 않고도 처음 배치 그대로 그린다 (시뮬레이션 없음. range 보다 크게, 보이는 거리쯤)" },
      always: { ...arr(str), description: "이 컴포넌트를 가진 처음 배치는 어디에 있든 늘 올려 둔다 (물리 세계 space3d, 규칙이 멀리서도 찾는 것)" },
    },
    ["cell", "range"],
  ),
  description: "월드 스트리밍: 처음 배치를 칸으로 나눠 따라가는 엔티티 둘레만 올린다 (멀어지면 내리고, 다시 오면 정의에서 새로 만든다. 게임이 지운 것은 다시 생기지 않는다)",
};
const nav = {
  ...obj(
    {
      cell: { ...num, description: "격자 한 칸 px (걷는 몸 너비쯤)" },
      radius: { ...num, description: "걷는 몸의 반지름: 벽·낭떠러지·상자에서 이만큼 떨어져 걷는다" },
      blocks: { ...arr(str), description: "처음 배치에서 이 컴포넌트를 가진 엔티티의 collider 자리를 막는다" },
      climb: { ...num, description: "걸어 오르는 기울기 한도 (기본 1, move3d climb 과 같게)" },
      step: { ...num, description: "height.tall 이 이 값 이하인 blocks 는 막지 않는다 (move3d step 과 같게)" },
    },
    ["cell"],
  ),
  description: "길 찾기 ctx.path 가 걸을 수 있는 곳 (지형의 땅 없는 칸·가파른 곳과 blocks 를 뺀다)",
  [TOPIC]: "3d",
};
const backdrop = obj({
  sky: { ...arr(str), description: "위→아래 그라데이션 색" },
  layers: arr(
    obj(
      { sprite: str, x: num, y: num, scale: num, parallax: { ...num, description: "0 고정 ~ 1 월드와 같이" }, gap: num, drift: { ...num, description: "자동 가로 흐름 px/s" }, fillBelow: str },
      ["sprite", "y"],
    ),
  ),
  stars: obj({ count: num, colors: arr(str), speed: num, size: num }, ["count", "colors"]),
});
const transitionDef = obj(
  { kind: { enum: [...TRANSITION_KINDS], description: "pixelate·dissolve 는 후처리 셰이더로 그린다" }, seconds: { ...num, description: "전체 길이, 기본 0.5" }, color: { ...str, description: "기본 #000" } },
  ["kind"],
);
const transition = { ...transitionDef, description: "씬이 바뀔 때의 화면 전환 (렌더 전용): 앞 절반은 지난 화면을 덮고 뒤 절반은 새 씬을 연다" };
const transitionOn = {
  ...map(transitionDef),
  description: "이벤트 타입 → 화면 전환 (렌더 전용, 죽음·되살아남·클리어): 지금 화면을 덮었다 연다 (iris 는 이벤트 자리로 닫힘). 전환 중이면 새로 틀지 않는다",
};
const post = {
  ...obj({
    bloom: obj({ strength: num, threshold: { ...num, description: "0..1, 기본 0.6" }, radius: { ...num, description: "번짐 px, 기본 8" } }, ["strength"]),
    vignette: { ...num, description: "가장자리 어둡게 0..1" },
    scanlines: { ...num, description: "CRT 가로줄 0..1" },
    aberration: { ...num, description: "색수차 px" },
    ripple: { ...map(num), description: "이벤트 타입 → 파문 세기 px" },
    grade: {
      ...obj({ saturation: { ...num, description: "0 = 흑백, 기본 1" }, contrast: { ...num, description: "기본 1" }, brightness: { ...num, description: "기본 1" }, tint: { ...str, description: "곱하는 색, 기본 #fff" } }),
      description: "색 보정",
    },
    pixelate: { ...num, description: "굵은 픽셀 크기 (게임 px)" },
    curve: { ...num, description: "CRT 처럼 가장자리가 휘는 정도 0..1" },
    flash: {
      ...map(obj({ color: { ...str, description: "기본 #fff" }, strength: { ...num, description: "color 로 덮는 정도 0..1, 기본 0.5" }, desaturate: { ...num, description: "색 빼기 0..1, 기본 0" }, seconds: { ...num, description: "사라지는 시간, 기본 0.25" } })),
      description: "이벤트 타입 → 화면 전체 번쩍임",
    },
  }),
  description: "화면 후처리 (렌더 전용, 2D·3D 모두)",
};
const initial = arr(obj({ prefab: str, pos: vec, vel: { ...vec, description: "프리팹 vel 을 덮어씀" }, facing: { enum: [-1, 1], description: "프리팹 facing 을 덮어씀" } }, ["prefab", "pos"]));
const autotile = obj({ join: str, rules: arr(obj({ if: str, sprite: str }, ["if", "sprite"])) }, ["rules"]); // 뜻은 docs/reference/game-2d.md
const tilemapRows = obj(
  {
    tileSize: num,
    legend: map(obj({ solid: bool, slope: { enum: ["up", "down"], description: "45° 경사: up 은 오른쪽으로 갈수록 올라감, down 은 내려감" }, platform: { type: "boolean", description: "위에서만 밟히는 타일: 아래·옆에서는 통과, 위에서 내려오면 윗면에 착지 (moveAndCollide 의 platforms 발판과 같은 규칙)" }, hazard: bool, color: str, sprite: str, autotile, prefab: str, tags: { ...arr(str), description: "게임 규칙이 tileAt 으로 읽는 표시 (엔진은 안 씀)" } })),
    rows: arr(str),
    layers: arr(obj({ rows: arr(str), z: num, parallax: num }, ["rows", "z"])),
  },
  ["tileSize", "legend", "rows"],
);
// Tiled 맵: npm run assemble 이 games/<분류>/<id>/maps/<이름>.json 을 위 꼴로 바꿔 넣는다 (game.gen.json 에는 늘 rows 꼴)
/** 언어별 글: langs 가 있으면 언어마다 하나씩인 배열, 없으면 문자열 */
const localeText = { oneOf: [str, arr(str)] };
const tilemap = { oneOf: [tilemapRows, obj({ tiled: { ...str, description: "maps/<이름>.json (Tiled JSON 맵) 의 이름" } }, ["tiled"]), obj({ city: { ...str, description: "maps/<이름>.json (도시)" } }, ["city"])] };
// 시스템의 with 는 시스템 정의(params.ts)에서 스키마를 만든다 (에디터 자동완성용, 타입과 같은 원천)
const systemsSchema = (registry: SystemRegistry) => arr({
  ...obj({ use: { ...str, description: "시스템 이름 (schema/systems.md)" }, with: { type: "object" } }, ["use"]),
  allOf: Object.entries(registry).map(([name, sys]) => ({
    if: { properties: { use: { const: name } }, required: ["use"] },
    then: { properties: { with: { ...sys.params.schema(), description: systemDoc(sys) } } },
  })),
});
const hud = arr(
  obj(
    {
      text: { ...str, description: "글. \"{score}\" 는 vars 값, \"{@title}\" 은 locale.strings 의 지금 언어 글. text·repeat·bar 중 하나" },
      x: num,
      y: num,
      align: { enum: ["left", "center", "right"] },
      size: num,
      color: str,
      shadow: { ...bool, description: "글자 그림자 (기본 true, 밝은 바탕의 어두운 글은 false)" },
      icon: str,
      repeat: { ...str, description: "이 변수 값만큼 icon 반복" },
      bar: {
        ...obj({ value: str, max: str, w: num, h: num, back: str }, ["value", "max", "w", "h"]),
        description: "막대: x,y 왼쪽 위, 너비 w 를 value/max 만큼 color 로 (back: 빈 칸 색, max≤0 숨김)",
      },
    },
    ["x", "y"],
  ),
);
const widgetButton = obj(
  {
    text: { ...str, description: "버튼 글 ({변수}·{@문자열 키})" },
    goto: { ...str, description: "고르면 이 씬으로 간다" },
    push: { ...str, description: "고르면 이 씬을 위에 올린다" },
    pop: { ...bool, description: "고르면 이 화면(올린 씬)을 내린다" },
    emit: { ...str, description: "고르면 이 이벤트를 낸다 (a=버튼). 게임 시스템이 읽는다" },
    w: { ...num, description: "너비 (기본 ui.button.w)" },
    focused: { ...bool, description: "처음 포커스" },
    tip: { ...str, description: "포커스된 동안 설명 상자(ui_tip, 위젯에 tip 이 있으면 엔진이 하나 만든다)에 보일 글 ({변수}·{@문자열 키})" },
  },
  ["text"],
);
/** widgets 의 꼴 (검증기도 이것으로 값의 타입을 본다) */
export const widgetsSchema = {
  ...arr(
    obj(
      {
        x: num,
        y: num,
        panel: { ...obj({ w: num, h: num, color: str }, ["w", "h"]), description: "패널 (color 를 주면 그 색 상자)" },
        button: widgetButton,
        menu: { ...arr(widgetButton), description: "버튼 세로 목록: 첫 버튼이 (x, y) 이고 처음 포커스" },
        slider: {
          ...obj({ var: str, text: str, min: num, max: num, step: num, emit: str, w: num, focused: bool, tip: str }, ["var"]),
          description: "슬라이더: 숫자 변수 var 를 min(0)~max(100) 에서 step(10) 씩 (정수, max - min 은 step 의 배수). 값이 바뀌면 emit 이벤트",
        },
        list: {
          ...obj({ w: num, h: num, cols: num, gap: num, pad: num }, ["w", "h"]),
          description: "목록 상자(ui_list): 보이는 상자 w×h. 게임이 만든 칸(parent.id 가 이 상자)을 cols(1) 칸씩 gap(8)·pad(8) 간격으로 늘어놓고 넘긴다. systems 에 list",
        },
      },
      ["x", "y"],
    ),
  ),
  description: "키트로 놓는 UI: panel·button·menu·slider·list 중 하나씩 (x, y = 가운데). 씬에 들어갈 때 키트 프리팹(ui_*) 엔티티로 만든다. 버튼·슬라이더가 있으면 systems 에 focus",
};
/** cursor(마우스 커서)의 꼴 (검증기도 이것으로 값의 타입을 본다) */
export const cursorSchema = {
  ...obj(
    {
      sprite: { ...str, description: "기본 그림 (sprites 이름, 원래 크기). 그림의 anchor 가 포인터 끝 (없으면 왼쪽 위)" },
      over: { ...map(str), description: "컴포넌트 → 그림: 포인터가 그 컴포넌트를 가진 엔티티(충돌 상자) 위면 그 그림. 적은 순서대로 먼저 맞는 것 (예: { \"button\": \"hand\" })" },
    },
    ["sprite"],
  ),
  description: "마우스 커서 그림 (렌더 전용): 브라우저 화살표 대신 포인터 자리에 화면 맨 위로 그린다. 터치·마우스 잠금 중에는 없다",
};
/** touch(모바일 터치 조작)의 꼴 (검증기도 이것으로 값의 타입을 본다) */
export const touchSchema = {
  ...obj({
    move: { enum: ["stick", "dpad", "sides", "none"], description: "이동: stick(조이스틱, 모양은 stick)·dpad(왼쪽 아래 고정 십자 키패드)·sides(아래 양쪽 모퉁이의 왼쪽·오른쪽 버튼, 액션 버튼은 오른쪽 화살표 위로)·none. 8방향으로 left/right/up/down. 없으면 방향 액션이 있고 pointer 게임이 아닐 때 stick" },
    stick: { enum: ["fixed", "floating"], description: "조이스틱 모양: floating(왼쪽 아래 아무 데나 대면 그 자리에 생기고 끌면 따라온다, 기본)·fixed(왼쪽 아래 늘 같은 자리). 마구 돌아다니는 게임은 floating, 정확한 방향 입력이 중요한 게임은 fixed" },
    buttons: { ...arr(str), description: "오른쪽 아래 버튼으로 둘 액션 (첫 번째가 큰 버튼). 이름은 액션 label. 없으면 방향도 마우스도 아닌 액션 모두" },
    leftButtons: { ...arr(str), description: "왼쪽 아래 버튼 액션 (buttons 의 거울 자리). move 가 none 일 때만" },
  }),
  description: "모바일 터치 조작 (터치 기기·?touch=1 에서만 보임). 누르면 그 액션이 입력에 들어간다. 없으면 actions 에서 자동",
};
/** ui(스타일)의 꼴 (검증기도 이것으로 값의 타입을 본다) */
export const uiSchema = {
  ...obj({
    text: obj({ size: num, color: str }),
    button: obj({ w: num, h: num, color: str, sprite: { ...str, description: "바탕 그림 (slice 그림)" }, outline: { ...str, description: "포커스 테두리 색" }, gap: { ...num, description: "menu 에서 버튼 사이 간격" } }),
    panel: obj({ color: str, sprite: str }),
    slider: obj({ fill: { ...str, description: "슬라이더 채움 색" }, pad: { ...num, description: "채움과 가장자리 사이" } }),
    tip: { ...obj({ w: num, h: num }), description: "설명 상자(ui_tip) 크기 (바탕은 panel, 글은 text 보다 조금 작게)" },
  }),
  description: "UI 스타일: 키트 프리팹(ui_button·ui_panel·ui_slider·ui_list·ui_tip)과 widgets 의 크기·색. 안 적은 값은 엔진 기본값",
};

/** game.json 스키마. registry = 쓸 수 있는 시스템 (빌트인 + 기능 모듈. tools/schema.ts 가 모듈을 모아 넘긴다) */
export function gameSchema(registry: SystemRegistry): S {
  const systems = systemsSchema(registry);
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "AronaEngine game definition",
    ...obj(
      {
        $schema: str,
        schemaVersion: { ...num, description: `game.json 형식 버전 (지금 ${SCHEMA_VERSION}). 옛 버전은 조립이 읽을 때 올리고 npm run migrate 가 파일을 고쳐 쓴다` },
        id: { ...str, description: "게임 id (= games/<분류>/<id> 폴더 이름)" },
        title: { ...str, maxLength: 40, description: "게임 이름 (한 줄 40자 이하)" },
        description: { ...str, maxLength: 120, description: "게임 목록에 보이는 한 문장 소개 (한 줄 120자 이하)" },
        author: { ...str, description: "만든 사람 (게임 목록 카드에 보인다). 커뮤니티 게임(games/community/<id>)은 필수, 샘플 게임은 쓰지 않는다" },
        tags: { type: "array", items: { enum: [...GAME_TAGS] }, minItems: MIN_GAME_TAGS, maxItems: MAX_GAME_TAGS, uniqueItems: true, description: `게임 목록 카드의 플레이어용 태그 ${MIN_GAME_TAGS}~${MAX_GAME_TAGS}개 (스팀 태그처럼 장르·시점·그림체·분위기·길이·인원). 엔진 기능 이름은 쓰지 않는다` },
        thumbnail: {
          ...obj({
            image: { enum: ["thumbnail.png"], description: "games/<분류>/<id>/thumbnail.png 를 직접 쓴다 (캡처 필드와 함께 못 씀)" },
            bot: { ...str, description: "자동 캡처 때 플레이할 봇 (기본: idle 이 아닌 마지막 봇)" },
            seed: { ...num, description: "기본 1" },
            seconds: { ...num, description: "캡처 시점(초), 기본 3" },
          }),
          description: "목록·og:image 썸네일. 안 쓰면 게임 첫 화면. bot·seed·seconds 를 쓰면 봇 플레이 화면, image 면 직접 그림",
        },
        tickRate: { ...num, description: "초당 시뮬레이션 틱 수" },
        world,
        view: obj(
          { width: num, height: num, expand: { ...bool, description: "true 면 창 비율이 view 와 다를 때 검은 띠 대신 view 둘레의 월드·배경을 더 그린다 (2D, 보이기만). HUD 는 가까운 화면 가장자리에 붙는다" } },
          ["width", "height"],
        ),
        camera,
        light,
        terrain,
        nav,
        stream,
        actions: map(
          obj(
            {
              keys: arr(str),
              pad: { ...arr(str), description: "게임패드: A B X Y LB RB LT RT Back Start LS RS Up Down Left Right LStickLeft/Right/Up/Down" },
              mouse: { ...arr({ enum: ["left", "middle", "right", "wheelUp", "wheelDown"] }), description: "마우스 버튼, 또는 휠 한 칸(wheelUp·wheelDown: 한 칸마다 한 번 새로 눌림)" },
              label: { ...str, description: "키 설정 화면에 보일 이름 ({@문자열 키}). 없으면 액션 이름" },
            },
            ["keys"],
          ),
        ),
        vars: map(scalarS),
        players: {
          ...obj(
            {
              count: { ...num, description: "플레이어 수 1~4" },
              vars: { ...map(scalarS), description: "플레이어별 값 (플레이어마다 사본). 글에서 {p1.score}, HUD repeat·bar 에서 \"p1.lives\"" },
              keys: { ...arr(map(arr(str))), description: "한 키보드로 함께 할 때 2번부터의 키: [{ 액션: 키들 }, …]" },
            },
            ["count"],
          ),
          description: "여러 플레이어: 입력이 플레이어마다 따로 들어온다 (조종 대상은 컴포넌트 pawn.player)",
        },
        components: { ...map(map(scalarS)), description: "게임 컴포넌트 선언: 이름 → { 필드: 기본값 } (기본값 타입이 필드 타입). {} 는 태그. 빌트인(schema/systems.md 끝의 blink·fsm·lifespan·parent 등)과 시스템 전용 컴포넌트(schema/systems.md)는 선언하지 않는다" },
        sprites: {
          ...map(
            obj({
              image: { ...str, description: "가져온 PNG: images/<이름>.png 의 이름" },
              frame: { ...arr(num), description: "PNG 에서 쓸 조각 [x,y,w,h] px (빼면 그림 전체)" },
              anchor: { ...arr(num), description: "그림 안의 기준점 [x,y]: iso 에서 pos 에 놓을 점 (없으면 아래 가운데), game.json cursor 그림이면 포인터 끝 (없으면 왼쪽 위)" },
              smooth: { ...bool, description: "PNG 조각만: true 면 늘리고 줄일 때 픽셀 사이를 부드럽게 섞는다 (그린 그림·일러스트). 없으면 선명하게 (도트)" },
              slice: { ...arr(num), description: "9분할 [왼, 위, 오른, 아래] px (PNG 조각·픽셀아트): 가운데만 늘려 collider 상자를 채운다" },
              pixels: { ...arr(str), description: "픽셀아트: 한 행씩, 문자 = palette 색, '.' 투명" },
              palette: map(str),
              bones: {
                ...arr(
                  obj(
                    {
                      name: str,
                      parent: { ...str, description: "부모 뼈 (앞에 나온 뼈). 없으면 뿌리: x·y 는 size 상자 좌표" },
                      x: num,
                      y: num,
                      angle: { ...num, description: "쉬는 자세 각도 (도, 시계 방향, 부모에 더해짐)" },
                      sprite: { ...str, description: "이 뼈에 붙는 조각 그림 (뼈대 그림은 안 됨)" },
                      pivot: { ...arr(num), description: "조각 그림에서 관절에 놓일 점 [x,y] (기본 가운데)" },
                      z: { ...num, description: "그리는 순서 (클수록 위)" },
                    },
                    ["name", "x", "y"],
                  ),
                ),
                description: "뼈대 그림: size 상자 안의 뼈들 (부모가 앞에). 뼈대 애니메이션(animations 의 rig)이 움직인다. 엔티티 sprite 로만",
              },
              solids: {
                ...arr(obj({ shape: { enum: ["box", "ball", "cylinder", "cone"] }, size: { ...arr(num), description: "감싼 상자 [x,y,z]" }, at: { ...arr(num), description: "가운데 [x,y,z]" }, turn: { ...arr(num), description: "돌리기 [x축,y축,z축] 도" }, color: str, rough: { ...num, description: "거칠기 0..1 (낮으면 반짝인다)" }, metal: { ...num, description: "금속성 0..1" } }, ["shape", "size", "color"])),
                description: "3D 그림: 도형을 쌓은 입체 (x 오른쪽·y 앞·z 위, 원점 = 엔티티 발, 앞 = +x). camera.orbit 씬의 엔티티 sprite 로만 (docs/reference/game-3d.md)",
                [TOPIC]: "3d",
              },
              model: { ...str, description: "가져온 glTF 모델 (models/<이름>.glb)", [TOPIC]: "3d" },
              scale: { ...num, description: "모델 단위 1 = 몇 px (기본 1)", [TOPIC]: "3d" },
              rough: { ...num, description: "모델 재질의 거칠기·금속성 (없으면 glTF 값. 둘 다 적는다)", [TOPIC]: "3d" },
              metal: { ...num, [TOPIC]: "3d" },
              feet: { ...arr(str), description: "발 맞추기(IK): 발 뼈 이름들 (지형 비탈에서 발을 땅에 맞춘다, 그리기만)", [TOPIC]: "3d" },
              size: { ...vec, description: "벡터 그림 상자 크기 (shapes 좌표계)" },
              shapes: arr(
                obj(
                  {
                    line: { ...arr(num), description: "꺾은선 [x1,y1,x2,y2,...]" },
                    closed: bool,
                    circle: { ...arr(num), description: "[cx,cy,r]" },
                    poly: { ...arr(num), description: "채운 다각형 [x1,y1,x2,y2,...] (점 3개 이상, 변이 엇갈리지 않게)" },
                    color: str,
                    color2: { ...str, description: "poly 만: 아래 색. size 상자 위(color)→아래(color2) 세로 그라데이션" },
                    width: { ...num, description: "선·고리 굵기 (circle 에 없으면 채움)" },
                  },
                  ["color"],
                ),
              ),
            }),
          ),
          description: "그림: 픽셀아트(pixels+palette), 벡터(size+shapes), PNG 조각(image+frame), 뼈대(size+bones), 또는 3D 입체(solids)",
        },
        images: { ...map(obj({ src: str, width: num, height: num }, ["src", "width", "height"])), description: "생성물: npm run assemble 이 images/<이름>.png 에서 채운다 (game.json 에 쓰지 않는다)" },
        models: { ...map(obj({ src: str, clips: map(num), size: arr(num), bones: arr(str) }, ["src", "clips", "size", "bones"])), description: "생성물 (직접 쓰지 않는다)", [TOPIC]: "3d" },
        prefabs: map(
          obj({
            extends: { ...str, description: "이어받을 프리팹. 적은 값만 덮어쓰고 components 는 필드별로 합침" },
            children: { ...arr(obj({ prefab: str, offset: vec, flip: { ...bool, description: "부모 facing 이 -1 이면 오프셋 반전 (기본 true)" } }, ["prefab"])), description: "함께 생성되는 자식 (parent 컴포넌트 + followParent 로 따라감)" },
            components: { ...map(map(scalarS)), description: "컴포넌트 이름 → 필드 값 (선언된 기본값을 덮어씀). {} 는 태그" },
            pos: vec,
            vel: vec,
            collider: { ...obj({ shape: { enum: ["rect", "circle"] }, w: num, h: num }), description: "충돌 모양 (pos 가 가운데). rect: 가로 w·세로 h, circle: w = h = 지름. 기본 rect 16×16" },
            color: str,
            sprite: str,
            facing: { enum: [-1, 1], description: "바라보는 방향 (없으면 vel.x 로 좌우 반전)" },
            z: { ...num, description: "그리는 순서: 클수록 위 (기본 0, 같으면 생성 순)" },
          }),
        ),
        initial,
        tilemap,
        audio: { ...map(obj({ src: str }, ["src"])), description: "생성물 (audio/ 폴더)" },
        sounds: map({
          oneOf: [
            obj({ wave, freq: num, freqEnd: num, duration: num, volume: num }, ["wave", "freq", "duration"]),
            obj({ file: str, volume: num }, ["file"]),
          ],
        }),
        sfx: map(str),
        systems,
        hud,
        ui: uiSchema,
        widgets: widgetsSchema,
        animations: map({
          oneOf: [
            obj({ frames: arr(str), frameMs: { oneOf: [num, arr(num)], description: "프레임 하나를 보여 주는 ms: 숫자(모든 프레임) 또는 프레임마다의 배열" }, loop: bool }, ["frames", "frameMs"]),
            obj(
              {
                rig: { ...str, description: "뼈대 그림(sprites 의 bones) 이름" },
                seconds: { ...num, description: "한 바퀴 길이 (초)" },
                loop: bool,
                ease: { enum: EASE_NAMES, description: "키 사이 곡선 (기본 inOutSine)" },
                bones: { ...map(obj({ angle: arr(arr(num)), x: arr(arr(num)), y: arr(arr(num)) })), description: "뼈 이름 → 쉬는 자세에 더할 angle(도)·x·y 키 [[시간 0..1, 값], ...]" },
              },
              ["rig", "seconds", "bones"],
            ),
            { ...obj({ model: str, clip: str, loop: bool, speed: num }, ["model", "clip"]), description: "모델 애니메이션: 모델 그림 model 을 glTF 클립 clip 으로", [TOPIC]: "3d" },
          ],
        }),
        particles: map(
          obj(
            {
              count: { ...num, description: "한 번에 터지는 수 (fx 로 터뜨릴 때 필수, emitter 컴포넌트는 안 본다)" },
              speed: arr(num),
              lifespan: { ...num, description: "초" },
              size: num,
              colors: arr(str),
              gravity: num,
              angle: { ...num, description: "발사 중심 각도(도), -90 = 위" },
              spread: { ...num, description: "퍼짐 각도(도), 기본 360" },
              blend: { enum: ["normal", "add", "multiply", "screen"], description: "섞는 방식, 기본 normal. add 면 겹칠수록 밝게 (불꽃·빛)" },
              stretch: { ...num, description: "3D: 날아가는 쪽으로 size 의 몇 배로 늘인다, 기본 1" },
              solid: { ...bool, description: "벽·바닥·강체에 튀는 조각 (연출만)" },
              bounce: { ...num, description: "solid 탄성 0~1" },
            },
            ["speed", "lifespan", "colors"],
          ),
        ),
        fx: { ...map(str), description: "이벤트 타입 → 파티클 이름" },
        music: map({
          oneOf: [
            obj(
              {
                bpm: num,
                stepsPerBeat: num,
                loop: bool,
                voices: arr(obj({ wave, notes: { ...str, description: "C4 E4 G4 - _ (- 쉼표, _ 늘임)" }, volume: num }, ["wave", "notes"])),
              },
              ["bpm", "voices"],
            ),
            obj(
              {
                file: str,
                bpm: num,
                offset: num,
                loop: bool,
                loopStart: num,
                loopEnd: num,
                volume: num,
              },
              ["file"],
            ),
          ],
        }),
        bgm: str,
        scenes: map(
          obj({
            world,
            camera,
            light,
            terrain,
            nav,
            tilemap,
            stream,
            initial,
            systems,
            hud,
            widgets: widgetsSchema,
            vars: map(scalarS),
            players: { ...obj({ vars: map(scalarS) }), description: "씬 진입 시 모든 플레이어의 값을 덮어씀" },
            bgm: str,
            onWin: str,
            onLose: str,
            readyTicks: { ...num, description: "이 씬에서 플레이어 조작이 먹기 시작하는 sceneTick (출발 카운트다운처럼 처음 n 틱은 일부러 입력에 반응하지 않는다. 기본 0). 게임 시스템이 ctx.def.scenes 에서 읽어 그동안 조작을 막고, 브라우저 스모크 검사는 이만큼 기다린 뒤 입력 반응을 본다" },
            mouseLook: { ...bool, description: "이 씬만의 mouseLook (없으면 올린 씬도 게임 값. 메뉴 씬은 false + pointer true)" },
            pointer: { ...bool, description: "이 씬만의 pointer (없으면 게임 값)" },
            result: { enum: ["won", "lost"], description: "결과 화면 씬: 헤드리스는 여기서 판 종료" },
            backdrop,
            dark: { ...str, description: "2D 어둠 색 (#rgb·#rrggbb, #fff = 어둠 없음): 월드 층에 곱한다. glow 컴포넌트 엔티티 둘레만 밝다" },
            transition,
            transitionOn,
            post: { ...post, description: "이 씬의 후처리 (게임의 post 를 통째로 바꾼다, {} = 끔). 올린 씬에 없으면 아래 씬의 것이 이어진다" },
            touch: { ...touchSchema, description: "이 씬의 터치 조작 (없으면 게임의 touch, 버튼 위젯이 있는 씬은 없음)" },
            cursor: { ...cursorSchema, description: "이 씬의 마우스 커서 (없으면 게임의 cursor)" },
          }),
        ),
        startScene: str,
        locale: {
          ...obj(
            {
              langs: { ...arr(str), description: "언어 코드 (예: [\"ko\", \"en\"]). 첫 번째가 기본 언어. 없으면 언어 하나 (var 도 뺀다)" },
              var: { ...str, description: "지금 언어 코드(langs 의 하나)를 담은 문자열 vars 이름" },
              strings: {
                ...map({ oneOf: [localeText, obj({ keys: localeText, touch: localeText, pad: localeText }, ["keys"])] }),
                description: "키 → 글 (langs 순서의 배열, langs 가 없으면 문자열). 글에서 {@키} 로 쓴다. 장치마다 다른 글은 { keys(키보드·마우스), touch, pad } (빠지면 keys): 마지막으로 쓴 장치의 글이 보인다",
              },
            },
            ["strings"],
          ),
          description: "다국어 글",
        },
        save: obj({ vars: arr(str), slots: num, version: num, from: { ...arr(str), description: "옛 게임 id 들 (id 를 바꿨을 때): 브라우저가 처음 열 때 새 id 에 없는 저장을 옛 id 에서 복사한다" } }, ["vars"]),
        volume: { ...str, description: "소리 크기(0~100)를 담은 vars 이름 (설정 화면이 그 변수를 바꾼다)" },
        musicVolume: str,
        sfxVolume: str,
        lookSpeed: { ...str, description: "시점 감도(%, 100 = 기본)를 담은 vars 이름 (mouseLook)" },
        keySettings: { ...str, description: "키 설정 화면을 여는 이벤트 이름 (설정 메뉴 버튼의 emit). 바꾼 키는 브라우저가 저장한다" },
        share: { ...obj({ text: str }, []), description: "판이 끝나면 기록 공유 버튼" },
        ghost: { ...obj({ tag: str, finish: str }, ["tag", "finish"]), description: "최고 기록 고스트" },
        online: { ...str, description: "온라인 방 화면을 여는 이벤트 이름 (players.count 2 이상). 브라우저가 두 기기를 서버 없이 직접 이어(WebRTC) 같은 판을 돌린다: 기기마다 한 플레이어, 방을 만든 쪽이 1번" },
        touch: touchSchema,
        cursor: cursorSchema,
        pointer: { ...bool, description: "마우스/터치 위치를 ctx.pointer 로 시뮬레이션에 전달" },
        mouseLook: { ...bool, description: "캔버스를 누르면 마우스를 잠그고 민 거리(화면 px)를 ctx.mouseLook 으로 전달 (터치는 끌기). 1인칭 시점" },
        drawOrder: { enum: ["y"], description: "y: 같은 z 안에서 발이 아래인 엔티티가 앞" },
        backdrop,
        dark: { ...str, description: "2D 어둠 색 (#rgb·#rrggbb, #fff = 어둠 없음): 월드 층에 곱한다. glow 컴포넌트 엔티티 둘레만 밝다" },
        shake: { ...map(num), description: "이벤트 타입 → 화면 흔들림 px" },
        hitStop: { ...map(num), description: "이벤트 → 멈춤 ms" },
        vibrate: { ...map(num), description: "이벤트 → 진동 ms" },
        transition,
        transitionOn,
        post,
        // 기능 모듈 데이터 (dataMap): 그 모듈을 쓰는 게임만
        ...Object.fromEntries(dataDecls(registry).map((d) => [d.key, { ...map(d.item.schema()), description: `${d.doc} (기능 모듈 데이터)` }])),
      },
      ["schemaVersion", "id", "title", "description", "tickRate", "world", "actions", "vars", "initial", "systems"],
    ),
  };
}

/** 이 스키마가 쓰는 부분집합만 지원하는 작은 검증기 (의존성 없이 테스트용) */
export function checkSchema(schema: S, value: unknown, path = "$"): string[] {
  if (schema.oneOf) {
    // 꼴 가운데 정확히 하나만 맞아야 한다. 아니면 가장 가까운 꼴(오류가 가장 적은)의 오류를 보여 준다
    const results = (schema.oneOf as S[]).map((alt) => checkSchema(alt, value, path));
    const ok = results.filter((r) => r.length === 0).length;
    if (ok === 1) return [];
    if (ok > 1) return [`${path}: 여러 꼴에 동시에 맞는다`];
    return results.reduce((a, b) => (b.length < a.length ? b : a));
  }
  const errs: string[] = [];
  const t = schema.type as string | string[] | undefined;
  const typeOf = (v: unknown) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v);
  if (t && !(Array.isArray(t) ? t : [t]).includes(typeOf(value))) return [`${path}: ${t} 이어야 함 (실제 ${typeOf(value)})`];
  if (schema.enum && !(schema.enum as unknown[]).includes(value)) errs.push(`${path}: ${JSON.stringify(schema.enum)} 중 하나여야 함`);
  if (typeOf(value) === "array" && schema.items) (value as unknown[]).forEach((v, i) => errs.push(...checkSchema(schema.items as S, v, `${path}[${i}]`)));
  if (typeOf(value) === "object") {
    const o = value as Record<string, unknown>;
    const props = (schema.properties ?? {}) as Record<string, S>;
    for (const r of (schema.required ?? []) as string[]) if (!(r in o)) errs.push(`${path}.${r}: 필수`);
    for (const [k, v] of Object.entries(o)) {
      if (props[k]) errs.push(...checkSchema(props[k], v, `${path}.${k}`));
      else if (schema.additionalProperties === false) errs.push(`${path}.${k}: 스키마에 없는 필드`);
      else if (typeof schema.additionalProperties === "object") errs.push(...checkSchema(schema.additionalProperties as S, v, `${path}.${k}`));
    }
  }
  return errs;
}

/**
 * 스키마를 AI가 읽기 좋은 짧은 텍스트로 요약한다 (`npm run schema` → schema/game.schema.md).
 * 표기: `키?` 선택, `T[]` 배열, `{[이름]: T}` 맵, `"a"|"b"` 열거, `A | B` 둘 중 한 꼴, `# 설명`.
 * topic "3d" 면 3D 전용 필드만 자리(경로)와 함께 (schema/game-3d.schema.md). 기본 요약에는 그 필드가 빠진다
 */
export function schemaSummary(schema: S, topic?: "3d"): string {
  // 씬의 camera·tilemap·hud 처럼 최상위와 이름·꼴이 같은 필드는 다시 풀어 쓰지 않고 `= 이름` 으로 적는다 (설명이 다르면 그 설명은 남긴다)
  const shape = (s: S) => JSON.stringify({ ...s, description: undefined });
  const top = (schema.properties ?? {}) as Record<string, S>;
  const sameAsTop = (k: string, v: S) => !topic && top[k] !== undefined && (v.type === "object" || v.type === "array" || v.oneOf !== undefined) && shape(top[k]) === shape(v);
  const t = (s: S): string => {
    if (s.oneOf) return (s.oneOf as S[]).filter((alt) => topic !== undefined || alt[TOPIC] === undefined).map((alt) => t(alt)).join(" | ");
    if (s.enum) return (s.enum as unknown[]).map((v) => JSON.stringify(v)).join("|");
    if (s.type === "array") return `${wrap(t(s.items as S))}[]`;
    if (s.type === "object" && s.properties) return `{${fields(s).join(", ")}}`;
    if (s.type === "object" && typeof s.additionalProperties === "object") return `{[이름]: ${t(s.additionalProperties as S)}}`;
    return Array.isArray(s.type) ? s.type.join("|") : String(s.type ?? "any");
  };
  const wrap = (x: string) => (x.includes("|") && !x.startsWith("{") ? `(${x})` : x);
  const note = (s: S) => (s.description ? ` # ${s.description}` : "");
  const shown = ([k, v]: [string, S]) => k !== "$schema" && (topic !== undefined || v[TOPIC] === undefined);
  const fields = (s: S): string[] => {
    const req = (s.required ?? []) as string[];
    return Object.entries(s.properties as Record<string, S>)
      .filter(shown)
      .map(([k, v]) => {
        const same = s !== schema && sameAsTop(k, v);
        const desc = note(v) && !(same && v.description === top[k]!.description) ? ` /*${String(v.description)}*/` : "";
        return `${k}${req.includes(k) ? "" : "?"}: ${same ? `= ${k}` : t(v)}${desc}`;
      });
  };
  const head = (title: string, more: string) => `# ${title} (자동 생성: npm run schema)\n\n표기: \`키?\` 선택, \`T[]\` 배열, \`{[이름]: T}\` 맵, \`"a"|"b"\` 열거${topic ? "" : ", `= 키` 최상위의 같은 이름 필드와 같은 꼴"}. ${more}\n\n\`\`\`\n`;
  if (topic) {
    // 주제 필드를 찾아 내려가며 자리와 함께 적는다. 같은 노드(게임과 씬이 함께 쓰는 camera·light)는 처음 자리만
    const seen = new Set<S>(), out: string[] = [];
    const walk = (s: S, path: string) => {
      if (seen.has(s)) return;
      seen.add(s);
      for (const [k, v] of Object.entries((s.properties ?? {}) as Record<string, S>)) {
        if (v[TOPIC] === topic && !seen.has(v)) out.push(`${path}${k}: ${t(v)}${note(v)}`), seen.add(v);
        else walk(v, `${path}${k}.`);
      }
      if (typeof s.additionalProperties === "object") walk(s.additionalProperties as S, `${path}<이름>.`);
      if (typeof s.items === "object") walk(s.items as S, path);
      // 여러 꼴 가운데 주제 전용 꼴 (예: 모델 애니메이션)
      for (const alt of (s.oneOf ?? []) as S[]) if (alt[TOPIC] === topic && !seen.has(alt)) out.push(`${path.slice(0, -1)}: ${t(alt)}${note(alt)}`), seen.add(alt);
    };
    walk(schema, "");
    return `${head("game.json 스키마 요약: 3D 필드", "나머지 필드는 game.schema.md, 쓰는 법은 docs/reference/game-3d.md.")}${out.join("\n")}\n\`\`\`\n`;
  }
  const req = (schema.required ?? []) as string[];
  const lines = Object.entries(schema.properties as Record<string, S>)
    .filter(shown)
    .map(([k, v]) => `${k}${req.includes(k) ? "" : "?"}: ${t(v)}${note(v)}`);
  return `${head("game.json 스키마 요약", "전체 스키마는 game.schema.json.")}${lines.join("\n")}\n\`\`\`\n`;
}
