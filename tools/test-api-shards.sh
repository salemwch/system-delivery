#!/usr/bin/env bash
# Runs the API suite as independent shards at once: the same tests, in about a
# quarter of the time. Needs `pnpm dev:infra`.
#
#   pnpm test:api                         4 shards
#   pnpm test:api 6                       6 shards
#   pnpm test:api 1 test/finance.spec.ts  one file, alone
#
# The integration tests share whatever database they are given, so each shard
# gets its own (delivery_shard_<n>, dropped and recreated here; no other database
# is touched) and its own Valkey logical database.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SHARDS="${1:-4}"
shift || true
OUT="$ROOT/apps/api/node_modules/.cache/shards"
rm -rf "$OUT" && mkdir -p "$OUT"

# A dev value from .env, or the default the compose file uses.
setting() {
  local value
  value="$(sed -n "s/^$1=//p" "$ROOT/.env" 2>/dev/null | tail -1)"
  printf '%s' "${value:-$2}"
}
AT="localhost:$(setting POSTGRES_PORT 5432)"
APP="$(setting APP_DB_PASSWORD app_dev_password)"
MIGRATOR="$(setting MIGRATOR_DB_PASSWORD migrator_dev_password)"
RELAY="$(setting RELAY_DB_PASSWORD relay_dev_password)"
VALKEY="localhost:$(setting VALKEY_PORT 6379)"

psql_in() {
  # Git Bash would otherwise rewrite the container paths.
  MSYS_NO_PATHCONV=1 docker exec dp-postgres psql -q -v ON_ERROR_STOP=1 -U postgres "$@" >/dev/null 2>"$OUT/psql.log" ||
    { cat "$OUT/psql.log" >&2; exit 1; }
}

for n in $(seq 1 "$SHARDS"); do
  psql_in -d postgres -c "DROP DATABASE IF EXISTS delivery_shard_$n WITH (FORCE)"
  psql_in -d postgres -c "CREATE DATABASE delivery_shard_$n"
  psql_in -d "delivery_shard_$n" -f /docker-entrypoint-initdb.d/01-extensions.sql
  psql_in -d "delivery_shard_$n" -f /docker-entrypoint-initdb.d/02-roles.sql
  psql_in -d "delivery_shard_$n" -f /docker-entrypoint-initdb.d/03-privileges.sql
done

pids=()
for n in $(seq 1 "$SHARDS"); do
  (
    cd "$ROOT/apps/api" || exit 1
    export TEST_DATABASE_URL="postgresql://dp_app:$APP@$AT/delivery_shard_$n"
    export TEST_MIGRATION_DATABASE_URL="postgresql://dp_migrator:$MIGRATOR@$AT/delivery_shard_$n"
    export TEST_RELAY_DATABASE_URL="postgresql://dp_relay:$RELAY@$AT/delivery_shard_$n"
    export TEST_VALKEY_URL="redis://$VALKEY/$n"
    pnpm exec vitest run --shard="$n/$SHARDS" --reporter=dot "$@" >"$OUT/$n.log" 2>&1
  ) &
  pids+=("$!")
done

status=0
for n in $(seq 1 "$SHARDS"); do
  wait "${pids[$((n - 1))]}" || status=1
done
for n in $(seq 1 "$SHARDS"); do
  echo "── shard $n"
  grep -aE "Test Files|      Tests|Duration|No test files" "$OUT/$n.log"
done
if [ "$status" -ne 0 ]; then
  # Everything from the first failure on, per shard.
  for n in $(seq 1 "$SHARDS"); do
    sed -n '/Failed Tests\|Failed Suites\|Unhandled Error/,$p' "$OUT/$n.log" | head -200
  done
fi
exit "$status"
