-- A15: Space name UNIQUE for CLIENT_NAMES; People agent_type; project git; Space agent settings.

CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_name_nocase ON clients (name COLLATE NOCASE);

ALTER TABLE project_members ADD COLUMN agent_type TEXT NOT NULL DEFAULT 'human'
  CHECK (agent_type IN ('human', 'sessions'));

ALTER TABLE projects ADD COLUMN git_repo_url TEXT;
ALTER TABLE projects ADD COLUMN repo_id TEXT;

CREATE TABLE client_agent_settings (
  client_id TEXT PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
  runtime_json TEXT NOT NULL DEFAULT '{}',
  schedules_json TEXT NOT NULL DEFAULT '[]'
);
