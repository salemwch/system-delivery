# Staging deployment plan (DigitalOcean, Terraform, HTTPS)

> **Goal:** a public `https://` staging API the driver app can reach, so the background-location field test ([driver-field-test.md](./driver-field-test.md)) can run. **Status (2026-12-25):** everything that can be built without the accounts is built and was tried on a local Docker: images, droplet setup, release script, deploy workflow. **Nothing has been applied to DigitalOcean yet.**

## 1. What already exists, and what is missing

**Already in Terraform** (`infra/terraform/environments/staging` composing four modules): VPC `10.21.0.0/20` in `fra1`; a load balancer that terminates HTTPS on 443, redirects 80 → 443, forwards to the droplets on port 80, health-checks `/ready`, and keeps WebSocket sessions sticky; a default-deny firewall (droplets reachable from the load balancer only); managed PostgreSQL 18 (2-node standby pair) and Valkey (2 nodes), private network only; the three database users `dp_app`, `dp_migrator`, `dp_relay`; two app droplets; a Spaces bucket for POD media; remote state in a Spaces bucket.

**Missing** (found while reading; each blocks a working deploy):

| # | Was missing | Now |
|---|---|---|
| G1 | `/ready` and `/health` | Built. `/ready` answers 503 when PostgreSQL or Valkey does not |
| G2 | Images | [`Dockerfile`](../Dockerfile): one recipe for the API and worker, the console, the merchant portal and the tracking page. CI builds and scans all four |
| G3, G4 | A supported droplet image, and something to set it up | Ubuntu 24.04, prepared by [`cloud-init.yaml.tftpl`](../infra/terraform/modules/compute/cloud-init.yaml.tftpl): pinned Docker, a `deploy` account, no root or password sign-in, security updates |
| G5 | A deploy pipeline | [`deploy.yml`](../.github/workflows/deploy.yml), started by hand, and [`infra/deploy`](../infra/deploy) |
| G6 | Preparing a managed database | [`managed-database.sh`](../infra/deploy/managed-database.sh), run once |
| G7 | **Is TimescaleDB's community licence available on DigitalOcean?** | Unknown until a cluster exists. The script above checks, and stops if not (§4) |
| G8 | **An SMS provider** | **You decide** (§5). Drivers sign in by SMS code, so without one no driver can sign in |
| G9 | **Domain, DNS, certificate** | **You** |

## 2. Decisions for you

| Decision | Recommendation | Alternative |
|---|---|---|
| **Domain** | A domain you own, staging on four subdomains: `api.`, `app.` (console), `merchant.` and `track.staging.<domain>` | — (required) |
| **DNS + TLS for staging** | **DigitalOcean DNS + DigitalOcean-managed Let's Encrypt certificate**: issued and renewed automatically, nothing to rotate by hand | Cloudflare in front (docs/09 §4.1, the production design): then the certificate is a **Cloudflare Origin Certificate** uploaded to DigitalOcean as a custom certificate, with SSL mode "Full (strict)". Do this for production |
| **Staging size** | Keep the topology Terraform defines (2 app droplets, 2-node PostgreSQL and Valkey): it is what exercises failover and the cross-instance realtime fan-out | A lean variant (1 of each) roughly halves the cost but tests less; only for the field test, and Terraform says why it should not be the default |
| **SMS** (G8) | See §5 | — |

**Approximate monthly cost** of the topology as written (DigitalOcean list prices, verify on their pricing page before applying): 2 × `s-2vcpu-4gb` droplets ≈ $48, PostgreSQL `db-s-1vcpu-2gb` × 2 nodes ≈ $60, Valkey × 2 nodes ≈ $60, load balancer ≈ $12, Spaces ≈ $5. **≈ $185/month.** Destroying staging between test campaigns (`terraform destroy`) costs nothing but the rebuild time.

## 3. The plan, in order

### Phase 0 — accounts and prerequisites (you, about one hour)

