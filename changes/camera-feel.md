minor
- 2D 카메라 손맛 (game.json·씬 `camera`): `deadzone`(화면 가운데 상자 안에서는 서 있다), `speed`(따라가는 빠르기, 숫자나 숫자 vars 이름), `lookdown`(떨어질 때 아래를 더), `offset`, `rooms`(따라가는 엔티티가 든 방 안에만 머문다), `fit`(follow 엔티티 여럿을 모두 보이게 줌을 줄이고, 다 못 담으면 번호가 가장 작은 엔티티를 화면 안에), `focus`(문자열 변수로 따라갈 컴포넌트를 바꾼다, 3D 도).
- 2D 카메라는 follow 컴포넌트를 가진 엔티티 모두를 감싼 가운데를 따라간다 (하나면 전과 같다).
- 샘플: Arona Run 보스 등장 연출(focus·speed), Gloomspire 대회랑 층별 방과 아래 보기, Ember Crypt 보스전에서 주인공과 보스를 함께 잡는 줌.
