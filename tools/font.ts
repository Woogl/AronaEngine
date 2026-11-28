// 묶음 글꼴: 게임 글자를 어느 기계에서나 같게 그리려고 Noto Sans KR 을 함께 싣는다. 빌드는 게임이 쓰는 글자만 추려 HTML 에 넣고, 개발 서버는 파일을 통째로 준다.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

// subset-font 는 타입 선언이 없는 CommonJS 패키지라 require 로 불러 여기서 타입을 붙인다
const subsetFont: (font: Buffer, text: string, options: { targetFormat: "woff2"; preserveNameIds: number[] }) => Promise<Buffer> = createRequire(import.meta.url)("subset-font");

export const FONT_FILE = "engine/browser/fonts/NotoSansKR-Bold.ttf";
/** 글꼴 이름·굵기는 engine/browser/text-layer.ts 의 FONT_FAMILY 와 같아야 한다 */
export const fontFace = (src: string) => `@font-face{font-family:"Noto Sans KR";font-weight:700;src:${src}}`;

const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join(""); // 숫자·영문은 실행 중에 만들어지는 글(점수 등)에도 나온다

/** 번들에 나오는 글자만 남긴 글꼴을 CSS 에 바로 넣는다. 번들은 esbuild `charset: "utf8"` 로 만들어 한글이 그대로 있어야 한다 */
export async function embeddedFontFace(bundle: string): Promise<string> {
  // 엔진 안내 문구가 한글이라 번들에는 늘 한글이 있다. 없으면 번들이 \u 이스케이프로 나온 것이고, 그대로 두면 한글이 전부 시스템 글꼴로 떨어진다
  if (!/[가-힣]/.test(bundle)) throw new Error("번들에 한글이 없다: esbuild charset 이 utf8 인지 확인 (글꼴에 넣을 글자를 번들에서 찾는다)");
  // 이름 표의 13·14 (라이선스 글·주소)를 남긴다: OFL 은 사본마다 저작권·라이선스 고지를 요구한다
  const subset = await subsetFont(readFileSync(FONT_FILE), ASCII + [...new Set(bundle)].join(""), { targetFormat: "woff2", preserveNameIds: [13, 14] });
  return fontFace(`url(data:font/woff2;base64,${subset.toString("base64")}) format("woff2")`);
}
