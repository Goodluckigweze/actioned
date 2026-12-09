-- Actioned: meetings, decisions, questions and tasks tables.
-- Applied automatically by Netlify Database on deploy.
-- The application also runs CREATE TABLE IF NOT EXISTS on first use,
-- so the app stays healthy even if this file is ever missed.
-- Decisions and questions are their own tables, joined back to their
-- meeting, so the workspace views (decisions log, owner roll-up,
-- due watch) are real relational queries, not document reads.
CREATE TABLE IF NOT EXISTS meetings (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  board TEXT NOT NULL,
  title TEXT NOT NULL,
  date_label TEXT NOT NULL DEFAULT 'No date given',
  notes TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'ai-gateway',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS decisions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  board TEXT NOT NULL,
  meeting_id BIGINT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS questions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  board TEXT NOT NULL,
  meeting_id BIGINT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tasks (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  board TEXT NOT NULL,
  meeting_id BIGINT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  owner TEXT NOT NULL DEFAULT 'Unassigned',
  due TEXT NOT NULL DEFAULT 'No date given',
  done BOOLEAN NOT NULL DEFAULT false,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS meetings_board_idx ON meetings (board, id);
CREATE INDEX IF NOT EXISTS decisions_meeting_idx ON decisions (meeting_id, position, id);
CREATE INDEX IF NOT EXISTS questions_meeting_idx ON questions (meeting_id, position, id);
CREATE INDEX IF NOT EXISTS tasks_meeting_idx ON tasks (meeting_id, position, id);
CREATE INDEX IF NOT EXISTS tasks_board_idx ON tasks (board, id);
