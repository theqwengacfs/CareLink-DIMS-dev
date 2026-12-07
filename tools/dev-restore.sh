#!/usr/bin/env bash
# Read-only sandbox recovery diagnostic. This script deliberately does not
# reset, switch branches, fetch, install, stash, clean, or alter the checkout.
set -euo pipefail

if [ "$#" -ne 0 ]; then
  echo "This diagnostic accepts no branch or reset target; it never changes HEAD." >&2
  exit 2
fi
cd "$(dirname "$0")/.."
export GIT_OPTIONAL_LOCKS=0
if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "Not inside a Git working tree; no changes were made." >&2
  exit 1
fi
branch=$(git symbolic-ref --quiet --short HEAD 2>/dev/null || printf '(detached)')
head=$(git rev-parse --verify --short HEAD 2>/dev/null || printf '(unborn)')
main=$(git rev-parse --verify --short refs/remotes/origin/main 2>/dev/null || printf '(not locally available)')
status=$(git status --porcelain=v1 --untracked-files=all)
printf 'Read-only checkout diagnostic\nbranch: %s\nHEAD: %s\nlocally known origin/main: %s\n' "$branch" "$head" "$main"
if [ -n "$status" ]; then
  echo "Workspace: tracked or untracked changes exist. Preserve them before any reconciliation."
else
  echo "Workspace: no tracked or untracked changes reported."
fi
if [ -d node_modules ]; then
  echo "Dependencies: node_modules exists; completeness was not checked."
else
  echo "Dependencies: node_modules is absent; installation was not attempted."
fi
echo "Ignored files and credentials are not inventoried; no fetch, reset, install, stash, clean, or merge was performed."
echo "Consult the preservation and reconciliation documentation before taking further action."
