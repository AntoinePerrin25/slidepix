#!/bin/bash
# Helpers shared by the account scripts. Sourced, not executed.

users_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ "$(id -u)" -eq 0 ]]; then
  echo "Run this script as the account that owns the deployment, without sudo." >&2
  exit 1
fi

# A username is also an Authelia username, a Compose service suffix, and a
# Caddy map key, so it stays strictly lowercase.
valid_name() {
  [[ "$1" =~ ^[a-z][a-z0-9-]{0,31}$ ]]
}

require_authelia_files() {
  local database="${users_dir}/authelia/users_database.yml"
  if [[ ! -f "${database}" ]]; then
    echo "Missing authelia/users_database.yml. Run ./init-secrets.sh first." >&2
    exit 1
  fi
  if [[ ! -r "${database}" || ! -w "${database}" || ! -w "${users_dir}/authelia" ]]; then
    echo "Cannot update ${database}: it is not writable by $(id -un)." >&2
    echo "On the Pi, give this account the deployment files:" >&2
    echo "  docker run --rm -v ${users_dir}:/work alpine chown -R $(id -u):$(id -g) /work/authelia" >&2
    exit 1
  fi
}

user_defined() {
  grep -q "^  ${1}:$" "${users_dir}/authelia/users_database.yml"
}

# Rewrites users_database.yml through the embedded Python. The script receives
# the username as argv and reads the replacement YAML block on stdin; an empty
# block deletes the user. "users: {}" is expanded to "users:" when adding the
# first account. The Python source is passed as an argument so a heredoc given
# to this function stays available on stdin.
edit_users_db() {
  local name="$1"
  python3 -c "${users_db_editor}" "${users_dir}/authelia/users_database.yml" "${name}"
}

users_db_editor='import pathlib, sys
import pathlib, sys
path, name = sys.argv[1], sys.argv[2]
block = sys.stdin.read()
if block and not block.endswith("\n"):
    block += "\n"
file = pathlib.Path(path)
text = file.read_text()
lines = text.splitlines(keepends=True)

start = next((i for i, line in enumerate(lines) if line == f"  {name}:\n"), None)
if start is None:
    if not block:
        sys.exit(0)
    if text.rstrip() == "users: {}":
        lines = ["users:\n"]
    elif not any(line.startswith("users:") for line in lines):
        sys.exit(f"{path}: expected a top-level 'users:' key")
    lines.append(block)
else:
    end = start + 1
    while end < len(lines) and not (lines[end].startswith("  ") and lines[end][2] != " "):
        end += 1
    lines[start:end] = [block] if block else []

tmp = path + ".tmp"
pathlib.Path(tmp).write_text("".join(lines))
pathlib.Path(tmp).replace(path)
'

# Drops or appends one line of the users file.
edit_users_file() {
  local name="$1" action="$2"
  python3 - "${users_dir}/users" "${name}" "${action}" <<'PY'
import pathlib, sys
path, name, action = sys.argv[1:]
file = pathlib.Path(path)
lines = file.read_text().splitlines(keepends=True) if file.exists() else []

def entry(line):
    return line.split("#", 1)[0].split()[:1] == [name]

kept = [line for line in lines if not entry(line)]
if action == "add" and not any(entry(line) for line in lines):
    if kept and not kept[-1].endswith("\n"):
        kept[-1] += "\n"
    kept.append(f"{name}\n")
file.write_text("".join(kept))
PY
}
