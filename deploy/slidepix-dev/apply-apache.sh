#!/bin/bash
# Inserts, or replaces, the /slidepix-dev and /slidepix-auth proxy in the
# existing HTTPS virtual host, then reloads Apache.
set -euo pipefail

conf=/etc/apache2/sites-available/antoinep.conf
marker="    # slidepix-dev"
block=$(cat <<'EOF'
    # slidepix-dev
    ProxyPreserveHost On
    RequestHeader set X-Forwarded-Proto "https"
    ProxyPass        /slidepix-auth http://127.0.0.1:3010/slidepix-auth
    ProxyPassReverse /slidepix-auth http://127.0.0.1:3010/slidepix-auth
    ProxyPass        /slidepix-dev  http://127.0.0.1:3010/slidepix-dev upgrade=websocket
    ProxyPassReverse /slidepix-dev  http://127.0.0.1:3010/slidepix-dev
EOF
)

if [[ ! -f "$conf" ]]; then
  echo "Missing $conf" >&2
  exit 1
fi

a2enmod proxy proxy_http proxy_wstunnel headers >/dev/null

python3 - "$conf" "$marker" "$block" <<'PY'
import pathlib, sys
path, marker, block = sys.argv[1:]
file = pathlib.Path(path)
text = file.read_text()
anchor = "    ErrorLog ${APACHE_LOG_DIR}/error.log\n"

if marker in text:
    start = text.index(marker)
    # The inserted block is followed by a blank line; replace up to it.
    end = text.index("\n\n", start)
    text = text[:start] + block.strip("\n") + text[end:]
    action = "Replaced"
elif anchor in text:
    text = text.replace(anchor, block + "\n\n" + anchor, 1)
    action = "Inserted"
else:
    sys.exit(f"Could not find the marker or {anchor.strip()} in {path}")

file.write_text(text)
print(f"{action} the /slidepix-dev proxy in {path}")
PY

apache2ctl configtest
systemctl reload apache2
echo "Apache reloaded"
