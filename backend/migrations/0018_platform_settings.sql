-- A20: shared agent bot password (SSOT for create; rotate updates hashes + this row)
CREATE TABLE platform_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
