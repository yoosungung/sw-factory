#!/usr/bin/env bash
# Delete local branches whose upstream was removed (GitHub "delete branch on merge").
# Usage: prune-merged-branches.sh [--workspaces DIR] [repo ...]
#   --workspaces DIR  also walk DIR/*/repos/* (agent workspaces; linked worktrees skipped)
# Never deletes: current branch, branches checked out in any worktree, branches without upstream.
# Soft-continue: fetch/delete failures are logged, exit code stays 0.
set -uo pipefail

repos=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --workspaces)
      for d in "$2"/*/repos/*/; do repos+=("${d%/}"); done
      shift 2
      ;;
    *)
      repos+=("${1%/}")
      shift
      ;;
  esac
done

for repo in "${repos[@]:-}"; do
  # Primary clones only: a linked worktree has `.git` as a file.
  [[ -n "$repo" && -d "$repo/.git" ]] || continue

  git -C "$repo" config fetch.prune true
  git -C "$repo" fetch -q --prune 2>/dev/null \
    || echo "{\"msg\":\"prune_branches\",\"repo\":\"$repo\",\"event\":\"fetch_failed\"}" >&2
  git -C "$repo" worktree prune 2>/dev/null || true

  while read -r branch track; do
    [[ "$track" == "[gone]" ]] || continue
    sha="$(git -C "$repo" rev-parse --short "refs/heads/$branch")"
    # -D: squash merges are not ancestors of main. Checked-out branches are refused by git.
    if git -C "$repo" branch -D "$branch" >/dev/null 2>&1; then
      echo "{\"msg\":\"prune_branches\",\"repo\":\"$repo\",\"deleted\":\"$branch\",\"was\":\"$sha\"}"
    fi
  done < <(git -C "$repo" for-each-ref --format='%(refname:short) %(upstream:track)' refs/heads)
done
exit 0
