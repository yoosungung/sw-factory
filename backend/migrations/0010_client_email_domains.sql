-- Client email domains + signup email verification (M11)
ALTER TABLE users ADD COLUMN email_verified_at TEXT;

UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL;

CREATE TABLE email_verification_tokens (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_email_verification_tokens_user ON email_verification_tokens(user_id);

CREATE TABLE client_email_domains (
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  domain TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY (client_id, domain)
);

CREATE INDEX idx_client_email_domains_domain ON client_email_domains(domain);