1. DigitalOcean account; create an **API token** (read + write) and a **Spaces access key**. Keep both out of files: they go into GitHub as secrets (step 4) and into your shell as `TF_VAR_*` variables.
2. Create the Terraform **state bucket** `delivery-tfstate` in `fra1` by hand (the one manual resource; the state cannot describe its own bucket).
3. Point the domain's nameservers to DigitalOcean (if you take the recommendation), and upload your SSH public key to DigitalOcean.
4. Make the key releases sign in with: `ssh-keygen -t ed25519 -f delivery-deploy -C delivery-deploy`. Its public half goes into `deploy_ssh_public_keys` in `terraform.tfvars`.
5. Decide SMS (§5).

### Phase 1 — the code (done)

A release does this, on one droplet and then the other:

1. Opens SSH to the workflow's own address, and closes it again at the end whatever happened.
2. Writes the settings to `/etc/delivery/*.env` (readable by the `deploy` account only).
3. Runs the migrations (first droplet only), in a container of their own. No other container is given the schema owner's password.
4. Replaces one container at a time and waits until each is healthy. There are two API containers, so one always answers.
5. If a container does not become healthy, puts the previous release back and fails.

To return to an earlier version, run the workflow again on its tag. Migrations are not undone: each is written so that the previous release still works (docs/09 §6).

### Phase 2 — database first, and the licence probe (together, ~30 minutes)

1. `cd infra/terraform/environments/staging`, fill `terraform.tfvars` from the example (`certificate_name`, `allowed_origins`, `deploy_ssh_public_keys`), then `terraform init` and `terraform plan -target=module.network -target=module.database -out=tfplan`. **Review the plan**, then `terraform apply tfplan`.
2. From a machine the database firewall allows, with `psql` installed: `ADMIN_DATABASE_URL='<the doadmin URL, database "delivery">' bash infra/deploy/managed-database.sh`. It stops, and says so, if a user could bypass Row-Level Security or if TimescaleDB lacks the community licence (§4).

The first release runs the migrations.

### Phase 3 — everything else, HTTPS and the first release

1. Create the certificate: DigitalOcean → Networking → Certificates → Let's Encrypt, covering all four hostnames. Its name goes into `certificate_name`.
2. `terraform plan -out=tfplan` (full) → review → `terraform apply tfplan`. Note the `load_balancer_ip` output.
3. DNS: an A record for each of the four hostnames → the load balancer IP.
4. In GitHub: Settings → Environments → **staging** (for production, also require a reviewer). Each `*_ENV` secret is a whole settings file, one `NAME=value` per line, without quotes:

| Kind | Name | Holds |
|---|---|---|
| secret | `DO_TOKEN` | the DigitalOcean API token |
| secret | `DEPLOY_SSH_KEY` | the private half of the key from Phase 0 |
| secret | `API_ENV` | everything the API reads (`.env.example`), except `MIGRATION_DATABASE_URL`. `TRACKING_BASE_URL` is `https://<TRACK_HOST>`: recipients get it by SMS. Database and Valkey addresses come from `terraform output -raw <name>`; the keys from `pnpm --filter @delivery/api jwt:keygen` and `openssl rand -base64 32` |
| secret | `MIGRATE_ENV` | `MIGRATION_DATABASE_URL` only |
| secret | `WEB_ENV`, `MERCHANT_ENV`, `TRACK_ENV` | what `apps/<app>/src/lib/config.ts` reads. `API_BASE_URL` is `http://proxy:8080`: the sites reach the API inside the droplet, through the same proxy, so a release does not interrupt them |
| variable | `PROXY_ENV` | `API_HOST=…`, `WEB_HOST=…`, `MERCHANT_HOST=…`, `TRACK_HOST=…` |
| variable | `SSH_KNOWN_HOSTS` | the two droplets' host keys: `ssh-keyscan -t ed25519 <address>`, compared with the fingerprint each droplet prints on its console at first boot |

