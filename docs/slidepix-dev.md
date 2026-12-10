# SlidePix in the browser

This deployment runs one OpenVSCode Server per user on an Ubuntu Raspberry Pi
and publishes them at `/slidepix-dev`. Each person signs in with a password and
a mandatory second factor (a TOTP code or a WebAuthn key), then reaches only
their own editor, with their own files, Git, and terminal.

```text
browser ── Apache (TLS, existing vhost) ── Caddy (127.0.0.1:3010)
                                            ├── /slidepixauth ── Authelia
                                            └── /slidepix-dev  ── openvscode-<user>
```

Caddy asks Authelia before every request and routes on the `Remote-User` header
Authelia returns. The URL is identical for everyone, so changing it cannot
select another environment. Each editor container shares a private network with
Caddy only, has a read-only root filesystem, no capabilities, resource limits,
and no access to the host. The workbench provides the file explorer, Git, and
the terminal, and SlidePix is installed from the `linux-arm64` VSIX.

The image is `gitpod/openvscode-server:1.105.1`, which satisfies the extension
engine `vscode: ^1.99.0` and already includes Git. Use a 64-bit Ubuntu image
(arm64). A Pi with 4 GB of RAM is the practical minimum and serves about three
or four active users. The host needs Docker Compose 2.20 or newer and an
existing HTTPS virtual host for the domain.

## Build the VSIX

On a machine with the SlidePix toolchain from [install.md](install.md):

```sh
pnpm package:all
```

[package-all.mjs](../packages/extension/scripts/package-all.mjs) writes one
VSIX per target. Copy the arm64 file next to the Docker build:

```sh
cp packages/extension/slidepix-deck-linux-arm64-0.3.0.vsix \
  deploy/slidepix-dev/slidepix-linux-arm64.vsix
```

The version in the filename follows `packages/extension/package.json`. The
packaged name is `slidepix-deck-linux-arm64-<version>.vsix`. The Docker build
expects the stable name `slidepix-linux-arm64.vsix`. That file is gitignored.

## First deployment

Copy `deploy/slidepix-dev/` to the Pi, including the VSIX. From that directory:

```sh
./init-secrets.sh
```

Edit `authelia/configuration.yml` and replace every `example.org` with the
public domain. Then build the image, create the first account, and start:

```sh
docker compose --profile build build
./add-user.sh alice alice@example.org
sudo ./apply-apache.sh
```

`add-user.sh` asks for the password, stores an argon2 digest, and starts the
user's container. Compose publishes Caddy only on `127.0.0.1:3010`.

## Update the Pi

From a machine that can reach `antoinep@raspi` over SSH, after
`pnpm package:all`:

```sh
deploy/slidepix-dev/push-raspi.sh
```

The script copies the arm64 VSIX, syncs `deploy/slidepix-dev/` to
`~/slidepix-dev` on the Pi, then builds the image, restarts Compose, and
reloads Apache. It leaves `authelia/secrets/`, `authelia/data/`,
`authelia/configuration.yml`, `authelia/users_database.yml`, and `users`
untouched. The first run stops after creating the Authelia files when
`example.org` is still in the configuration. `SLIDEPIX_HOST` and
`SLIDEPIX_DEST` override the SSH target and the remote directory.

For nginx instead of Apache, add
[nginx-slidepix-dev.conf](../deploy/slidepix-dev/nginx-slidepix-dev.conf) to
the existing TLS server. Both proxies must forward `/slidepix-dev` and
`/slidepixauth` unchanged and must send `X-Forwarded-Proto: https` with the
original `Host`. Authelia rebuilds the requested URL from those headers.

`ProxyPreserveHost On` in the Apache block applies to the whole virtual host.
If another `ProxyPass` in that host depends on a rewritten `Host`, move the
SlidePix block into its own `<Location>`.

## Second factor

The access policy is `two_factor`: a password alone never opens an editor.

1. The user opens `https://<domain>/slidepix-dev/` and enters the password.
2. Authelia asks them to register a device and writes an
   identity-verification code to a file. Read it and hand it to the user:

   ```sh
   docker compose exec authelia tail -n 20 /config/data/notification.txt
   ```

3. The user scans the QR code with a TOTP application (Google Authenticator,
   Aegis, 1Password) or registers a WebAuthn key.

`./add-user.sh --totp <name> <email>` instead prints an `otpauth://` URI during
account creation, which `qrencode -t ansiutf8` renders as a QR code. Give it to
the user through a private channel.

After a lost phone, `./reset-2fa.sh <name>` deletes the enrolled devices. The
next login starts enrollment again.

To email verification codes instead of writing them to a file, replace the
`notifier` block in `authelia/configuration.yml` with the commented SMTP block
and attach the `authelia` service to the `edge` network so it can reach the
mail server.

## Accounts

[users.example](../deploy/slidepix-dev/users.example) documents the `users`
file: one `<name>` per line, or `<name> net` to grant outbound network access.
`add-user.sh` appends to it and regenerates the deployment.

```sh
./add-user.sh bob bob@example.org
./remove-user.sh bob            # keeps the home volume
./remove-user.sh bob --purge    # asks for the volume name, then deletes it
```

`remove-user.sh` also deletes the enrolled second factor, regenerates the
routing, and stops the container. A volume survives until `--purge`, so an
account can be recreated with its files intact.

## Network access

By default a container has no route beyond Caddy, so `git push`, extension
downloads, and live collaboration cannot leave it. Add `net` to the user's line
in `users`, then run:

```sh
./generate.sh
docker compose up -d --remove-orphans
```

## Migrating the previous shared folder

The earlier single-container deployment stored decks in `./decks`. Copy them
into one user's volume:

```sh
docker run --rm \
  -v slidepix-dev_home-alice:/home/workspace \
  -v "$PWD/decks:/src:ro" \
  alpine cp -a /src/. /home/workspace/decks/
docker run --rm -v slidepix-dev_home-alice:/home/workspace alpine \
  chown -R 1000:1000 /home/workspace/decks
```

## Backups

Back up the named `home-*` volumes and the whole `authelia/` directory. The
`authelia/secrets/` files decrypt the second-factor data in
`authelia/data/db.sqlite3`; a backup of the database without those secrets
cannot restore enrolled devices.

## Host hardening

Two settings on the Docker daemon reduce what a container escape could reach:

- `userns-remap` in `/etc/docker/daemon.json`, or rootless Docker, so the
  container's uid 1000 is not uid 1000 on the host;
- a `DOCKER-USER` firewall rule that drops traffic from the `egress-*`
  networks toward the LAN, leaving only the intended outbound access.

## Check the page

1. `curl -I https://<domain>/slidepix-dev/` answers with a redirect to
   `/slidepixauth/`.
2. After the password and the second factor, the Explorer shows
   `/home/workspace/decks`.
3. Source Control is available. Initialize or clone a Git repository inside
   `decks` before expecting a branch and changes.
4. Open or create a `*.slidepix.json` file. It opens in the SlidePix editor.

**Present** and **Presenter** still bind to `127.0.0.1` inside the container.
A browser on another computer cannot open that audience URL. Use **Export Web**
for a page you can share.

## Limits

- The terminal is a shell inside that user's container only. It has no
  capabilities, no write access outside the home volume and `/tmp`, and no
  Docker socket.
- A session expires after 2 hours of inactivity or 12 hours overall, and the
  editor page then has to be reloaded.
- Five failed attempts within 2 minutes ban the account for 15 minutes.
- An Authelia account that has no line in `users` receives a 403.
- See [architecture.md](../architecture.md) and the
  [extension module](modules/extension.md).
