#!/usr/bin/env bash
# Restore this checkout after a sandbox reset.
#
# The sandbox re-clones the repository to the branch's base commit and drops
# node_modules. That makes every file look modified against a stale index and
# every npm script fail. This script does the three things that fix it, and
# nothing else - it never discards uncommitted work, because it refuses to run
# while the tree is dirty.
#
#   bash tools/dev-restore.sh
set -euo pipefail

BRANCH="${1:-arena/64bdf6d9-carelink-dims-dev}"
cd "$(dirname "$0")/.."

if [ -n "$(git status --porcelain | grep -v '^??' || true)" ]; then
  echo "Refusing to run: tracked files have uncommitted changes." >&2
  echo "Commit or stash them first; this script resets the index." >&2
  git status --short | grep -v '^??' | head -10 >&2
  exit 1
fi

echo "== fetching $BRANCH and main =="
git fetch origin "$BRANCH" main

TIP="$(git rev-parse "origin/$BRANCH")"
echo "== resetting index to $(git rev-parse --short "$TIP") =="
git reset --mixed "$TIP"

if [ ! -d node_modules ] || [ ! -d node_modules/fake-indexeddb ]; then
  echo "== installing dependencies (node_modules missing or incomplete) =="
  npm ci
else
  echo "== node_modules present =="
fi

echo
echo "branch   $(git branch --show-current)"
echo "HEAD     $(git rev-parse --short HEAD)"
echo "main     $(git rev-parse --short origin/main)"
echo "dirty    $(git status --porcelain | grep -v '^??' | wc -l) tracked file(s)"
