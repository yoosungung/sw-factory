#!/usr/bin/env npx tsx
/**
 * One-shot: pull GET /api/agent/runtime-config and write deploy/agents.yaml
 * (cache/legacy tooling only — SSOT is Space/Project People + settings).
 *
 *   FACTORY_BASE_URL=… CLIENT_NAMES=Acme GATEWAY_SESSION_COOKIE=… \
 *     npx tsx scripts/import-runtime-config.ts [--out deploy/agents.yaml]
 */
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { loadAgentsFromRuntimeConfig, parseClientNamesEnv } from "../agent/shared/load-config";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const base = process.env.FACTORY_BASE_URL?.replace(/\/$/, "");
  const names = parseClientNamesEnv(process.env.CLIENT_NAMES);
  const cookie =
    process.env.GATEWAY_SESSION_COOKIE ?? process.env.FACTORY_SESSION_COOKIE;
  if (!base || names.length === 0 || !cookie) {
    console.error(
      "Need FACTORY_BASE_URL, CLIENT_NAMES, GATEWAY_SESSION_COOKIE",
    );
    process.exit(1);
  }
  const out =
    arg("--out") ??
    path.join(process.cwd(), "deploy", "agents.yaml");
  const doc = await loadAgentsFromRuntimeConfig({
    factoryBaseUrl: base,
    clientNames: names,
    sessionCookie: cookie,
  });
  await writeFile(out, stringifyYaml(doc), "utf8");
  console.log(
    JSON.stringify({
      msg: "imported_runtime_config",
      out,
      client_ids: doc.settings.client_ids ?? [],
      agents: doc.agents.length,
      repos: doc.repos?.length ?? 0,
    }),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
