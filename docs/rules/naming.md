# 이름 규칙

> 파일·타입·함수·변수·game.json 항목 이름을 지을 때 읽는다. 코드는 `npm run naming`, game.json 은 검증기(`npm test`·`sim`)가 검사한다.

- **파일:** 소문자 케밥(`render-webgpu.ts`), 테스트는 대상 옆 `<대상>.test.ts`.
- **코드:** 타입·인터페이스는 PascalCase(`GameDef`), 함수·변수·시스템은 camelCase(`moveAndCollide`), 모듈 최상위의 고정 표·한계값·정규식 const 만 UPPER_SNAKE(`MAX_EXTENDS_DEPTH`).
- **game.json:** 정의 항목(컴포넌트·프리팹·스프라이트·애니메이션·씬·사운드·음악·파티클·대사, 항목 파일 이름도)은 snake_case(`rock_big`), 컴포넌트 필드·vars 는 코드에서 `"health.hp"` 처럼 쓰므로 camelCase(`jumpBuf`), 액션·이벤트는 소문자 한 단어. 데이터 이름을 snake_case 로 두는 건 코드 식별자와 눈으로 구분되고 에셋 이름의 흔한 관례라서다.
- **시스템 파라미터:** 틱 길이·주기는 `xxxTicks`(`invulnTicks`·`everyTicks`, 초가 아니라 틱), 시스템이 다루는 엔티티를 고르는 컴포넌트는 `tag`(하나 또는 배열, 두 엔티티의 짝이면 `a`·`b`), 내는 이벤트는 `event`·`xxxEvent`. 비율은 `xxxRatio`, 각도(도)는 접미사 없이 (`spread`·`turn`).
- **같은 개념은 엔진·game.json·문서에서 같은 이름**을 쓴다 (검색 한 번에 다 나오게).
