-- Soft-delete account leave + rejoin (same users.id)
ALTER TABLE users ADD COLUMN deleted_at TEXT;
