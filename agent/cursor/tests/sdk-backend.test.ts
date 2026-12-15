import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { factoryMcpEntryPath } from "../mcp/seed";
import { loadWorkspaceMcpServers, wrapSdkAgent } from "../src/sdk-backend";

describe("loadWorkspaceMcpServers", () => {
  it("returns mcpServers from persona .cursor/mcp.json", async () => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), "swf-mcp-"));
    await mkdir(path.join(cwd, ".cursor"), { recursive: true });
    const entry = factoryMcpEntryPath();
    await writeFile(
      path.join(cwd, ".cursor", "mcp.json"),
      JSON.stringify({
        mcpServers: {
          factory: {
            command: "npx",
            args: ["tsx", entry],
            env: {
              FACTORY_BASE_URL: "https://factory.example",
              FACTORY_SESSION_COOKIE_FILE: path.join(cwd, "secrets", "session.cookie"),
            },
          },
        },
      }),
      "utf8",
    );

    const servers = await loadWorkspaceMcpServers(cwd);
    expect(servers?.factory).toMatchObject({
      command: "npx",
      args: ["tsx", entry],
      env: { FACTORY_BASE_URL: "https://factory.example" },
    });
  });

  it("rewrites missing factory stdio path via AGENT_APP_ROOT", async () => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), "swf-mcp-missing-"));
    await mkdir(path.join(cwd, ".cursor"), { recursive: true });
    await writeFile(
      path.join(cwd, ".cursor", "mcp.json"),
      JSON.stringify({
        mcpServers: {
          factory: {
            command: "npx",
            args: ["tsx", "/app/agent/cursor/mcp/stdio.ts"],
            env: { FACTORY_BASE_URL: "https://factory.example" },
          },
        },
      }),
      "utf8",
    );

    const servers = await loadWorkspaceMcpServers(cwd);
    expect(servers?.factory).toMatchObject({
      args: ["tsx", factoryMcpEntryPath()],
    });
  });

  it("returns undefined when mcp.json is absent", async () => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), "swf-mcp-none-"));
    await expect(loadWorkspaceMcpServers(cwd)).resolves.toBeUndefined();
  });
});

describe("wrapSdkAgent", () => {
  it("calls send and dispose with agent as this", async () => {
    const agent = {
      agentId: "agent-test-1",
      marker: true,
      send(this: { marker?: boolean }, _text: string) {
        if (!this?.marker) throw new Error("lost this on send");
        return Promise.resolve({
          wait: async () => undefined,
          id: "run-1",
        });
      },
      async [Symbol.asyncDispose](this: {
        marker?: boolean;
        awaitPendingPrAttributions?: () => Promise<void>;
      }) {
        // Mirrors SDK: dispose body reads this.awaitPendingPrAttributions
        if (!this?.marker) {
          throw new TypeError(
            "Cannot read properties of undefined (reading 'awaitPendingPrAttributions')",
          );
        }
        await this.awaitPendingPrAttributions?.();
      },
      awaitPendingPrAttributions() {
        return Promise.resolve();
      },
    };

    const handle = wrapSdkAgent(agent);
    await expect(handle.send("hello")).resolves.toEqual({ runId: "run-1" });
    await expect(handle.close()).resolves.toBeUndefined();
  });

  it("swallows dispose errors so recover cancel cannot kill the process", async () => {
    const agent = {
      agentId: "agent-test-2",
      send() {
        return Promise.resolve({ wait: async () => undefined, id: "run-2" });
      },
      async [Symbol.asyncDispose]() {
        throw new Error("dispose_boom");
      },
    };

    const handle = wrapSdkAgent(agent);
    await expect(handle.close()).resolves.toBeUndefined();
  });
});
