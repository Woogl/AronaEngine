// 빌드가 게임마다 빼는 엔진 부분: 정의가 온라인 판·3D 그림을 쓰지 않으면 tools/build.ts 가 ARONA_ONLINE·ARONA_3D 를 false 로 넣어 그 코드를 번들에서 지운다 (개발 서버·테스트에는 없어서 모두 켠다).
// 쓰는 파일은 `declare const ARONA_3D: boolean | undefined;` 를 두고 `typeof ARONA_3D === "undefined" || ARONA_3D` 를 그 자리에 적는다 (esbuild 가 모듈을 건너서는 상수를 접지 못해 함수로 묶으면 지워지지 않는다).
import { is3d } from "../sim/solid.ts";
import type { GameDef } from "../sim/types.ts";

/** 3D 그림(입체·glTF 모델)이나 지형을 쓰는 게임인가: 렌더러가 깊이 버퍼·멀티샘플·mesh 그리기를 붙이고, 빌드가 3D 코드를 싣는다 */
export const uses3d = (def: GameDef): boolean => Object.values(def.sprites ?? {}).some(is3d) || !!def.terrain || Object.values(def.scenes ?? {}).some((sc) => sc.terrain);

/** 빌드가 넣는 값 (esbuild define): 이 게임이 쓰지 않는 엔진 부분은 false */
export const partDefines = (def: GameDef): Record<string, string> => ({ ARONA_ONLINE: String(def.online !== undefined), ARONA_3D: String(uses3d(def)) });
