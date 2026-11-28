# 이름 규칙

> 파일·타입·함수·변수·game.json 항목 이름을 지을 때 읽는다. 코드는 `npm run naming`, game.json 은 검증기(`npm test`·`sim`)가 검사한다.

- **파일:** 소문자 케밥(`render-canvas.ts`), 테스트는 대상 옆 `<대상>.test.ts`.
- **코드:** 타입·인터페이스는 PascalCase(`GameDef`), 함수·변수·시스템·Op 은 camelCase(`moveAndCollide`), 모듈 최상위의 고정 표·한계값·정규식 const 만 UPPER_SNAKE(`MAX_EXTENDS_DEPTH`).
- **game.json:** 정의 항목(컴포넌트·프리팹·스프라이트·애니메이션·씬·사운드·음악·파티클, 항목 파일 이름도)은 snake_case(`rock_big`), 컴포넌트 필드·vars 는 코드에서 `"health.hp"` 처럼 쓰므로 camelCase(`jumpBuf`), 액션·이벤트는 소문자 한 단어. 데이터 이름을 snake_case 로 두는 건 코드 식별자와 눈으로 구분되고 에셋 이름의 흔한 관례라서다.
- **같은 개념은 엔진·game.json·문서에서 같은 이름**을 쓴다 (검색 한 번에 다 나오게).
