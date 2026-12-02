CREATE TABLE IF NOT EXISTS quizzes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY,
  quiz_id TEXT NOT NULL,
  order_index INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('multiple_choice', 'true_false')),
  prompt TEXT NOT NULL,
  image_url TEXT,
  options_json TEXT NOT NULL,
  time_limit_sec INTEGER NOT NULL DEFAULT 20,
  points_multiplier INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_questions_quiz_order
  ON questions (quiz_id, order_index);

CREATE TABLE IF NOT EXISTS game_sessions (
  id TEXT PRIMARY KEY,
  quiz_id TEXT NOT NULL,
  quiz_title TEXT NOT NULL,
  pin TEXT NOT NULL,
  host_email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  player_count INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL,
  ended_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_sessions_started
  ON game_sessions (started_at DESC);

CREATE TABLE IF NOT EXISTS session_results (
  session_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  nickname TEXT NOT NULL,
  score INTEGER NOT NULL,
  rank INTEGER NOT NULL,
  correct_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, player_id),
  FOREIGN KEY (session_id) REFERENCES game_sessions(id) ON DELETE CASCADE
);