5. Run the **Deploy** workflow. Expect `https://api.staging.<domain>/ready` → 200.
6. Create each courier company. Only the `migrate` container may: the running services never hold the schema owner's password. On a droplet, as `deploy`:

   ```bash
   cd /opt/delivery
   export IMAGE_PREFIX=ghcr.io/<owner>/<repo> RELEASE=$(cat current-release)
   docker compose run --rm --no-deps \
     -e SEED_TENANT_NAME="Fast Delivery" -e SEED_TENANT_SLUG=fast-delivery \
     -e SEED_OWNER_EMAIL=owner@example.tn -e SEED_OWNER_NAME="..." \
     migrate node dist/scripts/seed.js
   ```

   It prints the owner's password once. The owner sets up two-step sign-in at the first login and adds everybody else from the console. The slug must match `WEB_TENANT_SLUG` and `MERCHANT_TENANT_SLUG`. Staging always has at least two couriers with colliding references (docs/09 §5).

### Phase 4 — the driver app points at staging

1. `npx eas-cli env:create --environment preview --name EXPO_PUBLIC_API_URL --value https://api.staging.<domain> --visibility plaintext`
2. `npx eas-cli build --profile field-test --platform android`
3. Install, sign in, and start the field test.

### Smoke checks after every deploy

`/ready` 200 through the load balancer · `http://` redirects to `https://` · a droplet's port 80 is **not** reachable from the internet (firewall) · the databases have no public endpoint · driver sign-in and one telemetry batch accepted · the cross-tenant isolation suite run against staging.

## 4. The TimescaleDB licence probe (G7)

Run on the new cluster as `doadmin`, before migrations:

```sql
CREATE EXTENSION IF NOT EXISTS timescaledb;
SHOW timescaledb.license;        -- 'timescale' (community) or 'apache'
-- Then, in a scratch schema:
CREATE TABLE probe (time timestamptz NOT NULL, v int);
SELECT create_hypertable('probe', 'time');
SELECT add_retention_policy('probe', INTERVAL '90 days');   -- the call migration 0018 makes
DROP TABLE probe;
```

- **It works** → continue with Phase 2 step 4.
- **It fails** (an Apache-only build) → migration 0018 cannot run on this cluster, and migrations are checksum-locked, so 0018 is not edited. Options, to decide then:
  1. **Self-managed TimescaleDB for telemetry only.** The API already keeps telemetry on its own connection (`TELEMETRY_DATABASE_URL`, a dedicated pool). This needs a migration-runner change so the hypertable lives on that database.
  2. **Timescale Cloud** for telemetry, same split as option 1, managed.
  3. **Self-host the whole database** on a droplet. Not recommended: it gives up managed backups, point-in-time recovery and failover (docs/09: "we do not operate PostgreSQL by hand at MVP").

## 5. SMS for driver sign-in (G8)

| Option | Effort | Notes |
|---|---|---|
| **A. Contract the Tunisian SMS aggregator now** (open item MVP-O1) | Configure `NOTIFICATION_SMS_PROVIDER=http` and `SMS_*`; sender-ID registration takes about 18 days | **Recommended**: it is on the critical path for production anyway, and the field test then exercises the real sign-in |
| B. An international provider for staging only | An adapter behind the existing `NotificationProvider` port | Works within days; costs more per SMS and may be filtered by Tunisian operators |
| C. Staging-only fixed codes for allow-listed test numbers | A small, config-gated change | Fastest, but it is a sign-in bypass. Only acceptable if the configuration **refuses to boot** with it in production, and the allow-list holds only the testers' numbers. Ask before building it |

## 6. Security posture (what this plan keeps true)

TLS terminates at the load balancer with an automatically renewed certificate; droplets accept HTTP from the load balancer only; databases are private and accept the app droplets only; three least-privilege database roles with RLS forced; secrets live in GitHub Environments and on the droplets in one 0600 file, never in the repository, images or Terraform files; Terraform state lives in a private bucket; SSH is closed except for the duration of a deploy; images are pinned by digest, scanned by Trivy, tagged by git SHA.
