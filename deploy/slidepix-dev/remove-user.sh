#!/bin/bash
# Removes an account and stops its environment. The home volume is kept unless
# --purge is given, which asks for a typed confirmation first.
# Usage: ./remove-user.sh <name> [--purge]
set -euo pipefail

cd "$(dirname "$0")"
source ./users-lib.sh

name="${1:-}"
purge="${2:-}"
if [[ -z "${name}" || (-n "${purge}" && "${purge}" != "--purge") ]]; then
  echo "Usage: ./remove-user.sh <name> [--purge]" >&2
  exit 1
fi
if ! valid_name "${name}"; then
  echo "Invalid name '${name}'." >&2
  exit 1
fi

require_authelia_files
if ! user_defined "${name}"; then
  echo "User '${name}' is not in authelia/users_database.yml." >&2
  exit 1
fi

if docker compose ps --status running --services 2>/dev/null | grep -qx authelia; then
  config=(--config /config/configuration.yml)
  docker compose exec -T authelia authelia storage user totp delete "${name}" "${config[@]}" || true
  docker compose exec -T authelia authelia storage user webauthn delete "${name}" --all "${config[@]}" || true
fi

edit_users_db "${name}" </dev/null
edit_users_file "${name}" remove
./generate.sh
docker compose up -d --remove-orphans

if [[ "${purge}" == "--purge" ]]; then
  volume="slidepix-dev_home-${name}"
  read -r -p "Type '${volume}' to delete it: " answer
  if [[ "${answer}" != "${volume}" ]]; then
    echo "Volume kept."
    exit 1
  fi
  docker volume rm "${volume}"
  echo "Deleted ${volume}"
fi

echo "Removed ${name}."
