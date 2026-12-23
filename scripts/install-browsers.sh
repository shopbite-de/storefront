#!/usr/bin/env bash
# Installs Playwright's Chromium in CI, in every job that runs a browser. An
# attempt that hangs is ended after 3 minutes (normally it takes seconds) and
# made again, 3 attempts in all; ATTEMPT_SECONDS is for the test.
#
# Without --with-deps: GitHub's Ubuntu images bring Chrome and so every library
# Chromium needs. The option only added fonts for other scripts through apt,
# and that download, not the browser's, crawled for 10 minutes and more (#599).
set -uo pipefail

attempts=3
limit=${ATTEMPT_SECONDS:-180}

for ((attempt = 1; attempt <= attempts; attempt++)); do
  # signals the whole process group: Playwright downloads in a child process
  timeout --kill-after=10 "$limit" pnpm exec playwright install chromium
  status=$?
  case $status in
    0) exit 0 ;;
    124 | 137) result="ended after $limit s" ;;
    *) result="failed (exit code $status)" ;;
  esac
  echo "Browser install: attempt $attempt of $attempts $result" >&2
done
exit 1
