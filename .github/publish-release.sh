#!/usr/bin/env bash
set -euo pipefail
current_main() { gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha; }
[[ "$(current_main)" == "$GITHUB_SHA" ]]
release="$GITHUB_SHA"
if [[ -n "$SOURCE_BRANCH" ]]; then
  [[ "$SOURCE_SHA" =~ ^[0-9a-f]{40}$ ]]
  owner=${GITHUB_REPOSITORY%/*}
  pulls="repos/$GITHUB_REPOSITORY/pulls"
  number=$(gh api -X GET "$pulls" -f state=open -f base=main -f head="$owner:$SOURCE_BRANCH" --jq '.[0].number // empty')
  if [[ -n "$SOURCE_PR" ]]; then
    [[ "$number" == "$SOURCE_PR" ]] || { echo "Selected PR changed or closed."; exit 1; }
  elif [[ -z "$number" ]]; then
    number=$(gh api "$pulls" -f head="$SOURCE_BRANCH" -f base=main -f title="Release $SOURCE_BRANCH" \
      -f body="Validated in $GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID" --jq .number)
  fi
  [[ "$number" =~ ^[0-9]+$ ]]
  echo "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/pull/$number" >> "$GITHUB_STEP_SUMMARY"
  for attempt in {1..50}; do
    pr=$(gh api "$pulls/$number")
    jq -e --arg repo "$GITHUB_REPOSITORY" --arg branch "$SOURCE_BRANCH" --arg sha "$SOURCE_SHA" '
      .state == "open" and .draft == false and .base.ref == "main" and
      .head.repo.full_name == $repo and .head.ref == $branch and .head.sha == $sha
    ' <<< "$pr" >/dev/null
    state=$(jq -r .mergeable_state <<< "$pr")
    if [[ "$state" == clean ]]; then break; fi
    sleep 10
  done
  [[ "$state" == clean && "$(current_main)" == "$GITHUB_SHA" ]]
  preview=$(jq -r .merge_commit_sha <<< "$pr")
  [[ "$(gh api "repos/$GITHUB_REPOSITORY/git/commits/$preview" --jq .tree.sha)" == "$CHECKED_TREE" ]]
  release=$(gh api -X PUT "$pulls/$number/merge" -f sha="$SOURCE_SHA" -f merge_method=merge --jq .sha)
  [[ "$(gh api "repos/$GITHUB_REPOSITORY/git/commits/$release" --jq .tree.sha)" == "$CHECKED_TREE" ]]
else
  [[ -z "$SOURCE_PR" ]]
fi
[[ "$release" == "$(current_main)" ]]
echo "release=$release" >> "$GITHUB_OUTPUT"
echo "Production commit: $release" >> "$GITHUB_STEP_SUMMARY"
