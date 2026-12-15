/**
 * Idempotent sessions workspace reconcile from AgentsFile (runtime-config or yaml).
 * Used by macOS daily-restart and ops CLI — Docker entrypoint materialize+seed is sibling.
 */
import path from "node:path";
import type { AgentsFile } from "../../shared/load-config";
import { personaPassword, seedPersonaWorkspace } from "../mcp/seed";
import { resolveGhToken } from "./ensure-repos";

export type ReconcilePersonaResult = {
  persona: string;
  name: string;
  ok: boolean;
  error?: string;
  cwd?: string;
  repos?: Array<{ id: string; action: string }>;
};

export type ReconcileSessionWorkspacesOpts = {
  dataDir: string;
  factoryBaseUrl: string;
  file: AgentsFile;
  personasRoot?: string;
  seedRoot?: string;
  /** Default true: one login failure must not abort the rest (A19 dawn reconcile). */
  continueOnLoginError?: boolean;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  ghToken?: string;
};

export async function reconcileSessionWorkspaces(
  opts: ReconcileSessionWorkspacesOpts,
): Promise<{ results: ReconcilePersonaResult[] }> {
  const continueOnLoginError = opts.continueOnLoginError !== false;
  const env = opts.env ?? process.env;
  const personasRoot =
    opts.personasRoot ?? path.resolve(process.cwd(), "deploy/personas");
  const ghToken = opts.ghToken ?? resolveGhToken();
  const sessions = opts.file.agents.filter((a) => a.type === "sessions");
  const results: ReconcilePersonaResult[] = [];

  for (const a of sessions) {
    const password = personaPassword(a.name, env);
    if (!password) {
      const msg = `Set PERSONA_PASSWORD or PERSONA_PASSWORD_${a.name.toUpperCase()} for ${a.name}`;
      if (!continueOnLoginError) throw new Error(msg);
      results.push({ persona: a.persona, name: a.name, ok: false, error: msg });
      continue;
    }
    try {
      const { cwd, reposEnsured } = await seedPersonaWorkspace({
        dataDir: opts.dataDir,
        factoryBaseUrl: opts.factoryBaseUrl,
        personasRoot: opts.seedRoot ? undefined : personasRoot,
        seedRoot: opts.seedRoot,
        fetchImpl: opts.fetchImpl,
        persona: {
          name: a.name,
          email: a.email,
          password,
          persona: a.persona,
        },
        agent: a,
        repos: opts.file.repos ?? [],
        ghToken,
      });
      results.push({
        persona: a.persona,
        name: a.name,
        ok: true,
        cwd,
        repos: reposEnsured.map((r) => ({ id: r.repoId, action: r.action })),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!continueOnLoginError) throw err;
      results.push({ persona: a.persona, name: a.name, ok: false, error: msg });
    }
  }

  return { results };
}
