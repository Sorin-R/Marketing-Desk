#!/bin/sh
# Starts Marketing Desk on Mac or Linux.
set -e
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1 || ! node -e 'process.exit(+process.versions.node.split(".")[0] >= 24 ? 0 : 1)'; then
  echo "Marketing Desk needs Node.js 24 or newer. Install the LTS version from https://nodejs.org and try again."
  exit 1
fi
node scripts/prepare.ts
OPEN_BROWSER="${OPEN_BROWSER:-1}" exec node src/server/main.ts
