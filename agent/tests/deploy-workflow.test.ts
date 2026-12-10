import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("deploy D1 migrations gate", () => {
  it("npm run deploy applies remote D1 migrations before wrangler deploy", () => {
    const pkg = JSON.parse(
      readFileSync(path.join(__dirname, "../../package.json"), "utf8"),
    );
    const script = pkg.scripts.deploy as string;
    expect(script).toMatch(/d1 migrations apply\s+sw-factory\s+--remote/);
    const applyIdx = script.indexOf("d1 migrations apply");
    const deployIdx = script.indexOf("wrangler deploy");
    expect(applyIdx).toBeGreaterThan(-1);
    expect(deployIdx).toBeGreaterThan(applyIdx);
  });

  it("GitHub Actions Deploy applies D1 migrations before Worker deploy", () => {
    const yml = readFileSync(
      path.join(__dirname, "../../.github/workflows/deploy.yml"),
      "utf8",
    );
    expect(yml).toMatch(/d1 migrations apply\s+sw-factory\s+--remote/);
    const applyIdx = yml.indexOf("d1 migrations apply sw-factory --remote");
    const deployIdx = yml.indexOf("deploy -c dist/sw_factory_workers/wrangler.json");
    expect(applyIdx).toBeGreaterThan(-1);
    expect(deployIdx).toBeGreaterThan(applyIdx);
    expect(yml).toMatch(/-c wrangler\.jsonc/);
    expect(yml).toMatch(/wranglerVersion:\s*"4\.173\.0"/);
    expect(yml).toMatch(/wrangler@4\.173\.0/);
  });
});
