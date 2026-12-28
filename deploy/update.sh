#!/bin/sh
# Brings the newest version when the owner presses "Update and restart" in the app. It runs on the server itself, beside the app.
# deploy/install.sh sets it up. The app can only ask: what is installed, and from where, is decided here.
set -u
SOURCE=https://github.com/Sorin-R/Marketing-Desk
NEEDED_KB=${NEEDED_KB:-1500000}

get() { curl -fsSL --proto '=https' --retry 2 --connect-timeout 20 --max-time 900 "$@"; }
# The words here contain no quotes, so this is always a correct file.
write() { printf '%s\n' "$1" > "$said/status.new" && chmod 644 "$said/status.new" && mv -f "$said/status.new" "$said/status.json"; }
tell() { echo "$1"; write "{\"stage\":\"$1\",\"at\":$(date +%s)}"; }
finish() { finished=1; echo "$2"; write "{\"ok\":$1,\"from\":\"$now\",\"to\":\"$to\",\"said\":\"$2\",\"at\":$(date +%s)}"; }
give_up() { finish false "$1"; rm -rf .next; exit 1; }
answers() {
  tries=0
  while [ "$tries" -lt "${TRIES:-90}" ]; do
    docker compose exec -T app wget -qO- http://127.0.0.1:4600/api/health >/dev/null 2>&1 && return 0
    tries=$((tries + 1))
    sleep "${WAIT:-2}"
  done
  return 1
}
# Runs in the old program, without internet, and sees only the data.
in_data() { docker run --rm --network none -v "$data:/data" --entrypoint sh marketing-desk-app:before -c "$1"; }
KEEP='cd /data && rm -rf before-update && mkdir before-update && find . -path ./before-update -prune -o \( -name "*.db" -o -name "*.db-wal" \) -print | while read -r f; do mkdir -p "before-update/$(dirname "$f")" && cp "$f" "before-update/$f" || exit 1; done'
RETURN='cd /data/before-update && find . -name "*.db" -print | while read -r f; do rm -f "/data/$f-wal" "/data/$f-shm" && cp "$f" "/data/$f" || exit 1; [ ! -e "$f-wal" ] || cp "$f-wal" "/data/$f-wal" || exit 1; done'

main() {
  cd "$1" || exit 1
  app=$PWD
  said=$app/updates/said
  now=$(sed -n 's/^export const APP_VERSION = "\([0-9.]*\)";.*$/\1/p' src/shared/app.ts)
  to=
  finished=
  # First of all, so that one press is one update.
  rm -rf "$app/updates/ask/request"
  trap '[ -n "$finished" ] || finish false "The update stopped in the middle. Update the server by hand once."' EXIT
  trap 'exit 1' INT TERM

  tell "Looking for the newest version"
  to=$(get -I -o /dev/null -w '%{url_effective}' "$SOURCE/releases/latest" | sed -n 's#^.*/tag/v\([0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)$#\1#p')
  [ -n "$to" ] || give_up "GitHub did not say which version is the newest. Nothing was changed. Try again later."
  [ "$to" != "$now" ] && [ "$(printf '%s\n%s\n' "$now" "$to" | sort -V | tail -n 1)" = "$to" ] || give_up "You have the newest version already."
  free=$(df -Pk "$app" | awk 'NR == 2 { print $4 }')
  [ "${free:-0}" -ge "$NEEDED_KB" ] || give_up "The disk of the server is too full. The update needs about 1.5 GB. Nothing was changed."

  tell "Getting version $to"
  file=marketing-desk-$to-server.tar.gz
  rm -rf .next .before
  mkdir -p .next/app
  get -o ".next/$file" "$SOURCE/releases/download/v$to/$file" && get -o .next/sums "$SOURCE/releases/download/v$to/SHA256SUMS.txt" || give_up "GitHub did not hand out the new version. Nothing was changed. Try again later."
  (cd .next && grep "[ *]$file\$" sums | sha256sum -c >/dev/null 2>&1) || give_up "The new version did not arrive in one piece, so it was not taken. Nothing was changed."
  tar xzf ".next/$file" -C .next/app --strip-components=1 --no-same-owner && grep -q "APP_VERSION = \"$to\"" .next/app/src/shared/app.ts || give_up "The new version looks different from what was expected, so it was not taken. Nothing was changed."
  (umask 077 && cp .env .next/app/.env) || give_up "The settings of the app could not be read. Nothing was changed."

  tell "Building version $to. The app keeps working meanwhile"
  container=$(docker compose ps -q app)
  image=$(docker inspect -f '{{.Image}}' "$container")
  data=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$container")
  [ -n "$image" ] && [ -n "$data" ] && docker tag "$image" marketing-desk-app:before || give_up "The running app was not found. Nothing was changed."
  if ! (cd .next/app && docker compose build app); then
    docker tag marketing-desk-app:before marketing-desk-app:latest
    give_up "The new version could not be built on this server. The old one keeps running."
  fi
  rm .next/app/.env

  tell "Starting version $to"
  docker compose stop app
  if ! in_data "$KEEP"; then
    docker tag marketing-desk-app:before marketing-desk-app:latest
    docker compose up -d --no-build
    give_up "Your data could not be copied first, so nothing was changed. Is the disk full?"
  fi
  cmp -s deploy/Caddyfile .next/app/deploy/Caddyfile && door=same || door=new
  mkdir .before
  ls -A .next/app > .next/list
  while read -r f; do
    [ ! -e "$f" ] || mv "$f" ".before/$f"
    mv ".next/app/$f" "$f"
  done < .next/list
  if docker compose up -d --no-build && answers; then
    [ "$door" = same ] || docker compose restart https
    finish true ""
    rm -rf .next .before
    # Old parts would fill a small disk. The program before this one stays until the next update.
    docker image prune -f --filter label=app=marketing-desk >/dev/null 2>&1
    docker builder prune -f >/dev/null 2>&1
    exit 0
  fi

  tell "The new version does not start. Going back to $now"
  docker compose logs --tail 40 app
  docker compose stop app
  while read -r f; do
    rm -rf "$f"
    [ ! -e ".before/$f" ] || mv ".before/$f" "$f"
  done < .next/list
  docker tag marketing-desk-app:before marketing-desk-app:latest
  in_data "$RETURN"
  docker compose up -d --no-build
  if answers; then
    finish false "The new version did not start, so the server went back to the old one. Your data is as it was before."
  else
    finish false "Neither the new nor the old version starts. Sign in to the server and run deploy/install.sh."
  fi
  rm -rf .next .before
  exit 1
}
# All of it is read before the first step, because this file is replaced on the way.
main "$@"; exit
