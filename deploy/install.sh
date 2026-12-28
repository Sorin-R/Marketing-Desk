#!/bin/sh
# Installs Marketing Desk on a Linux server, or updates it. Your data is kept.
# Run it in the folder of the app:  sudo sh deploy/install.sh
set -eu
cd "$(dirname "$0")/.."

say() { printf '\n%s\n' "$1"; }
stop() { printf '\n%s\n' "$1" >&2; exit 1; }
ask() { printf '\n%s ' "$1"; read -r answer || stop "Nobody answered, so nothing was changed."; }

[ "$(uname -s)" = Linux ] || stop "This is for a Linux server."
[ "$(id -u)" = 0 ] || stop "Please start it with:  sudo sh deploy/install.sh"

# 1. Docker, a free program that runs the app separately from the rest of the server.
if ! docker compose version >/dev/null 2>&1; then
  command -v apt-get >/dev/null || stop "Please install Docker first: https://docs.docker.com/engine/install/"
  ask "The app needs Docker, which is free. Install it now from the packages of your server's system? (yes/no)"
  case "$answer" in y | Y | yes | Yes | YES) ;; *) stop "Nothing was changed." ;; esac
  apt-get update -q
  # Older systems do not have these packages under these names.
  apt-get install -y -q docker.io docker-compose-v2 docker-buildx || stop "Please install Docker by hand, then start this again: https://docs.docker.com/engine/install/"
fi
docker info >/dev/null 2>&1 || stop "Docker is installed but does not run. Try:  systemctl start docker"

# 2. The address.
if [ -f .env ]; then
  domain=$(sed -n 's/^DOMAIN=//p' .env | head -n 1)
  say "Updating Marketing Desk at $domain. The address is in the file .env."
else
  ask "Address for the app, for example desk.your-website.com:"
  domain=$(printf '%s' "$answer" | tr 'A-Z' 'a-z' | sed -e 's#^https\{0,1\}://##' -e 's#/.*$##' -e 's/[[:space:]]//g')
  printf '%s' "$domain" | grep -Eq '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]+$' || stop "\"$domain\" is not a web address. Nothing was changed."
  points=$(getent ahostsv4 "$domain" | awk '{ print $1; exit }') || true
  [ -n "$points" ] || stop "$domain does not lead anywhere yet. Where you bought the address, add an A record with the number of this server. It can take an hour until everybody knows it. Then start this again."
  case " $(hostname -I) " in
    *" $points "*) ;;
    *) ask "$domain leads to $points, but this server says it is $(hostname -I | awk '{ print $1 }'). Go on anyway? (yes/no)"
       case "$answer" in y | Y | yes | Yes | YES) ;; *) stop "Nothing was changed." ;; esac ;;
  esac
  if command -v ss >/dev/null && ss -ltnH '( sport = :80 or sport = :443 )' | grep -q .; then
    stop "Another program on this server already answers for websites (port 80 or 443). Use an empty server, or see the README for running the app behind it."
  fi
  umask 077
  printf 'DOMAIN=%s\nCOMPOSE_PROFILES=https\n' "$domain" > .env
fi

# 3. The button "Update and restart" in the app. The app itself may change nothing on this server. It only leaves a question in a folder,
# and this server then runs deploy/update.sh, which brings the newest version from the page of the project.
mkdir -p updates/ask updates/said
chown 1000:1000 updates/ask
chmod 755 updates updates/ask updates/said
rm -rf updates/ask/request updates/said/ready
# In a copy made with Git, the button and "git pull" would get in each other's way.
if [ -d /run/systemd/system ] && [ ! -e .git ] && command -v curl >/dev/null; then
  cat > /etc/systemd/system/marketing-desk-update.service <<UNIT
[Unit]
Description=Update Marketing Desk
After=docker.service

[Service]
Type=oneshot
Environment=HOME=/root
ExecStart=/bin/sh "$PWD/deploy/update.sh" "$PWD"
UNIT
  cat > /etc/systemd/system/marketing-desk-update.path <<UNIT
[Unit]
Description=Wait for the button "Update and restart" of Marketing Desk

[Path]
PathExists=$PWD/updates/ask/request

[Install]
WantedBy=multi-user.target
UNIT
  chmod 644 /etc/systemd/system/marketing-desk-update.service /etc/systemd/system/marketing-desk-update.path
  if systemctl daemon-reload && systemctl enable --now marketing-desk-update.path; then
    : > updates/said/ready
    chmod 644 updates/said/ready
  fi
fi

# 4. Build and start.
memory=$(awk '/^(MemTotal|SwapTotal):/ { sum += $2 } END { print int(sum / 1024) }' /proc/meminfo)
[ "$memory" -ge 1500 ] || say "This server has only $memory MB of memory. If the next step stops, choose one with 2 GB."
say "Building the app. This takes a few minutes the first time."
docker compose up -d --build

say "Waiting for the app to start."
tries=0
until docker compose exec -T app wget -qO- http://127.0.0.1:4600/api/health >/dev/null 2>&1; do
  tries=$((tries + 1))
  [ "$tries" -lt 60 ] || stop "The app did not start. This shows why:  docker compose logs app"
  sleep 2
done

code=$(docker compose exec -T app cat /data/setup-code.txt 2>/dev/null | tr -d '[:space:]') || true
if [ -n "$code" ]; then
  say "Ready. Open https://$domain and create your login."
  say "Setup code:  $code"
else
  say "Ready. Your data and your login are the same as before: https://$domain"
fi
