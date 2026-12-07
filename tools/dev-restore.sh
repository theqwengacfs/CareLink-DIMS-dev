#!/usr/bin/env bash
# Checkout diagnostic, and - only when explicitly asked - a mixed reset onto a
# named branch tip.
#
#   bash tools/dev-restore.sh                       # read-only diagnostic
#   bash tools/dev-restore.sh --apply <branch>      # move HEAD and the index
#   bash tools/dev-restore.sh --apply <branch> --install
#
# Why the default does nothing
# ----------------------------
# The previous version defaulted to one particular arena branch and ran a mixed
# reset plus `npm ci` without being told to. Run in a checkout that had moved on,
# that silently repointed HEAD at a different branch's tip and deleted
# node_modules. A recovery helper is exactly the tool that must not guess.
#
# What --apply does, and does not, do
# -----------------------------------
# `git reset --mixed <tip>` moves HEAD and the index only; it never writes to the
# working tree. Uncommitted and untracked files are therefore still there
# afterwards and are listed in the report for the operator to deal with. This
# script never runs reset --hard, checkout -- ., clean, stash, filter-branch or
# any command that discards content. `--install` is a separate, explicit step.
set -euo pipefail

usage() {
  cat >&2 <<'EOF'
Usage:
  bash tools/dev-restore.sh                       read-only diagnostic, changes nothing
  bash tools/dev-restore.sh --apply <branch>      move HEAD+index to origin/<branch>
  bash tools/dev-restore.sh --apply <branch> --install
                                                  ... then reinstall dependencies if absent

The default mode never fetches, resets, installs, stashes, cleans or merges.
EOF
}

MODE="check"
BRANCH=""
INSTALL=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --check) MODE="check" ;;
    --apply) MODE="apply" ;;
    --install) INSTALL=1 ;;
    -h|--help) usage; exit 0 ;;
    -*) echo "Unknown option: $1" >&2; usage; exit 2 ;;
    *)
      if [ -n "$BRANCH" ]; then echo "Only one branch may be named." >&2; usage; exit 2; fi
      BRANCH="$1" ;;
  esac
  shift
done

if [ "$MODE" = "check" ] && { [ -n "$BRANCH" ] || [ "$INSTALL" = "1" ]; }; then
  echo "--apply is required to act on a branch or to install dependencies; nothing was changed." >&2
  usage
  exit 2
fi
if [ "$MODE" = "apply" ] && [ -z "$BRANCH" ]; then
  echo "--apply needs the exact branch whose pushed tip you are restoring to; there is no default." >&2
  usage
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

if [ "$MODE" = "check" ]; then
  echo "Ignored files and credentials are not inventoried; no fetch, reset, install, stash, clean, or merge was performed."
  echo "Consult the preservation and reconciliation documentation before taking further action. Re-run with --apply <branch> to move HEAD and the index onto a pushed branch tip."
  exit 0
fi

echo
echo "== fetching $BRANCH and main =="
git fetch origin "$BRANCH" main
TIP="$(git rev-parse --verify "origin/$BRANCH" 2>/dev/null || true)"
if [ -z "$TIP" ]; then
  echo "origin/$BRANCH is not a branch that exists on the remote; nothing was changed." >&2
  exit 1
fi

echo "== moving HEAD and index to $(git rev-parse --short "$TIP") (--mixed; working tree untouched) =="
git reset --mixed "$TIP" >/dev/null

if [ "$INSTALL" = "1" ]; then
  if [ ! -d node_modules ] || [ ! -f node_modules/.package-lock.json ] || [ ! -d node_modules/fake-indexeddb ]; then
    echo "== installing dependencies (node_modules missing or incomplete) =="
    npm ci
  else
    echo "== node_modules present =="
  fi
else
  echo "== dependencies left alone (pass --install to reinstall when they are missing) =="
fi

echo
echo "branch   $(git branch --show-current)"
echo "HEAD     $(git rev-parse --short HEAD)"
echo
echo "== working tree after the reset (nothing below was changed by this script) =="
git status --short --untracked-files=all | head -50 || true
echo
echo "Review every line above before committing: --mixed never touched those files."
