minor
- 게임이 직접 그린다: 게임 폴더의 선택 파일 `view.ts` 가 `view: GameView` 를 내보내고 main.ts 가 `boot(def, systems, { view })` 로 넘기면, 씬 층마다 그 층의 State 를 읽어 `back`(엔티티 밑)·`front`(엔티티 위) 월드 좌표와 `screen`(HUD 위) 그리기 명령을 더한다. 브라우저 전용이라 시뮬레이션·해시와 무관하고 `Math.sin`·실제 시간(`seconds`)을 쓸 수 있다. `view.ts` 는 main.ts 와 테스트만 import 한다.
- Arona Run 의 밧줄을 엔티티(`rope_line` 프리팹·컴포넌트, `ropeLine` 시스템) 대신 `view.ts` 로 그린다.
