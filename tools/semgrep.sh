#!/usr/bin/env bash
# Runs the project's custom Semgrep rules locally, mirroring the CI `sast` job.
#
# Semgrep has no npm package we want as a dependency, so it runs via Docker.
# This is optional locally (skips cleanly if Docker is unavailable) but is a
# blocking gate in CI — see .github/workflows/ci.yml.
set -euo pipefail

IMAGE="semgrep/semgrep:1.170.1"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if ! command -v docker >/dev/null 2>&1; then
  echo "semgrep: docker not found — skipping local SAST (CI still enforces it)."
  exit 0
fi

if ! docker info >/dev/null 2>&1; then
  echo "semgrep: docker not running — skipping local SAST (CI still enforces it)."
  exit 0
fi

echo "semgrep: running custom rules (.semgrep.yml)…"
# The tracked files are streamed in rather than mounted: through a Windows or macOS
# mount, reading them one by one takes longer than the scan itself. A tracked file
# that was deleted but not committed yet is left out, or tar would stop on it.
cd "$ROOT"
git ls-files -z \
  | while IFS= read -r -d '' file; do if [ -f "$file" ]; then printf '%s\0' "$file"; fi; done \
  | tar --null -T - -cf - \
  | docker run --rm -i "$IMAGE" sh -c \
      'mkdir /tmp/src && cd /tmp/src && tar xf - && exec semgrep scan --config=.semgrep.yml --error \
         --metrics=off --skip-unknown-extensions --exclude=node_modules --exclude=dist .'
