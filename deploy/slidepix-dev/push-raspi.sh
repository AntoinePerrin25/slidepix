#!/bin/bash
# Copies this directory to antoinep@raspi and rebuilds the running deployment.
# Secrets, the account database, and per-user routing stay on the Pi.
set -euo pipefail

cd "$(dirname "$0")"
root="$(cd ../.. && pwd)"

host="${SLIDEPIX_HOST:-antoinep@raspi}"
remote_dir="${SLIDEPIX_DEST:-slidepix-dev}"

version="$(node -p "require('${root}/packages/extension/package.json').version")"
vsix="${root}/packages/extension/slidepix-deck-linux-arm64-${version}.vsix"
if [[ ! -f "${vsix}" ]]; then
  echo "Missing ${vsix}." >&2
  echo "Build it with: pnpm package:all" >&2
  exit 1
fi
cp "${vsix}" slidepix-linux-arm64.vsix

echo "Syncing to ${host}:${remote_dir}/"
rsync -az --delete \
  --exclude 'authelia/secrets/' \
  --exclude 'authelia/data/' \
  --exclude 'authelia/configuration.yml' \
  --exclude 'authelia/users_database.yml' \
  --exclude 'users' \
  --exclude '.env' \
  --exclude 'docker-compose.users.yml' \
  --exclude 'caddy/users.caddy' \
  --exclude 'connection-token' \
  --exclude 'decks/' \
  ./ "${host}:${remote_dir}/"

if [[ "${remote_dir}" == /* ]]; then
  remote_path="${remote_dir}"
else
  remote_path="~/${remote_dir}"
fi

# A tty is required so sudo in apply-apache.sh can ask for a password.
ssh -t "${host}" "bash -lc $(printf '%q' "
set -euo pipefail
cd ${remote_path}
chmod 755 ./*.sh
./init-secrets.sh
if grep -q 'example.org' authelia/configuration.yml; then
  echo 'Replace example.org in ${remote_path}/authelia/configuration.yml, then run this script again.' >&2
  exit 1
fi
if [[ -f users ]]; then
  ./generate.sh
fi
docker compose --profile build build
docker compose up -d --remove-orphans
sudo ./apply-apache.sh
docker compose ps
")"
