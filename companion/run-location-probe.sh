#!/usr/bin/env bash
set -euo pipefail
set +x
cd -- "$(dirname -- "$0")"
node worker-location-probe.cjs --self-test
(
  read -r -p "Target username (without @): " handle
  read -r -p "Target numeric account ID: " account_id
  read -rs -p "Session auth_token: " auth
  printf "\n"
  read -rs -p "Session ct0: " csrf
  printf "\n"
  printf "%s\n" "$handle" "$account_id" "$auth" "$csrf" |
    node worker-location-probe.cjs --live --template location-request-template.example.json
)
