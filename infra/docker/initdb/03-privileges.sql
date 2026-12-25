-- What each of the three roles may do. Separate from their creation because a
-- managed cluster creates them itself (infra/deploy/managed-database.sh).

-- Schema ownership goes to the migrator.
ALTER SCHEMA public OWNER TO dp_migrator;
GRANT USAGE ON SCHEMA public TO dp_app;
GRANT USAGE ON SCHEMA public TO dp_relay;

-- The app gets DML only. No DDL, ever — schema changes go through migrations.
ALTER DEFAULT PRIVILEGES FOR ROLE dp_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO dp_app;
ALTER DEFAULT PRIVILEGES FOR ROLE dp_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO dp_app;

-- Append-only tables (shipment_events, ledger_entries, audit_log) will have
-- UPDATE and DELETE revoked individually in their migrations. Immutability is
-- enforced by the database, not by developer discipline.

-- Statement timeout: a runaway analytical query must not hold the app pool.
-- Production values are set per-role in Terraform.
ALTER ROLE dp_app SET statement_timeout = '30s';
ALTER ROLE dp_app SET idle_in_transaction_session_timeout = '60s';

-- The relay holds a transaction across a Valkey publish; the SQL statements
-- themselves are tiny. This bounds a pathological claim/update, while the Valkey
-- side is bounded separately by VALKEY_COMMAND_TIMEOUT_MS in the app.
ALTER ROLE dp_relay SET statement_timeout = '30s';
ALTER ROLE dp_relay SET idle_in_transaction_session_timeout = '60s';
