// 묶음 글꼴: 게임 글자를 어느 기계에서나 같게 그리려고 Noto Sans KR 을 함께 싣는다. 빌드는 게임이 쓰는 글자만 추려 HTML 에 넣고, 개발 서버는 파일을 통째로 준다.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

// subset-font 는 타입 선언이 없는 CommonJS 패키지라 require 로 불러 여기서 타입을 붙인다
const subsetFont: (font: Buffer, text: string, options: { targetFormat: "woff2" }) => Promise<Buffer> = createRequire(import.meta.url)("subset-font");

export const FONT_FILE = "engine/browser/fonts/NotoSansKR-Bold.ttf";
/** 글꼴 이름·굵기는 engine/browser/text-layer.ts 의 FONT_FAMILY 와 같아야 한다 */
export const fontFace = (src: string) => `@font-face{font-family:"Noto Sans KR";font-weight:700;src:${src}}`;

const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join(""); // 숫자·영문은 실행 중에 만들어지는 글(점수 등)에도 나온다

/** 번들에 나오는 글자만 남긴 글꼴을 CSS 에 바로 넣는다. 번들은 esbuild `charset: "utf8"` 로 만들어 한글이 그대로 있어야 한다 */
export async function embeddedFontFace(bundle: string): Promise<string> {
  const subset = await subsetFont(readFileSync(FONT_FILE), ASCII + [...new Set(bundle)].join(""), { targetFormat: "woff2" });
  return fontFace(`url(data:font/woff2;base64,${subset.toString("base64")}) format("woff2")`);
}
