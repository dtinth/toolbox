#!/usr/bin/env bash
# Wait until an issue has a pull request that is ready to review: open, not a
# draft, and every check on its head commit finished and passed.
#
#   scripts/wait-for-pr.sh <issue-number> [interval-seconds] [timeout-seconds]
#
# Finds the PR by a closing keyword in its body ("Closes #39"). Prints one line
# when the state changes and exits 0 once the PR is ready, 1 when a check fails,
# 2 when the time runs out. Uses only `gh api` REST calls.
set -euo pipefail

issue="${1:?usage: wait-for-pr.sh <issue-number> [interval-seconds] [timeout-seconds]}"
interval="${2:-30}"
timeout="${3:-3600}"
repo="${GH_REPO:-$(git remote get-url origin | sed -E 's#(\.git)?$##; s#.*[:/]([^/]+/[^/]+)$#\1#')}"

deadline=$(($(date +%s) + timeout))
last=""

say() {
  if [ "$1" != "$last" ]; then
    echo "$(date -u +%H:%M:%S) $1"
    last="$1"
  fi
}

while [ "$(date +%s)" -lt "$deadline" ]; do
  pr=$(gh api "repos/$repo/pulls?state=open&per_page=100" --jq "
    [.[] | select((.body // \"\") | test(\"(?i)\\\\b(close[sd]?|fix(e[sd])?|resolve[sd]?) #$issue\\\\b\"))][0]
    | select(. != null) | \"\(.number) \(.draft) \(.head.sha)\"" 2>/dev/null || true)

  if [ -z "$pr" ]; then
    say "issue #$issue: no open PR yet"
  else
    read -r number draft sha <<<"$pr"
    checks=$(gh api "repos/$repo/commits/$sha/check-runs?per_page=100" --jq '
      [.check_runs[] | if .status != "completed" then "pending"
        elif (.conclusion | IN("success", "skipped", "neutral")) then "ok"
        else "failed" end] | "\(length) \(map(select(. == "pending")) | length) \(map(select(. == "failed")) | length)"' 2>/dev/null || echo "0 0 0")
    read -r total pending failed <<<"$checks"

    if [ "$failed" -gt 0 ]; then
      say "PR #$number: $failed of $total checks failed on ${sha:0:7}"
      exit 1
    elif [ "$draft" = "true" ]; then
      say "PR #$number: still a draft"
    elif [ "$total" -eq 0 ] || [ "$pending" -gt 0 ]; then
      say "PR #$number: checks running ($pending of $total pending)"
    else
      say "PR #$number: ready to review, $total checks passed on ${sha:0:7}"
      exit 0
    fi
  fi
  sleep "$interval"
done

say "issue #$issue: gave up after ${timeout}s"
exit 2
