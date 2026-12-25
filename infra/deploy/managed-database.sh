#!/usr/bin/env bash
# Prepares a managed PostgreSQL cluster, once, before the first migration.
#
#   ADMIN_DATABASE_URL=postgresql://doadmin:…/delivery bash infra/deploy/managed-database.sh
#
# Locally `infra/docker/initdb` does this when the container is first created. A
# managed cluster runs no such script, and its admin is not a superuser. The
# three users already exist (Terraform makes them, and the provider their
# passwords); this gives them their rights, from the same SQL files.
set -euo pipefail
: "${ADMIN_DATABASE_URL:?set ADMIN_DATABASE_URL to the admin connection string}"
INIT="$(cd "$(dirname "$0")/../docker/initdb" && pwd)"

psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 --quiet \
  -f "$INIT/01-extensions.sql" \
  -c "GRANT dp_migrator TO CURRENT_USER" \
  -f "$INIT/03-privileges.sql"

# Row-Level Security is the wall between couriers. An identity that can step
# around it must not be the one that serves requests.
unsafe=$(psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "
  SELECT string_agg(rolname, ', ') FROM pg_roles
   WHERE rolname IN ('dp_app', 'dp_relay') AND (rolbypassrls OR rolsuper)")
if [ -n "$unsafe" ]; then
  echo "These users can bypass Row-Level Security: $unsafe. Do not deploy." >&2
  exit 1
fi

# Migration 0018 needs a feature of TimescaleDB's community licence.
licence=$(psql "$ADMIN_DATABASE_URL" -At -c "SHOW timescaledb.license")
if [ "$licence" != timescale ]; then
  echo "TimescaleDB runs with the '$licence' licence; migration 0018 will fail" >&2
  echo "(docs/staging-deployment.md §4)." >&2
  exit 1
fi
echo "The database is ready for migrations."
