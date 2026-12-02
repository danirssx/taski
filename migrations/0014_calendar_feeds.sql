-- Calendar subscription links (ICS/JSON). The token is shown once; only its SHA-256 is stored.
-- code_fingerprint ties a link to the team access code in force when it was created: rotating the code revokes them all.
CREATE TABLE calendar_feeds (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  code_fingerprint TEXT NOT NULL,
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX calendar_feeds_member ON calendar_feeds(member_id, created_at) WHERE revoked_at IS NULL;
