#!/usr/bin/env node
/**
 * Reconcile sessions workspaces from runtime-config (CLIENT_NAMES) or agents.yaml.
 * Dawn hygiene / ops: bundle + cookie + repos; login failures soft-continue by default.
 *
 *   FACTORY_BASE_URL=… CLIENT_NAMES=Acme GATEWAY_SESSION_COOKIE=… PERSONA_PASSWORD=… \
 *     npx tsx agent/cursor/src/reconcile-workspaces-cli.ts --data-dir /data
 *
 *   npx tsx agent/cursor/src/reconcile-workspaces-cli.ts \
 *     --config deploy/agents.yaml --data-dir deploy/local/.local-data
 */
import path from "node:path";
import { loadAgentsConfig, parseClientNamesEnv } from "../../shared/load-config";
import { reconcileSessionWorkspaces } from "./reconcile-workspaces";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function usage(): never {
  console.error(
    "Usage: tsx agent/cursor/src/reconcile-workspaces-cli.ts --data-dir <dir> [--config agents.yaml]\n" +
      "  Prefer: FACTORY_BASE_URL + CLIENT_NAMES + GATEWAY_SESSION_COOKIE + PERSONA_PASSWORD",
  );
  process.exit(1);
}

async function main() {
  const dataDir = arg("--data-dir") ?? process.env.DATA_DIR;
  if (!dataDir) usage();

  const configPath = arg("--config") ?? process.env.AGENTS_YAML;
  const clientNames = parseClientNamesEnv(process.env.CLIENT_NAMES);
  if (!configPath && clientNames.length === 0) usage();

  const cookie =
    process.env.GATEWAY_SESSION_COOKIE ?? process.env.FACTORY_SESSION_COOKIE;
  const file = await loadAgentsConfig({
    configPath,
    clientNames,
    sessionCookie: cookie,
    factoryBaseUrl: process.env.FACTORY_BASE_URL,
  });

  const factoryBaseUrl =
    arg("--factory-url") ??
    process.env.FACTORY_BASE_URL ??
    file.factory_base_url;
  const personasRoot =
    arg("--personas-root") ??
    process.env.PERSONAS_ROOT ??
    path.resolve(process.cwd(), "deploy/personas");
  const seedRoot = arg("--seed-dir") ?? process.env.PERSONA_SEED_DIR;
  const strict = process.argv.includes("--strict");

  const { results } = await reconcileSessionWorkspaces({
    dataDir,
    factoryBaseUrl,
    file,
    personasRoot: seedRoot ? undefined : personasRoot,
    seedRoot,
    continueOnLoginError: !strict,
  });

  const ok = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok);
  console.log(
    JSON.stringify({
      msg: "reconcile_workspaces",
      total: results.length,
      ok,
      failed: failed.length,
      results,
    }),
  );

  if (strict && failed.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
