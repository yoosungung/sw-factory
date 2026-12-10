import { readFile } from "node:fs/promises";
import { parse as parseYaml } from "yaml";

export type LoadedRepo = {
  id: string;
  git_repo_url: string;
  client_id?: string;
  project_id?: string;
};

export type LoadedRoadmapRef = {
  repo_id: string;
  path?: string;
};

export type LoadedTenantCdRef = {
  repo_id: string;
};

export type LoadedPersona = {
  name: string;
  user_id: string;
  email: string;
  persona: string;
  type: "sessions" | "human";
  workspace?: string;
  primary_repo?: string;
  repo_ids?: string[];
  roadmaps?: LoadedRoadmapRef[];
  tenant_cd?: LoadedTenantCdRef[];
};

export type LoadedPrompts = {
  ticket_created: string;
  ticket_updated: string;
  comment_added: string;
  assignee_changed: string;
  mention: string;
  handoff: string;
  catch_up: string;
};

export type LoadedSchedule = {
  id: string;
  cron: string;
  prompt: string;
  agents?: string[];
  gates?: string[];
  success_checks?: string[];
};

const CLIENT_ID_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AgentsFile = {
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
    schedules?: LoadedSchedule[];
    /** Space partition (A14). Omit/[] = all spaces (legacy single-GW). */
    client_ids?: string[];
  };
  prompts: LoadedPrompts;
  repos?: LoadedRepo[];
  agents: LoadedPersona[];
};

/** unique([primary_repo, ...repo_ids]) — empty means no ensure. */
export function resolveAgentRepoIds(agent: LoadedPersona): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const id of [agent.primary_repo, ...(agent.repo_ids ?? [])]) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

export function repoCatalogById(
  repos: LoadedRepo[] | undefined,
): Map<string, LoadedRepo> {
  const map = new Map<string, LoadedRepo>();
  for (const r of repos ?? []) {
    if (!r?.id || !r.git_repo_url) {
      throw new Error("invalid agents.yaml repos[]: need id and git_repo_url");
    }
    if (map.has(r.id)) {
      throw new Error(`duplicate repos[].id: ${r.id}`);
    }
    map.set(r.id, r);
  }
  return map;
}

function validateAgentRepoRefs(doc: AgentsFile): void {
  const catalog = repoCatalogById(doc.repos);
  for (const agent of doc.agents) {
    for (const id of resolveAgentRepoIds(agent)) {
      if (!catalog.has(id)) {
        throw new Error(
          `agents.yaml: agent ${agent.name} references unknown repo id "${id}"`,
        );
      }
    }
    for (const row of agent.roadmaps ?? []) {
      if (!row?.repo_id || !catalog.has(row.repo_id)) {
        throw new Error(
          `agents.yaml: agent ${agent.name} references unknown repo id "${row?.repo_id ?? ""}"`,
        );
      }
    }
    for (const row of agent.tenant_cd ?? []) {
      if (!row?.repo_id || !catalog.has(row.repo_id)) {
        throw new Error(
          `agents.yaml: agent ${agent.name} references unknown repo id "${row?.repo_id ?? ""}"`,
        );
      }
    }
  }
}

function validateSchedules(doc: AgentsFile): void {
  const schedules = doc.settings.schedules ?? [];
  doc.settings.schedules = schedules;
  const seen = new Set<string>();
  for (const s of schedules) {
    if (!s?.id || !s.cron || !s.prompt) {
      throw new Error(
        "invalid agents.yaml schedules[]: need id, cron, prompt",
      );
    }
    const parts = s.cron.trim().split(/\s+/);
    if (parts.length !== 5) {
      throw new Error(
        `invalid agents.yaml schedule ${s.id}: cron must have 5 UTC fields`,
      );
    }
    if (seen.has(s.id)) {
      throw new Error(`duplicate schedules[].id: ${s.id}`);
    }
    seen.add(s.id);
  }
}

/** Normalize settings.client_ids: omit/[] → undefined (legacy all). */
export function normalizeClientIds(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) {
    throw new Error("invalid agents.yaml settings.client_ids: need string[]");
  }
  if (raw.length === 0) return undefined;
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string" || !CLIENT_ID_UUID_RE.test(item.trim())) {
      throw new Error(
        "invalid agents.yaml settings.client_ids: each entry must be a UUID",
      );
    }
    const id = item.trim();
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids.length ? ids : undefined;
}

