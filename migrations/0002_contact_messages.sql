-- Rebuild shipsite_contact_messages to the Studio inbox contract (owner-accounts.md):
-- id "msg_" + 16 lowercase hex, path (the page the message was sent from),
-- payload (JSON with name, email, message), created_at an ISO time.
-- Rows saved under the earlier table shape are migrated; their payload keeps the
-- fields the old table held and their epoch-ms timestamp becomes an ISO time.
CREATE TABLE shipsite_contact_messages_new (
  id TEXT PRIMARY KEY,
  path TEXT,
  payload TEXT,
  created_at TEXT
);
INSERT INTO shipsite_contact_messages_new (id, path, payload, created_at)
SELECT
  'msg_' || lower(hex(randomblob(8))),
  '/contact/',
  json_object('email', COALESCE(email, ''), 'message', message),
  strftime('%Y-%m-%dT%H:%M:%SZ', created_at / 1000, 'unixepoch')
FROM shipsite_contact_messages;
DROP TABLE shipsite_contact_messages;
ALTER TABLE shipsite_contact_messages_new RENAME TO shipsite_contact_messages;
