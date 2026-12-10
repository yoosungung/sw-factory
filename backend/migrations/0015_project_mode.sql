-- A17: project mode (development | operations | unset) for pm.roadmaps compose
ALTER TABLE projects ADD COLUMN mode TEXT
  CHECK (mode IS NULL OR mode IN ('development', 'operations'));
