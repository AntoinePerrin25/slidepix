#!/bin/bash
# Deletes the enrolled TOTP device and WebAuthn credentials of one user, for
# example after a lost phone. The next login starts enrollment again.
# Usage: ./reset-2fa.sh <name>
set -euo pipefail

cd "$(dirname "$0")"
source ./users-lib.sh

name="${1:-}"
if [[ -z "${name}" ]]; then
  echo "Usage: ./reset-2fa.sh <name>" >&2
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

config=(--config /config/configuration.yml)
docker compose exec -T authelia authelia storage user totp delete "${name}" "${config[@]}"
docker compose exec -T authelia authelia storage user webauthn delete "${name}" --all "${config[@]}"
echo "Second factor reset for ${name}. The next login asks to register a new device."
