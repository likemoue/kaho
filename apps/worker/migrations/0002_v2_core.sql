CREATE TABLE IF NOT EXISTS media_assets (
  id TEXT PRIMARY KEY,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  data_base64 TEXT NOT NULL,
  uploaded_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS session_answers (
  session_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  question_index INTEGER NOT NULL,
  prompt TEXT NOT NULL,
  answer_text TEXT NOT NULL,
  is_correct INTEGER NOT NULL,
  points_earned INTEGER NOT NULL,
  PRIMARY KEY (session_id, player_id, question_index),
  FOREIGN KEY (session_id) REFERENCES game_sessions(id) ON DELETE CASCADE
);

ALTER TABLE game_sessions ADD COLUMN settings_json TEXT;
ALTER TABLE quizzes ADD COLUMN settings_json TEXT;
ALTER TABLE quizzes ADD COLUMN visibility TEXT NOT NULL DEFAULT 'shared';
