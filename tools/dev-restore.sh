#!/usr/bin/env bash
# Restore this checkout after a sandbox reset.
#
# The sandbox re-clones the repository to the branch's BASE commit and drops
# node_modules. The working tree still holds the newest files, but HEAD points
# at the base, so every file looks modified against a stale index and every npm
# script fails.
#
# The repair is a *mixed* reset to the pushed branch tip: that moves HEAD and
# the index and leaves the working tree exactly as it is, so nothing uncommitted
# can be lost. This is why the script does not need to refuse on a dirty tree -
# it never writes to it.
#
#   bash tools/dev-restore.sh
set -euo pipefail

BRANCH="${1:-arena/64bdf6d9-carelink-dims-dev}"
cd "$(dirname "$0")/.."

echo "== fetching $BRANCH and main =="
git fetch origin "$BRANCH" main

TIP="$(git rev-parse "origin/$BRANCH")"
BEFORE_REAL="$(git diff --stat "$TIP" -- . | tail -1 || true)"

# A mixed reset moves HEAD and the index only. The working tree is untouched,
# so any genuinely uncommitted file is still there afterwards and shows up in
# the final report for the operator to deal with.
echo "== moving HEAD and index to $(git rev-parse --short "$TIP") (--mixed, working tree untouched) =="
git reset --mixed "$TIP" >/dev/null

if [ ! -d node_modules ] || [ ! -d node_modules/.package-lock.json ] || [ ! -d node_modules/fake-indexeddb ]; then
  echo "== installing dependencies (node_modules missing or incomplete) =="
  npm ci
else
  echo "== node_modules present =="
fi

echo
echo "branch   $(git branch --show-current)"
echo "HEAD     $(git rev-parse --short HEAD)"
echo "main     $(git rev-parse --short origin/main)"
echo "modified $(git status --porcelain | grep -v '^??' | wc -l) tracked file(s) vs HEAD"
echo "untracked $(git status --porcelain | grep -c '^??' || true) path(s)"
if [ -n "$BEFORE_REAL" ]; then
  echo "note: $BEFORE_REAL"
fi
echo
echo "If 'modified' is non-zero, those are real uncommitted edits - review them before committing."
