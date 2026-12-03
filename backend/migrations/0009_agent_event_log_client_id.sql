-- Space-sharded gateway (A14): denormalize client_id on outbox rows.
ALTER TABLE agent_event_log ADD COLUMN client_id TEXT;

UPDATE agent_event_log
SET client_id = (
  SELECT p.client_id FROM projects p WHERE p.id = agent_event_log.project_id
)
WHERE client_id IS NULL AND project_id IS NOT NULL;

CREATE INDEX idx_agent_event_log_client_at_id ON agent_event_log(client_id, at, id);
