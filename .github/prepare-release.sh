#!/usr/bin/env bash
set -euo pipefail
if [[ -z "$SOURCE_BRANCH" ]]; then
  [[ -z "$SOURCE_SHA" ]]
  exit 0
fi
git check-ref-format "refs/heads/$SOURCE_BRANCH"
[[ "$SOURCE_BRANCH" != main ]]
head=$(git rev-parse --verify "refs/remotes/origin/$SOURCE_BRANCH^{commit}")
if [[ -n "$SOURCE_SHA" && "$head" != "$SOURCE_SHA" ]]; then
  echo "Branch changed. Refresh GitHub and select the new commit."
  exit 1
fi
# Validate the same merge result that GitHub will publish, including changes on main.
tree=$(git merge-tree --write-tree "$GITHUB_SHA" "$head") || {
  echo "Resolve merge conflicts on the feature branch before releasing."
  exit 1
}
if git diff --quiet "$GITHUB_SHA" "$tree"; then echo "No changes to release."; exit 1; fi
git diff --check "$GITHUB_SHA" "$tree"
while IFS= read -r -d '' file; do
  case "$file" in
    src/*|server/*|public/*|tests/*|docs/*|README.md|index.html) ;;
    *) echo "Use a separately reviewed PR for infrastructure changes."; exit 1 ;;
  esac
done < <(git diff --no-renames --name-only -z "$GITHUB_SHA" "$tree")
if git diff --raw "$GITHUB_SHA" "$tree" | grep -E '^:[0-9]+ (120000|160000) ' >/dev/null; then
  echo "Symlinks and submodules are unsupported."
  exit 1
fi
git read-tree --reset -u "$tree"
echo "head=$head" >> "$GITHUB_OUTPUT"
