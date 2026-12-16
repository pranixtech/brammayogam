#!/usr/bin/env bash
set -euo pipefail
[[ "$(git write-tree)" == "$CHECKED_TREE" ]]
current_main() { gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha; }
[[ "$(current_main)" == "$GITHUB_SHA" ]]
release="$GITHUB_SHA"
if ! git diff --cached --quiet; then
  branch="portal/release-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
  git config user.name 'github-actions[bot]'
  git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
  git switch -c "$branch"
  git commit -m "Portal release $GITHUB_RUN_ID"
  git push origin "HEAD:refs/heads/$branch"
  pr=$(gh pr create --base main --head "$branch" --title "Portal release $GITHUB_RUN_ID" --body "Tests, lint and build passed in $GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID")
  echo "$pr" >> "$GITHUB_STEP_SUMMARY"
  for attempt in {1..50}; do
    state=$(gh pr view "$pr" --json mergeStateStatus --jq .mergeStateStatus)
    if [[ "$state" == CLEAN ]]; then break; fi
    sleep 10
  done
  [[ "$state" == CLEAN && "$(current_main)" == "$GITHUB_SHA" ]]
  release=$(gh api -X PUT "repos/$GITHUB_REPOSITORY/pulls/${pr##*/}/merge" -f sha="$(git rev-parse HEAD)" -f merge_method=merge --jq .sha)
  [[ "$(gh api "repos/$GITHUB_REPOSITORY/git/commits/$release" --jq .tree.sha)" == "$CHECKED_TREE" ]]
fi
[[ "$release" == "$(current_main)" ]]
echo "release=$release" >> "$GITHUB_OUTPUT"
echo "Production commit: $release" >> "$GITHUB_STEP_SUMMARY"
