import { describe, expect, it } from "vitest";
import { mkdtemp, mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const script = path.join(repoRoot, "scripts/prune-merged-branches.sh");

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.com",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.com",
    },
  }).trim();
}

function branches(cwd: string): string[] {
  return git(cwd, "for-each-ref", "--format=%(refname:short)", "refs/heads")
    .split("\n")
    .filter(Boolean)
    .sort();
}

/** bare origin + clone on main with one commit. */
async function makeClone(root: string, name: string): Promise<{ origin: string; clone: string }> {
  const origin = path.join(root, `${name}-origin.git`);
  const clone = path.join(root, name);
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  git(root, "clone", "-q", origin, clone);
  git(clone, "checkout", "-q", "-b", "main");
  git(clone, "commit", "-q", "--allow-empty", "-m", "init");
  git(clone, "push", "-q", "-u", "origin", "main");
  return { origin, clone };
}

function pushBranch(clone: string, name: string): void {
  git(clone, "branch", name);
  git(clone, "push", "-q", "-u", "origin", name);
}

function run(...args: string[]): string {
  return execFileSync("bash", [script, ...args], { encoding: "utf8" });
}

describe("prune-merged-branches.sh", () => {
  it("deletes local branches whose upstream is gone; keeps unpushed/main/current/worktree", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "swf-prune-"));
    const { origin, clone } = await makeClone(root, "repo");

    pushBranch(clone, "feature/merged");
    pushBranch(clone, "feature/in-worktree");
    pushBranch(clone, "feature/current");
    git(clone, "branch", "feature/local-only"); // never pushed → no upstream

    const wt = path.join(root, "wt");
    git(clone, "worktree", "add", "-q", wt, "feature/in-worktree");
    git(clone, "checkout", "-q", "feature/current");

    // remote auto-delete after merge
    git(origin, "branch", "-D", "feature/merged");
    git(origin, "branch", "-D", "feature/in-worktree");
    git(origin, "branch", "-D", "feature/current");

    const out = run(clone);

    expect(branches(clone)).toEqual([
      "feature/current",
      "feature/in-worktree",
      "feature/local-only",
      "main",
    ]);
    expect(out).toContain("feature/merged");
    expect(git(clone, "config", "--get", "fetch.prune")).toBe("true");
  });

  it("is a no-op when nothing is gone", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "swf-prune-"));
    const { clone } = await makeClone(root, "repo");
    pushBranch(clone, "feature/open");
    run(clone);
    expect(branches(clone)).toEqual(["feature/open", "main"]);
  });

  it("walks --workspaces <dir>/*/repos/* and skips linked worktrees and non-repos", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "swf-prune-"));
    const ws = path.join(root, "workspaces");
    await mkdir(path.join(ws, "pm", "repos"), { recursive: true });
    await mkdir(path.join(ws, "qa", "repos", "not-a-repo"), { recursive: true });

    const { origin, clone } = await makeClone(root, "src");
    pushBranch(clone, "feature/done");
    const target = path.join(ws, "pm", "repos", "app");
    git(root, "clone", "-q", origin, target);
    git(target, "branch", "--track", "feature/done", "origin/feature/done");
    git(target, "worktree", "add", "-q", path.join(ws, "pm", "repos", "app-wt"), "-b", "feature/wt", "main");
    git(origin, "branch", "-D", "feature/done");

    run("--workspaces", ws);

    expect(branches(target)).toEqual(["feature/wt", "main"]);
  });

  it("is wired into macOS and Linux daily-restart (skippable via PRUNE_BRANCHES_ON_DAILY=0)", async () => {
    for (const p of ["scripts/macos/daily-restart.sh", "scripts/linux/daily-restart.sh"]) {
      const src = await readFile(path.join(repoRoot, p), "utf8");
      expect(src).toContain("prune-merged-branches.sh");
      expect(src).toContain("PRUNE_BRANCHES_ON_DAILY");
      expect(src).toContain("--workspaces");
    }
  });

  it("exits 0 when a repo has no reachable remote (soft-continue)", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "swf-prune-"));
    const { origin, clone } = await makeClone(root, "repo");
    git(clone, "remote", "set-url", "origin", path.join(root, "missing.git"));
    expect(() => run(clone)).not.toThrow();
    expect(origin).toBeTruthy();
  });
});
