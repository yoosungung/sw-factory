import type { Env } from "../env";
import { nowIso } from "./crypto";

export const AGENT_BOT_PASSWORD_KEY = "agent_bot_password";

/** D1 override first, else Worker `PERSONA_PASSWORD` (same value as gateway Secret). */
export async function resolveAgentBotPassword(
  db: D1Database,
  env: Pick<Env, "PERSONA_PASSWORD">,
): Promise<string | null> {
  const row = await db
    .prepare(`SELECT value FROM platform_settings WHERE key = ?`)
    .bind(AGENT_BOT_PASSWORD_KEY)
    .first<{ value: string }>();
  const fromDb = row?.value?.trim();
  if (fromDb && fromDb.length >= 8) return fromDb;
  const fromEnv = env.PERSONA_PASSWORD?.trim();
  if (fromEnv && fromEnv.length >= 8) return fromEnv;
  return null;
}

export async function setAgentBotPassword(
  db: D1Database,
  password: string,
): Promise<void> {
  const at = nowIso();
  await db
    .prepare(
      `INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(AGENT_BOT_PASSWORD_KEY, password, at)
    .run();
}
