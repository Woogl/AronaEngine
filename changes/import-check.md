minor
- 가져오기 검증: 조립이 모델(glb·gltf)의 숫자가 아닌 꼭짓점·애니메이션 값, 꼭짓점 수를 넘는 삼각형 번호, 거꾸로 가는 키 시간, 들어 있는 텍스처 크기와 그림(images/*.png) 크기를 보고, 상한(삼각형 5만·파일 8MB·텍스처 한 변 8192px (images/*.png 는 아틀라스 둘레를 빼고 8190px), `tools/import-check.ts` 의 `IMPORT_LIMITS`)을 넘으면 조립 오류를 낸다.