function validateClientIds(doc: AgentsFile): void {
  doc.settings.client_ids = normalizeClientIds(doc.settings.client_ids);
}

export function normalizeAgentsFile(doc: AgentsFile): AgentsFile {
  if (!doc?.factory_base_url || !Array.isArray(doc.agents) || !doc.prompts) {
    throw new Error("invalid agents config: need factory_base_url, prompts, agents");
  }
  doc.settings = doc.settings ?? {};
  doc.repos = doc.repos ?? [];
  validateAgentRepoRefs(doc);
  validateSchedules(doc);
  validateClientIds(doc);
  return doc;
}

export async function loadAgentsYaml(path: string): Promise<AgentsFile> {
  const raw = await readFile(path, "utf8");
  const doc = parseYaml(raw) as AgentsFile;
  return normalizeAgentsFile(doc);
}

/** Parse CLIENT_NAMES env (comma-separated). Empty → []. */
export function parseClientNamesEnv(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return [
    ...new Set(
      raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
}

export async function loadAgentsFromRuntimeConfig(opts: {
  factoryBaseUrl: string;
  clientNames: string[];
  sessionCookie: string;
  fetchImpl?: typeof fetch;
}): Promise<AgentsFile> {
  if (opts.clientNames.length === 0) {
    throw new Error("CLIENT_NAMES required for remote runtime-config");
  }
  const base = opts.factoryBaseUrl.replace(/\/$/, "");
  const q = opts.clientNames
    .map((n) => `client_names=${encodeURIComponent(n)}`)
    .join("&");
  const cookie = opts.sessionCookie.startsWith("lt_session=")
    ? opts.sessionCookie
    : `lt_session=${opts.sessionCookie}`;
  const fetchFn = opts.fetchImpl ?? fetch;
  const res = await fetchFn(`${base}/api/agent/runtime-config?${q}`, {
    headers: { Cookie: cookie, Accept: "application/json" },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `runtime-config HTTP ${res.status}: ${body.slice(0, 200)}`,
    );
  }
  const doc = (await res.json()) as AgentsFile;
  return normalizeAgentsFile(doc);
}

/**
 * Prefer remote compose when CLIENT_NAMES(+FACTORY_BASE_URL+cookie) set;
 * else legacy --config / AGENTS_YAML file.
 */
export async function loadAgentsConfig(opts: {
  configPath?: string;
  factoryBaseUrl?: string;
  clientNames?: string[];
  sessionCookie?: string;
  fetchImpl?: typeof fetch;
}): Promise<AgentsFile> {
  const names = opts.clientNames ?? parseClientNamesEnv(process.env.CLIENT_NAMES);
  const cookie =
    opts.sessionCookie ??
    process.env.GATEWAY_SESSION_COOKIE ??
    process.env.FACTORY_SESSION_COOKIE;
  const base =
    opts.factoryBaseUrl ??
    process.env.FACTORY_BASE_URL ??
    undefined;

  if (names.length > 0) {
    if (!base) {
      throw new Error("FACTORY_BASE_URL required with CLIENT_NAMES");
    }
    if (!cookie) {
      throw new Error("GATEWAY_SESSION_COOKIE required with CLIENT_NAMES");
    }
    return loadAgentsFromRuntimeConfig({
      factoryBaseUrl: base,
      clientNames: names,
      sessionCookie: cookie,
      fetchImpl: opts.fetchImpl,
    });
  }

  const path = opts.configPath ?? process.env.AGENTS_YAML;
  if (!path) {
    throw new Error(
      "Set CLIENT_NAMES(+FACTORY_BASE_URL+cookie) or --config / AGENTS_YAML",
    );
  }
  return loadAgentsYaml(path);
}

export function parseListenAddr(addr: string): { host: string; port: number } {
  const [host, portStr] = addr.split(":");
  const port = Number(portStr);
  if (!host || !Number.isFinite(port)) {
    throw new Error(`invalid cursor_listen: ${addr}`);
  }
  return { host, port };
}
