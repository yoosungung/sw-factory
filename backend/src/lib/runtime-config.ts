import { publicAppUrl } from "./mail";
import type { Env } from "../env";

export type ComposedAgentsFile = {
  factory_base_url: string;
  settings: {
    model?: string;
    debounce_ms?: number;
    pool_size?: number;
    max_active_per_persona?: number;
    max_queue_per_persona?: number;
    cursor_listen?: string;
    poll_interval_ms?: number;
    success_checks?: string[];
    schedules?: Array<{
      id: string;
      cron: string;
      prompt: string;
      agents?: string[];
      gates?: string[];
      success_checks?: string[];
    }>;
    client_ids?: string[];
  };
  prompts: {
    ticket_created: string;
    ticket_updated: string;
    comment_added: string;
    assignee_changed: string;
    mention: string;
    handoff: string;
    catch_up: string;
  };
  repos: Array<{
    id: string;
    git_repo_url: string;
    client_id?: string;
    project_id?: string;
  }>;
  agents: Array<{
    name: string;
    user_id: string;
    email: string;
    persona: string;
    type: "human" | "sessions";
    workspace?: string;
    primary_repo?: string;
    repo_ids?: string[];
  }>;
};

const DEFAULT_PROMPTS: ComposedAgentsFile["prompts"] = {
  ticket_created:
    "Ticket {ticket_id} created. Read via MCP then act. Active ticket_id={ticket_id}",
  ticket_updated:
    "Ticket {ticket_id} updated. Active ticket_id={ticket_id}",
  comment_added:
    "New comment on ticket {ticket_id}. Active ticket_id={ticket_id}",
  assignee_changed:
    "You are assignee of ticket {ticket_id}. Active ticket_id={ticket_id}",
  mention: "You were mentioned on ticket {ticket_id}. Active ticket_id={ticket_id}",
  handoff: "Handoff on ticket {ticket_id}. Active ticket_id={ticket_id}",
  catch_up:
    "Catch-up since {lookback_since}. Pick at most one actionable item; if none, exit without writes.",
};

function slugRepoId(name: string): string {
  const s = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return s || "repo";
}

