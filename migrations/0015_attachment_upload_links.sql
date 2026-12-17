-- One-time upload links minted by the MCP tool create_image_upload. An agent receives the link over MCP and sends
-- the bytes with a plain PUT, without the team code. Only the SHA-256 of the token is stored. The link is tied to one
-- ticket, one attachment id, one file name and type, the actor that asked for it and the team code in force.
CREATE TABLE attachment_upload_links (
  token_hash TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL,
  ticket_key TEXT NOT NULL,
  attachment_id TEXT NOT NULL,
  name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  actor TEXT NOT NULL,
  code_fingerprint TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX attachment_upload_links_expiry ON attachment_upload_links(expires_at);
