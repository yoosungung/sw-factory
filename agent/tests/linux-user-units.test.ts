import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

describe("linux systemd user units install (dry-run)", () => {
  it("writes cursor/gateway/watch services + daily timer", async () => {
    const outDir = await mkdtemp(path.join(os.tmpdir(), "swf-linux-units-"));
    await execFileAsync("bash", [
      path.join(repoRoot, "scripts/linux/install-user-units.sh"),
    ], {
      env: {
        ...process.env,
        SWF_LINUX_UNIT_DIR: outDir,
        SWF_DAILY_RESTART_HOUR: "3",
        SWF_DAILY_RESTART_MINUTE: "30",
        SWF_GIT_HEAD_POLL_SEC: "45",
      },
    });

    const names = (await readdir(outDir)).sort();
    expect(names).toEqual([
      "sw-factory-cursor.service",
      "sw-factory-daily-restart.service",
      "sw-factory-daily-restart.timer",
      "sw-factory-gateway.service",
      "sw-factory-git-head-watch.service",
    ]);

    const cursor = await readFile(
      path.join(outDir, "sw-factory-cursor.service"),
      "utf8",
    );
    expect(cursor).toContain("Restart=always");
    expect(cursor).toContain("RestartSec=15");
    expect(cursor).toContain("scripts/linux/run-cursor.sh");
    expect(cursor).toContain("SWF_GIT_HEAD_POLL_SEC=45");

    const timer = await readFile(
      path.join(outDir, "sw-factory-daily-restart.timer"),
      "utf8",
    );
    expect(timer).toContain("OnCalendar=*-*-* 03:30:00");
    expect(timer).toContain("Unit=sw-factory-daily-restart.service");

    const oneshot = await readFile(
      path.join(outDir, "sw-factory-daily-restart.service"),
      "utf8",
    );
    expect(oneshot).toContain("Type=oneshot");
    expect(oneshot).toContain("scripts/linux/daily-restart.sh");
  });
});
