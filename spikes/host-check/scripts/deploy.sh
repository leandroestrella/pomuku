#!/bin/sh
# Uploads the bundled app and the static page over ftps, then restarts the app
# by touching tmp/restart.txt, the way pomuku's backend will be deployed.
# Run `npm run deploy` (which builds first); settings come from .env.local.
# `--restart-only` just touches tmp/restart.txt (used to time cold starts).
set -eu

cd "$(dirname "$0")/.."

if [ ! -f .env.local ]; then
  echo "missing .env.local: copy .env.example and fill it in" >&2
  exit 1
fi
set -a
. ./.env.local
set +a

: "${FTP_HOST:?set FTP_HOST in .env.local}"
: "${FTP_USER:?set FTP_USER in .env.local}"
: "${FTP_PASSWORD:?set FTP_PASSWORD in .env.local}"
: "${REMOTE_APP_DIR:?set REMOTE_APP_DIR in .env.local}"
: "${REMOTE_DOCROOT:?set REMOTE_DOCROOT in .env.local}"

insecure=""
[ "${FTP_INSECURE:-0}" = "1" ] && insecure="--insecure"

# The credentials go to curl as a config file on stdin rather than as
# arguments, so they never show up in the process list.
escape() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
credentials=$(printf 'user = "%s:%s"\n' "$(escape "$FTP_USER")" "$(escape "$FTP_PASSWORD")")

put() {
  echo "  $1 -> $2"
  printf '%s\n' "$credentials" |
    curl --silent --show-error --fail --ssl-reqd --ftp-create-dirs $insecure \
      --config - --upload-file "$1" "ftp://$FTP_HOST/$2"
}

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
: >"$tmp/restart.txt"

if [ "${1:-}" = "--restart-only" ]; then
  put "$tmp/restart.txt" "$REMOTE_APP_DIR/tmp/restart.txt"
  exit 0
fi

echo "uploading to $FTP_HOST"
put dist/app.js "$REMOTE_APP_DIR/app.js"
put dist/package.json "$REMOTE_APP_DIR/package.json"
put static/index.html "$REMOTE_DOCROOT/index.html"
put static/probe.txt "$REMOTE_DOCROOT/probe.txt"
put "$tmp/restart.txt" "$REMOTE_APP_DIR/tmp/restart.txt"
echo "done: the app restarts on its next request"
