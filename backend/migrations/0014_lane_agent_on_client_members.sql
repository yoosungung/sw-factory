-- A16: lane + agent_type live on Space (client_members); drop from project_members.

ALTER TABLE client_members ADD COLUMN lane TEXT
  CHECK (lane IS NULL OR lane IN ('pm', 'ta', 'qa', 'aa', 'km', 'developer', 'mm'));

ALTER TABLE client_members ADD COLUMN agent_type TEXT NOT NULL DEFAULT 'human'
  CHECK (agent_type IN ('human', 'sessions'));

-- Prefer any non-null lane from a project in this Space; prefer sessions if any project said so.
UPDATE client_members
SET lane = (
  SELECT pm.lane
  FROM project_members pm
  JOIN projects p ON p.id = pm.project_id
  WHERE p.client_id = client_members.client_id
    AND pm.user_id = client_members.user_id
    AND pm.lane IS NOT NULL
  LIMIT 1
)
WHERE lane IS NULL;

UPDATE client_members
SET agent_type = 'sessions'
WHERE EXISTS (
  SELECT 1
  FROM project_members pm
  JOIN projects p ON p.id = pm.project_id
  WHERE p.client_id = client_members.client_id
    AND pm.user_id = client_members.user_id
    AND pm.agent_type = 'sessions'
);

ALTER TABLE project_members DROP COLUMN agent_type;
ALTER TABLE project_members DROP COLUMN lane;
