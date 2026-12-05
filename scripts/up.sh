#!/usr/bin/env bash
set -euo pipefail

export SESSION_SECRET="${SESSION_SECRET:-$(node -e 'process.stdout.write(require("node:crypto").randomBytes(48).toString("base64url"))')}"
docker compose up -d --build --wait
