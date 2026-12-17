-- Measurement truth (owner 2026-12, conversion check step 1): the site records the
-- "visit" step itself, so the measurement kit's events (page_view first) are stored
-- server-side instead of being answered with an empty 204. probe = 1 marks an
-- automated browser's events; they are kept for QA but never counted as visits.
CREATE TABLE IF NOT EXISTS site_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  props TEXT,
  sid TEXT,
  probe INTEGER NOT NULL DEFAULT 0,
  at TEXT,
  received_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS site_events_name_idx ON site_events (name, received_at);
CREATE INDEX IF NOT EXISTS site_events_sid_idx ON site_events (sid, received_at);
