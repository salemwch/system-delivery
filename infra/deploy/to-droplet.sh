#!/usr/bin/env bash
# Sends the settings and the release files to one droplet, and releases there.
# Called by .github/workflows/deploy.yml, which holds the secrets.
#
#   to-droplet.sh <address> <release> [--migrate]
set -euo pipefail
DROPLET=${1:?}; RELEASE=${2:?}; MIGRATE=${3:-}
: "${IMAGE_PREFIX:?}" "${TOKEN:?}" "${GITHUB_ACTOR:?}"
HERE="$(cd "$(dirname "$0")" && pwd)"

remote() { ssh -o ConnectTimeout=15 -o StrictHostKeyChecking=yes "deploy@$DROPLET" "$@"; }

# Over standard input, so no secret shows up in a process list or a log. Written
# beside the old file, then swapped in: a dropped connection leaves no half file.
for name in api migrate web merchant track proxy; do
  variable="${name^^}_ENV"
  [ -n "${!variable:-}" ] || { echo "$variable is not set for this environment" >&2; exit 1; }
  printf '%s\n' "${!variable}" |
    remote "umask 077 && cat > /etc/delivery/$name.env.new && mv /etc/delivery/$name.env.new /etc/delivery/$name.env"
done

tar -C "$HERE" -cz compose.yml release.sh traefik | remote "tar -C /opt/delivery -xz"

# The token expires with this workflow run; it is not left on the machine either.
trap 'remote "docker logout ghcr.io" >/dev/null || true' EXIT
printf '%s' "$TOKEN" | remote "docker login ghcr.io --username '$GITHUB_ACTOR' --password-stdin" >/dev/null
remote "IMAGE_PREFIX='$IMAGE_PREFIX' bash /opt/delivery/release.sh '$RELEASE' $MIGRATE"
