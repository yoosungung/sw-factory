-- Platform admin provisions agent accounts (no email verify). kind gates edit/delete.
ALTER TABLE users ADD COLUMN account_kind TEXT NOT NULL DEFAULT 'human'
  CHECK (account_kind IN ('human', 'agent'));
