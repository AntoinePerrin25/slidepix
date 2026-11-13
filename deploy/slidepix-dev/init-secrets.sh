#!/bin/bash
# Creates the Authelia secrets and the first configuration files.
# Existing secrets are never overwritten: rotating the storage encryption key
# would make every enrolled TOTP device unreadable.
set -euo pipefail

cd "$(dirname "$0")"

if [[ "$(id -u)" -eq 0 ]]; then
  echo "Run init-secrets.sh as the account that owns the deployment, without sudo." >&2
  exit 1
fi

umask 077

mkdir -p authelia/secrets authelia/data

for name in jwt session storage; do
  file="authelia/secrets/${name}"
  if [[ -s "${file}" ]]; then
    echo "Keeping existing ${file}"
  else
    openssl rand -hex 64 > "${file}"
    echo "Created ${file}"
  fi
done

if [[ ! -f authelia/configuration.yml ]]; then
  cp authelia/configuration.yml.example authelia/configuration.yml
  echo "Created authelia/configuration.yml from the example"
fi

if [[ ! -f authelia/users_database.yml ]]; then
  printf 'users: {}\n' > authelia/users_database.yml
  echo "Created authelia/users_database.yml"
fi

echo "Edit authelia/configuration.yml: replace example.org with your domain."
