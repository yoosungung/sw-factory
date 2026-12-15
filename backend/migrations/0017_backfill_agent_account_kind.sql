-- Existing bots were created via register scripts before account_kind existed.
-- Anyone already configured as Space sessions agent is an agent account.
UPDATE users
SET account_kind = 'agent'
WHERE deleted_at IS NULL
  AND account_kind = 'human'
  AND id IN (
    SELECT DISTINCT user_id
    FROM client_members
    WHERE agent_type = 'sessions'
  );
