#!/usr/bin/env bash
set -euo pipefail
if [[ -n "$SOURCE_BRANCH" && -n "$PATCH_B64" ]]; then exit 1; fi
if [[ -n "$SOURCE_BRANCH" ]]; then
  git check-ref-format "refs/heads/$SOURCE_BRANCH"
  [[ "$SOURCE_BRANCH" != main ]]
  head=$(git rev-parse --verify "refs/remotes/origin/$SOURCE_BRANCH^{commit}")
  git merge-base --is-ancestor "$GITHUB_SHA" "$head" || {
    echo "Update the source branch with current main before releasing."
    exit 1
  }
  git diff --binary "$GITHUB_SHA" "$head" | git apply --index
elif [[ -n "$PATCH_B64" ]]; then
  printf '%s' "$PATCH_B64" | base64 --decode | git apply --index
else
  exit 0
fi
if git diff --cached --quiet; then echo "No changes to release."; exit 1; fi
git diff --cached --check
while IFS= read -r -d '' file; do
  case "$file" in
    src/*|server/*|public/*|tests/*|index.html) ;;
    *) echo "Only application files are supported. Use a reviewed PR for infrastructure changes."; exit 1 ;;
  esac
done < <(git diff --cached --no-renames --name-only -z)
if git diff --cached --raw | grep -E '^:[0-9]+ (120000|160000) ' >/dev/null; then
  echo "Symlinks and submodules are unsupported."
  exit 1
fi
