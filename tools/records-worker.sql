-- 사람 플레이 기록 표 (tools/records-worker.ts). 판 하나가 한 줄: 보낸 사람에 대한 열은 없다.
CREATE TABLE IF NOT EXISTS records (
  id TEXT PRIMARY KEY, -- 판마다 브라우저가 만든 무작위 값 (같은 판을 다시 보내면 덮어쓴다)
  game TEXT NOT NULL,
  build TEXT NOT NULL, -- 기록한 빌드(커밋): 그 커밋에서 npm run sim -- <game> --replay 로 재현한다
  day TEXT NOT NULL, -- 받은 날 (YYYY-MM-DD)
  round TEXT NOT NULL -- PlayRound JSON
);
CREATE INDEX IF NOT EXISTS records_game ON records (game);
