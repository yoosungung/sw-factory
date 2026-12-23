#!/usr/bin/env node
import path from "node:path";
import { loadAgentsConfig, parseClientNamesEnv } from "../../shared/load-config";
import { formatTickError } from "./errors";
import { hitlMailFromEnv } from "./hitl-mail";
import type { GatewayConfig } from "./types";
import { runLoop } from "./run-loop";
import { createAuthRecovery } from "./session";

function usage(): never {
  const bin = path.basename(process.argv[1] ?? "sw-factory-gateway");
  console.error(
    `Usage: ${bin} [--config <agents.yaml>] [--data-dir /data/gateway]\n` +
      `  Prefer: FACTORY_BASE_URL + CLIENT_NAMES + GATEWAY_SESSION_COOKIE\n` +
      `  Legacy: --config / AGENTS_YAML`,
  );
  process.exit(1);
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const configPath = arg("--config") ?? process.env.AGENTS_YAML;
  const clientNames = parseClientNamesEnv(process.env.CLIENT_NAMES);
  if (!configPath && clientNames.length === 0) usage();

  const dataDir =
    arg("--data-dir") ??
    process.env.GATEWAY_DATA_DIR ??
    path.join(process.env.DATA_DIR ?? "/data", "gateway");

  const cookie =
    process.env.GATEWAY_SESSION_COOKIE ??
    process.env.FACTORY_SESSION_COOKIE;
  if (!cookie) {
    console.error("Set GATEWAY_SESSION_COOKIE (lt_session=…)");
    process.exit(1);
  }

  const file = await loadAgentsConfig({
    configPath,
    clientNames,
    sessionCookie: cookie,
    factoryBaseUrl: process.env.FACTORY_BASE_URL,
  });

  const listen = file.settings.cursor_listen ?? "127.0.0.1:8080";
  const cursorBaseUrl = process.env.CURSOR_BASE_URL ?? `http://${listen}`;

  const config: GatewayConfig = {
    factoryBaseUrl: process.env.FACTORY_BASE_URL ?? file.factory_base_url,
    cursorBaseUrl,
    dataDir,
    sessionCookie: cookie.startsWith("lt_session=") ? cookie : `lt_session=${cookie}`,
    agents: file.agents.map((a) => ({
      name: a.name,
      user_id: a.user_id,
      email: a.email,
      persona: a.persona,
      type: a.type,
    })),
    prompts: file.prompts,
    debounceMs: file.settings.debounce_ms ?? 2000,
    pollLimit: 100,
    retryMaxAttempts: 5,
    schedules: file.settings.schedules ?? [],
    successChecks: file.settings.success_checks ?? [],
    clientIds: file.settings.client_ids,
    hitlMail: hitlMailFromEnv(),
  };

  const loginEmail = process.env.FACTORY_LOGIN_EMAIL?.trim();
  const loginPassword = process.env.FACTORY_LOGIN_PASSWORD;
  const recoverAuth =
    loginEmail && loginPassword
      ? createAuthRecovery({ config, email: loginEmail, password: loginPassword })
      : null;

  const intervalMs = file.settings.poll_interval_ms ?? 3000;
  const ac = new AbortController();
  process.on("SIGINT", () => ac.abort());
  process.on("SIGTERM", () => ac.abort());

  console.log(
    JSON.stringify({
      msg: "gateway_start",
      factory: config.factoryBaseUrl,
      cursor: config.cursorBaseUrl,
      dataDir,
      intervalMs,
      clientIds: config.clientIds ?? null,
    }),
  );

  await runLoop({
    config,
    intervalMs,
    signal: ac.signal,
    onTick: (r) => {
      if (r.processed > 0 || r.dispatched.length > 0) {
        console.log(JSON.stringify({ msg: "tick", ...r }));
      }
    },
    onError: (err) => {
      console.error(JSON.stringify({ msg: "tick_error", error: formatTickError(err) }));
      recoverAuth?.(err).then(
        (ok) => {
          if (ok) console.log(JSON.stringify({ msg: "session_relogin_ok" }));
        },
        (e) => {
          console.error(
            JSON.stringify({ msg: "session_relogin_error", error: formatTickError(e) }),
          );
        },
      );
    },
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
