CREATE TABLE IF NOT EXISTS assignments (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  quiz_id TEXT NOT NULL,
  quiz_title TEXT NOT NULL,
  created_by TEXT NOT NULL,
  opens_at INTEGER NOT NULL,
  closes_at INTEGER NOT NULL,
  require_identity INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS assignment_attempts (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL,
  nickname TEXT NOT NULL,
  identity TEXT,
  current_index INTEGER NOT NULL DEFAULT 0,
  question_started_at INTEGER NOT NULL,
  question_expires_at INTEGER NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0,
  correct_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'in_progress',
  started_at INTEGER NOT NULL,
  completed_at INTEGER,
  FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS assignment_answers (
  attempt_id TEXT NOT NULL,
  question_index INTEGER NOT NULL,
  answer_text TEXT NOT NULL,
  is_correct INTEGER NOT NULL,
  points_earned INTEGER NOT NULL,
  PRIMARY KEY (attempt_id, question_index),
  FOREIGN KEY (attempt_id) REFERENCES assignment_attempts(id) ON DELETE CASCADE
);
