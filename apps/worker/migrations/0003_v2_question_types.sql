-- Recreate questions table to support new question types: multi_select, type_answer, poll, word_cloud
PRAGMA foreign_keys = OFF;

CREATE TABLE questions_new (
  id TEXT PRIMARY KEY,
  quiz_id TEXT NOT NULL,
  order_index INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('multiple_choice', 'true_false', 'multi_select', 'type_answer', 'poll', 'word_cloud')),
  prompt TEXT NOT NULL,
  image_url TEXT,
  options_json TEXT NOT NULL,
  time_limit_sec INTEGER NOT NULL DEFAULT 20,
  points_multiplier INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
);

INSERT INTO questions_new (id, quiz_id, order_index, type, prompt, image_url, options_json, time_limit_sec, points_multiplier)
SELECT id, quiz_id, order_index, type, prompt, image_url, options_json, time_limit_sec, points_multiplier FROM questions;

DROP TABLE questions;
ALTER TABLE questions_new RENAME TO questions;

CREATE INDEX IF NOT EXISTS idx_questions_quiz_order
  ON questions (quiz_id, order_index);

PRAGMA foreign_keys = ON;
