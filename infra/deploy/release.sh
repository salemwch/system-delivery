#!/usr/bin/env bash
# Puts one release on this droplet, one container at a time, and puts the old
# one back if the new one does not become healthy.
#
#   release.sh <release> [--migrate]
#
# Migrations run first and are never rolled back: they are written so that the
# previous release still works on the new schema (docs/09 §6, expand, migrate,
# contract).
set -euo pipefail
cd "$(dirname "$0")"

RELEASE_NEW=${1:?usage: release.sh <release> [--migrate]}
MIGRATE=${2:-}
: "${IMAGE_PREFIX:?set IMAGE_PREFIX, for example ghcr.io/owner/delivery}"
export IMAGE_PREFIX
STATE=${STATE_FILE:-./current-release}
PREVIOUS=$(cat "$STATE" 2>/dev/null || true)
SERVICES=(api-1 api-2 worker web merchant track)

# --wait returns once the container is healthy, or fails.
start() { RELEASE=$1 docker compose up -d --no-deps --wait --wait-timeout 120 "$2"; }

roll_back() {
  if [ -z "$PREVIOUS" ]; then
    echo "Release $RELEASE_NEW failed, and there is no earlier one to return to." >&2
    exit 1
  fi
  echo "Release $RELEASE_NEW failed; returning to $PREVIOUS." >&2
  for service in "${SERVICES[@]}"; do
    start "$PREVIOUS" "$service" || echo "  $service did not come back" >&2
  done
  exit 1
}

if [ "${PULL:-yes}" = yes ]; then
  RELEASE=$RELEASE_NEW docker compose --profile release pull --quiet
fi

if [ "$MIGRATE" = --migrate ]; then
  RELEASE=$RELEASE_NEW docker compose run --rm --no-deps migrate
fi

for service in "${SERVICES[@]}"; do
  echo "→ $service"
  start "$RELEASE_NEW" "$service" || roll_back
done
RELEASE=$RELEASE_NEW docker compose up -d --no-deps --wait proxy || roll_back

# The worker has no health check, so "started" is all we know. One that cannot
# work exits and is restarted: by now, after three sites, that shows.
WORKER=$(RELEASE=$RELEASE_NEW docker compose ps -q worker)
if [ "$(docker inspect --format '{{.RestartCount}} {{.State.Running}}' "$WORKER")" != "0 true" ]; then
  echo "The worker keeps stopping:" >&2
  docker logs --tail 20 "$WORKER" >&2
  roll_back
fi

# The way the load balancer will ask.
for _ in $(seq 1 20); do
  if curl -fsS -o /dev/null "http://127.0.0.1:${HTTP_PORT:-80}/ready"; then
    echo "$RELEASE_NEW" >"$STATE"
    # The release before this one stays, so it can be returned to.
    docker image prune -af --filter "until=168h" --filter label=app.delivery.release >/dev/null
    echo "Release $RELEASE_NEW is live."
    exit 0
  fi
  sleep 1
done
roll_back
