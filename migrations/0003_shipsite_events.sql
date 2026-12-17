-- Measurement contract (owner-accounts.md, "Events"): the record the kit and
-- QA read is D1 table shipsite_events with the contract's shape — id "evt_"
-- + 16 hex, name, path, props, occurred_at (ISO), sid (empty in aggregate
-- mode). The earlier site_events table (0002) kept the same facts; this
-- migration renames it onto the contract shape without losing rows. Probe
-- stays in props as the kit sends it; the 90-day cleanup stays a separate
-- owner-approved step, never this add-only migration.
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  props TEXT,
  occurred_at TEXT,
  sid TEXT
);
CREATE INDEX IF NOT EXISTS shipsite_events_occurred_idx ON shipsite_events (occurred_at);
INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid)
  SELECT 'evt_' || lower(hex(randomblob(8))), name, path, props, at, sid
  FROM site_events;
DROP TABLE site_events;
