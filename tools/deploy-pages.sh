#!/usr/bin/env bash
# Builds NoteForge for GitHub Pages and publishes it to the repo's gh-pages branch.
#
#   npm run deploy
#
# The site is served from https://<user>.github.io/<repo>/, so the build uses
# /<repo>/ as its base path. Only the built files (dist/) are pushed to
# gh-pages; your source branch is untouched. Uses your normal git login.
set -euo pipefail

cd "$(dirname "$0")/.."
REMOTE_URL="$(git remote get-url origin)"
REPO="$(basename -s .git "$REMOTE_URL")"

echo "Building for https://…github.io/${REPO}/"
NOTEFORGE_BASE="/${REPO}/" npm run build

# GitHub Pages runs Jekyll by default, which would hide files and folders starting with "_".
touch dist/.nojekyll

NAME="$(git config user.name)"
EMAIL="$(git config user.email)"
SOURCE_COMMIT="$(git rev-parse --short HEAD)"

cd dist
rm -rf .git
git init -q -b gh-pages
git add -A
git -c user.name="$NAME" -c user.email="$EMAIL" commit -q -m "Deploy NoteForge (${SOURCE_COMMIT})"
# Reuse the project's own git login settings (e.g. a repo-local GitHub CLI helper).
CRED=()
while IFS= read -r helper; do CRED+=(-c "credential.helper=$helper"); done < <(git -C .. config --local --get-all credential.helper || true)
git ${CRED[@]+"${CRED[@]}"} push -f -q "$REMOTE_URL" gh-pages
rm -rf .git
echo "Published. GitHub Pages updates within a minute or two."
