#!/bin/sh
set -eu

# Authentication is delegated to Authelia. Caddy is the only process that can
# reach this container, because each user's network is internal and shared
# with Caddy alone. Refuse to start any other way.
if [ "${SLIDEPIX_AUTH:-}" != "proxy" ]; then
  echo "Refusing to start: this image only runs behind the authenticated Caddy proxy (set SLIDEPIX_AUTH=proxy)." >&2
  exit 1
fi

mkdir -p /home/workspace/decks

exec "${OPENVSCODE_SERVER_ROOT}/bin/openvscode-server" \
  --host 0.0.0.0 \
  --port 3000 \
  --server-base-path /slidepix-dev \
  --default-folder /home/workspace/decks \
  --extensions-dir /opt/slidepix/extensions \
  --without-connection-token \
  "$@"
