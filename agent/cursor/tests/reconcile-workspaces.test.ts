import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AgentsFile } from "../../shared/load-config";
import { reconcileSessionWorkspaces } from "../src/reconcile-workspaces";
import {
  applyPreparedPersonaSeed,
  preparePersonaSeeds,
} from "../src/persona-bundle";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const personasRoot = path.join(repoRoot, "deploy/personas");

function sampleFile(agents: AgentsFile["agents"]): AgentsFile {
  return {
    factory_base_url: "https://factory.example.com",
    settings: {},
    prompts: {
      ticket_created: "c",
      ticket_updated: "u",
      comment_added: "a",
      assignee_changed: "s",
      mention: "m",
      handoff: "h",
      catch_up: "k",
    },
    repos: [],
    agents,
  };
}

describe("reconcileSessionWorkspaces", () => {
  it("seeds unknown IC from _default and soft-continues login failure", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "swf-reconcile-"));
    const file = sampleFile([
      {
        name: "new-ic",
        user_id: "11111111-1111-1111-1111-111111111111",
        email: "new-ic@example.com",
        persona: "new-ic",
        type: "sessions",
      },
      {
        name: "bad-bot",
        user_id: "22222222-2222-2222-2222-222222222222",
        email: "bad@example.com",
        persona: "bad-bot",
        type: "sessions",
      },
    ]);

    let logins = 0;
    const fetchImpl: typeof fetch = async (_url, init) => {
      logins += 1;
      const body = JSON.parse(String(init?.body ?? "{}")) as { email?: string };
      if (body.email === "bad@example.com") {
        return new Response(JSON.stringify({ error: "invalid_credentials" }), {
          status: 401,
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          "set-cookie": "lt_session=new-ic-cookie; Path=/; HttpOnly",
        },
      });
    };

    const { results } = await reconcileSessionWorkspaces({
      dataDir,
      factoryBaseUrl: "https://factory.example.com",
      file,
      personasRoot,
      continueOnLoginError: true,
      env: { PERSONA_PASSWORD: "password123" },
      fetchImpl,
      ghToken: "",
    });

    expect(logins).toBe(2);
    expect(results).toHaveLength(2);
    const ok = results.find((r) => r.persona === "new-ic");
    const bad = results.find((r) => r.persona === "bad-bot");
    expect(ok?.ok).toBe(true);
    expect(bad?.ok).toBe(false);
    expect(bad?.error).toMatch(/login 401/);

    const memory = await readFile(
      path.join(dataDir, "workspaces", "new-ic", "MEMORY.md"),
      "utf8",
    );
    expect(memory.length).toBeGreaterThan(0);
    await access(
      path.join(dataDir, "workspaces", "new-ic", "secrets", "session.cookie"),
    );
  });
});

describe("prepared seed _default fallback", () => {
  it("applyPreparedPersonaSeed uses _default when persona overlay missing", async () => {
    const seedOut = await mkdtemp(path.join(os.tmpdir(), "swf-seed-"));
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "swf-data-"));
    await preparePersonaSeeds({
      personasRoot,
      outDir: seedOut,
      personas: ["pm"],
    });
    await access(path.join(seedOut, "_default", "MEMORY.md"));

    const r = await applyPreparedPersonaSeed({
      dataDir,
      persona: "brand-new-ic",
      seedRoot: seedOut,
    });
    expect(r.filesWritten).toBeGreaterThan(0);
    const memory = await readFile(
      path.join(dataDir, "workspaces", "brand-new-ic", "MEMORY.md"),
      "utf8",
    );
    expect(memory.length).toBeGreaterThan(0);
  });
});
