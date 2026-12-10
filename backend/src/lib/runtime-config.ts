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
    roadmaps?: Array<{ repo_id: string }>;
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

function orgWikiFromRuntime(runtime: RuntimeBlob): {
  id: string;
  git_repo_url: string;
} | null {
  const raw = runtime.org_wiki;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const blob = raw as Record<string, unknown>;
  const url =
    typeof blob.git_repo_url === "string" ? blob.git_repo_url.trim() : "";
  if (!url) return null;
  const idRaw =
    typeof blob.repo_id === "string" && blob.repo_id.trim()
      ? blob.repo_id.trim()
      : "org-wiki";
  return { id: idRaw.slice(0, 64), git_repo_url: url };
}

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
      `SELECT id, client_id, name, git_repo_url, repo_id, mode
       FROM projects WHERE client_id IN (${placeholders})`,
    )
    .bind(...clientIds)
    .all<{
      id: string;
      client_id: string;
      name: string;
      git_repo_url: string | null;
      repo_id: string | null;
      mode: string | null;
    }>();

  const repos: ComposedAgentsFile["repos"] = [];
  const pmRoadmaps: Array<{ repo_id: string }> = [];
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
    if (p.mode === "development") {
      pmRoadmaps.push({ repo_id: id });
    }
  }

  const orgWiki = orgWikiFromRuntime(runtime);
  const wikiRepoId = orgWiki?.id ?? "org-wiki";
  if (orgWiki) {
    const idx = repos.findIndex((r) => r.id === orgWiki.id);
    const entry: ComposedAgentsFile["repos"][number] = {
      id: orgWiki.id,
      git_repo_url: orgWiki.git_repo_url,
      client_id: clientIds[0],
    };
    if (idx >= 0) repos[idx] = entry;
    else repos.push(entry);
  }

  const { results: members } = await db
    .prepare(
      `SELECT cm.user_id, cm.lane, cm.agent_type, u.email, u.name
       FROM client_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.client_id IN (${placeholders})
       ORDER BY u.name ASC`,
    )
    .bind(...clientIds)
    .all<{
      user_id: string;
      lane: string | null;
      agent_type: string;
      email: string;
      name: string;
    }>();

  // sessions: own project repo only (repo_id matches agent name or persona).
  // km: Space runtime.org_wiki repo id only.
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
    const matched = new Set<string>();
    if (type === "sessions") {
      const isKm = persona === "km" || m.name === "km";
      for (const r of repos) {
        if (isKm) {
          if (r.id === wikiRepoId) matched.add(r.id);
        } else if (r.id === m.name || r.id === persona) {
          matched.add(r.id);
        }
      }
    }
    byUser.set(m.user_id, {
      name: m.name,
      user_id: m.user_id,
      email: m.email,
      persona,
      type,
      repo_ids: matched,
    });
  }

  const agents: ComposedAgentsFile["agents"] = [...byUser.values()].map((a) => {
    const repo_ids = [...a.repo_ids];
    const isPm = a.type === "sessions" && (a.persona === "pm" || a.name === "pm");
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
      roadmaps: isPm && pmRoadmaps.length ? pmRoadmaps : undefined,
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
