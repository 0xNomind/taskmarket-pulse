#!/usr/bin/env bash
# One-command deploy of Taskmarket market pulse to GitHub Pages.
#
#   ./deploy.sh                  # deploys to <your GitHub login>/taskmarket-pulse
#   ./deploy.sh my-org/pulse     # or to any owner/name you choose
#
# What it does: creates the public repo if needed, turns on GitHub Pages
# (built by GitHub Actions), pushes this code, waits for the first build and
# prints the live URL. After that the site rebuilds itself every 20 minutes.
# Needs git and the GitHub CLI (gh), logged in with `gh auth login`.
# Safe to re-run: it pushes the current code and waits for a fresh build.
set -euo pipefail
cd "$(dirname "$0")"

command -v gh >/dev/null || { echo "Please install the GitHub CLI: https://cli.github.com" >&2; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "Please log in first: gh auth login" >&2; exit 1; }
# Pushing a workflow file needs the "workflow" scope on classic gh tokens.
if gh auth status 2>&1 | grep -q "Token scopes" && ! gh auth status 2>&1 | grep -q "workflow"; then
  echo "Your gh login needs the workflow scope. Run: gh auth refresh -s workflow" >&2
  exit 1
fi
gh auth setup-git >/dev/null 2>&1 || true   # let git push with your gh login

REPO="${1:-$(gh api user --jq .login)/taskmarket-pulse}"
WORKFLOW=pages.yml
echo "Deploying to github.com/$REPO"

# 1. A git repository with at least one commit.
if [ ! -d .git ]; then
  git init -q -b main
  git add -A
  git -c user.name="${GIT_AUTHOR_NAME:-taskmarket-pulse}" -c user.email="${GIT_AUTHOR_EMAIL:-taskmarket-pulse@users.noreply.github.com}" commit -qm "Taskmarket market pulse"
fi

# 2. The GitHub repo (public, so Pages and Actions are free).
if ! gh repo view "$REPO" >/dev/null 2>&1; then
  gh repo create "$REPO" --public --description "Live dashboard of Taskmarket market data (unofficial)" >/dev/null
  echo "Created repo $REPO"
fi

# 3. GitHub Pages, built by the workflow in .github/workflows/$WORKFLOW.
enable_pages() {
  if gh api "repos/$REPO/pages" >/dev/null 2>&1; then
    gh api -X PUT "repos/$REPO/pages" -f build_type=workflow >/dev/null
  else
    gh api -X POST "repos/$REPO/pages" -f build_type=workflow >/dev/null
  fi
}
PAGES_OK=1
enable_pages 2>/dev/null || PAGES_OK=0   # an empty repo may refuse; retried after the push

# 4. Push the code to main (this starts a build).
URL="https://github.com/$REPO.git"
REMOTE=""
for r in $(git remote); do
  case "$(git remote get-url "$r")" in *"github.com/$REPO"|*"github.com/$REPO.git"|*"github.com:$REPO.git") REMOTE=$r ;; esac
done
if [ -z "$REMOTE" ]; then
  if git remote get-url origin >/dev/null 2>&1; then REMOTE=pulse-deploy; else REMOTE=origin; fi
  git remote add "$REMOTE" "$URL"
fi
SHA=$(git rev-parse HEAD)
git push -q "$REMOTE" HEAD:main

if [ "$PAGES_OK" = 0 ]; then enable_pages; fi

# 5. Wait for the build that this push started (or start one).
RUN=""
for _ in $(seq 1 12); do
  sleep 5
  RUN=$(gh run list -R "$REPO" -w "$WORKFLOW" -L 5 --json databaseId,headSha,status \
        --jq "[.[] | select(.headSha==\"$SHA\" and .status!=\"completed\")][0].databaseId // empty" 2>/dev/null || true)
  [ -n "$RUN" ] && break
done
if [ -z "$RUN" ] || [ "$PAGES_OK" = 0 ]; then
  gh workflow run "$WORKFLOW" -R "$REPO" --ref main
  sleep 8
  RUN=$(gh run list -R "$REPO" -w "$WORKFLOW" -L 1 --json databaseId --jq '.[0].databaseId')
fi
echo "Waiting for build $RUN (about 2 minutes)..."
if ! gh run watch "$RUN" -R "$REPO" --exit-status >/dev/null; then
  echo "The build failed. See: gh run view $RUN -R $REPO --log-failed" >&2
  exit 1
fi

SITE=$(gh api "repos/$REPO/pages" --jq .html_url)
echo "Live: $SITE"
