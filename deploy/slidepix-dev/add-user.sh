#!/bin/bash
# Adds one SlidePix account: an Authelia user, a line in "users", and a
# regenerated environment. The password is read by this script and forwarded
# on the container's stdin, so it never appears in the process arguments.
# Usage: ./add-user.sh [--totp] <name> <email>
set -euo pipefail

cd "$(dirname "$0")"
source ./users-lib.sh

totp=0
if [[ "${1:-}" == "--totp" ]]; then
  totp=1
  shift
fi

name="${1:-}"
email="${2:-}"
if [[ -z "${name}" || -z "${email}" ]]; then
  echo "Usage: ./add-user.sh [--totp] <name> <email>" >&2
  exit 1
fi
if ! valid_name "${name}"; then
  echo "Invalid name '${name}' (expected ^[a-z][a-z0-9-]{0,31}$)." >&2
  exit 1
fi

require_authelia_files
if user_defined "${name}"; then
  echo "User '${name}' already exists in authelia/users_database.yml." >&2
  exit 1
fi

# Prompt here. Piping `docker run -it` hides the Authelia prompts and leaves
# the hash command waiting on a terminal it does not have.
read -r -s -p "Password: " password
echo
read -r -s -p "Confirm password: " confirm
echo
if [[ -z "${password}" || "${password}" != "${confirm}" ]]; then
  echo "Passwords do not match." >&2
  exit 1
fi
unset confirm

digest="$(printf '%s\n' "${password}" | docker run --rm -i authelia/authelia:4.39 \
  sh -c 'IFS= read -r password && authelia crypto hash generate argon2 --no-confirm --password "$password"' \
  | sed -n 's/^Digest: //p' | tr -d '\r')"
unset password
if [[ -z "${digest}" ]]; then
  echo "Authelia did not return a password digest." >&2
  exit 1
fi

edit_users_db "${name}" <<EOF
  ${name}:
    disabled: false
    displayname: '${name}'
    email: '${email}'
    password: '${digest}'
    groups:
      - slidepix
EOF

edit_users_file "${name}" add
./generate.sh
docker compose up -d --remove-orphans

if [[ "${totp}" -eq 1 ]]; then
  if ! docker compose exec -T authelia authelia storage user totp generate "${name}" \
      --config /config/configuration.yml | tee /dev/stderr | grep -q 'otpauth://'; then
    echo "No otpauth URI was printed. Enroll the second factor at the first login instead." >&2
    exit 1
  fi
  echo "Give the otpauth URI to ${name} through a private channel, or render it with: qrencode -t ansiutf8 '<uri>'"
else
  echo "At the first login Authelia asks ${name} to register a second factor."
  echo "Read the identity-verification code with:"
  echo "  docker compose exec authelia tail -n 20 /config/data/notification.txt"
fi