function parseClientNames(rawValues: string[]): string[] {
  return [
    ...new Set(
      rawValues.flatMap((v) =>
        v
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ),
  ];
}

export function clientNamesFromRequest(c: {
  req: {
    queries: (key: string) => string[];
    query: (key: string) => string | undefined;
  };
}): string[] {
  const repeated = c.req.queries("client_names") ?? [];
  const single = c.req.query("client_names");
  const raw =
    repeated.length > 0 ? repeated : single !== undefined ? [single] : [];
  return parseClientNames(raw);
}

type RuntimeBlob = Record<string, unknown>;

export async function composeRuntimeConfig(
  db: D1Database,
  env: Pick<Env, "PUBLIC_APP_URL">,
  opts: { userId: string; clientNames: string[] },
): Promise<
  | { ok: true; config: ComposedAgentsFile }
  | { ok: false; error: string; status: 400 | 403 | 404 }
> {
  if (opts.clientNames.length === 0) {
    return { ok: false, error: "invalid_client_names", status: 400 };
  }

  const clientIds: string[] = [];
  const schedules: ComposedAgentsFile["settings"]["schedules"] = [];
  let runtime: RuntimeBlob = {};

  for (const name of opts.clientNames) {
    const client = await db
      .prepare(
        `SELECT c.id, c.name FROM clients c
         JOIN client_members cm ON cm.client_id = c.id
         WHERE LOWER(c.name) = LOWER(?) AND cm.user_id = ?
         LIMIT 1`,
      )
      .bind(name, opts.userId)
      .first<{ id: string; name: string }>();
    if (!client) {
      const exists = await db
        .prepare(`SELECT id FROM clients WHERE LOWER(name) = LOWER(?) LIMIT 1`)
        .bind(name)
        .first<{ id: string }>();
      if (!exists) return { ok: false, error: "not_found", status: 404 };
      return { ok: false, error: "forbidden", status: 403 };
    }
    clientIds.push(client.id);

    const settings = await db
      .prepare(
        `SELECT runtime_json, schedules_json FROM client_agent_settings WHERE client_id = ?`,
      )
      .bind(client.id)
      .first<{ runtime_json: string; schedules_json: string }>();
    if (settings) {
      try {
        const r = JSON.parse(settings.runtime_json || "{}") as RuntimeBlob;
        runtime = { ...runtime, ...r };
      } catch {
        /* ignore */
      }
      try {
        const s = JSON.parse(settings.schedules_json || "[]") as NonNullable<
          ComposedAgentsFile["settings"]["schedules"]
        >;
        if (Array.isArray(s)) schedules.push(...s);
      } catch {
        /* ignore */
      }
    }
  }

  const placeholders = clientIds.map(() => "?").join(", ");
  const { results: projects } = await db
    .prepare(
      `SELECT id, client_id, name, git_repo_url, repo_id
       FROM projects WHERE client_id IN (${placeholders})`,
    )
    .bind(...clientIds)
    .all<{
      id: string;
      client_id: string;
      name: string;
      git_repo_url: string | null;
      repo_id: string | null;
    }>();

  const repos: ComposedAgentsFile["repos"] = [];
  const repoIdsByProject = new Map<string, string>();
  for (const p of projects ?? []) {
    const url = p.git_repo_url?.trim();
    if (!url) continue;
    const id = (p.repo_id?.trim() || slugRepoId(p.name)).slice(0, 64);
    if (repos.some((r) => r.id === id)) continue;
    repos.push({
      id,
      git_repo_url: url,
      client_id: p.client_id,
      project_id: p.id,
    });
    repoIdsByProject.set(p.id, id);
  }

  const { results: members } = await db
    .prepare(
      `SELECT pm.user_id, pm.lane, pm.agent_type, pm.project_id, u.email, u.name
       FROM project_members pm
       JOIN projects p ON p.id = pm.project_id
       JOIN users u ON u.id = pm.user_id
       WHERE p.client_id IN (${placeholders})
       ORDER BY u.name ASC`,
    )
    .bind(...clientIds)
    .all<{
      user_id: string;
      lane: string | null;
      agent_type: string;
      project_id: string;
      email: string;
      name: string;
    }>();

  type Agg = {
    name: string;
    user_id: string;
    email: string;
    persona: string;
    type: "human" | "sessions";
    repo_ids: Set<string>;
  };
  const byUser = new Map<string, Agg>();
  for (const m of members ?? []) {
    const type = m.agent_type === "sessions" ? "sessions" : "human";
    const persona = m.lane?.trim() || m.name;
    let agg = byUser.get(m.user_id);
    if (!agg) {
      agg = {
        name: m.name,
        user_id: m.user_id,
        email: m.email,
        persona,
        type,
        repo_ids: new Set(),
      };
      byUser.set(m.user_id, agg);
    } else {
      if (type === "sessions") agg.type = "sessions";
      if (m.lane?.trim()) agg.persona = m.lane.trim();
    }
    const repoId = repoIdsByProject.get(m.project_id);
    if (repoId && type === "sessions") agg.repo_ids.add(repoId);
  }

  const agents: ComposedAgentsFile["agents"] = [...byUser.values()].map((a) => {
    const repo_ids = [...a.repo_ids];
    return {
      name: a.name,
      user_id: a.user_id,
      email: a.email,
      persona: a.persona,
      type: a.type,
      workspace:
        a.type === "sessions" ? `/data/workspaces/${a.persona}` : undefined,
      primary_repo: repo_ids[0],
      repo_ids: repo_ids.length ? repo_ids : undefined,
    };
  });

  const prompts =
    runtime.prompts && typeof runtime.prompts === "object"
      ? { ...DEFAULT_PROMPTS, ...(runtime.prompts as ComposedAgentsFile["prompts"]) }
      : DEFAULT_PROMPTS;

  const settings: ComposedAgentsFile["settings"] = {
    client_ids: clientIds,
    schedules,
  };
  for (const key of [
    "model",
    "debounce_ms",
    "pool_size",
    "max_active_per_persona",
    "max_queue_per_persona",
    "cursor_listen",
    "poll_interval_ms",
  ] as const) {
    if (runtime[key] !== undefined) {
      (settings as Record<string, unknown>)[key] = runtime[key];
    }
  }
  if (Array.isArray(runtime.success_checks)) {
    settings.success_checks = runtime.success_checks as string[];
  }

  return {
    ok: true,
    config: {
      factory_base_url: publicAppUrl(env),
      settings,
      prompts,
      repos,
      agents,
    },
  };
}
