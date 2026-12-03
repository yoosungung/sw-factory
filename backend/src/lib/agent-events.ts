import { newId, nowIso } from "./crypto";

export type AgentEventType =
  | "ticket_created"
  | "ticket_updated"
  | "ticket_deleted"
  | "comment_added"
  | "manual_prompt";

export type AppendAgentEventInput = {
  event_type: AgentEventType;
  ticket_id: string | null;
  project_id: string | null;
  /** Space snapshot; if omitted, resolved from project_id → projects.client_id. */
  client_id?: string | null;
  actor_user_id: string;
  assignee_user_id?: string | null;
  payload?: Record<string, unknown>;
  at?: string;
};

async function resolveClientId(
  db: D1Database,
  projectId: string | null,
  explicit: string | null | undefined,
): Promise<string | null> {
  if (explicit) return explicit;
  if (!projectId) return null;
  const row = await db
    .prepare(`SELECT client_id FROM projects WHERE id = ?`)
    .bind(projectId)
    .first<{ client_id: string }>();
  return row?.client_id ?? null;
}

export async function appendAgentEvent(
  db: D1Database,
  input: AppendAgentEventInput,
): Promise<string> {
  const id = newId();
  const at = input.at ?? nowIso();
  const clientId = await resolveClientId(db, input.project_id, input.client_id);
  await db
    .prepare(
      `INSERT INTO agent_event_log (
        id, at, event_type, ticket_id, project_id, client_id,
        actor_user_id, assignee_user_id, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      at,
      input.event_type,
      input.ticket_id,
      input.project_id,
      clientId,
      input.actor_user_id,
      input.assignee_user_id ?? null,
      JSON.stringify(input.payload ?? {}),
    )
    .run();
  return id;
}
