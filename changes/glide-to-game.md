major
- 빌트인 시스템·컴포넌트 `glide`(활공)를 엔진에서 뺐다: 행동이고 Hookwing 하나만 써서 그 게임 규칙 `glide` 로 옮겼다 (수치는 `with`, 날개를 편 상태는 `courier.glide`).
- 빌트인 `tether`(줄)는 이제 `height` 없는 2D 엔티티에도 쓴다: 엔티티 자리가 줄 끝이라 옆에서 보는 판에서 `gravity` 와 함께 그네를 탄다 (z 무시). height 가 있으면 전처럼 몸 위끝.
