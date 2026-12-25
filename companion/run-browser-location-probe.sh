#!/usr/bin/env bash
set -euo pipefail
set +x
cd -- "$(dirname -- "$0")"
node worker-location-probe.cjs --self-test
(
  read -r -p "Target username (without @): " handle
  read -r -p "Target numeric account ID: " account_id
  read -rs -p "Successful request Authorization value: " application_auth
  printf '\n'
  read -rs -p "Successful request Cookie value: " request_cookie
  printf '\n'
  read -rs -p "Successful request x-csrf-token value: " csrf_header
  printf '\n'
  printf '%s\n' "$application_auth" "$request_cookie" "$csrf_header" |
    node worker-location-probe.cjs --check-browser-auth
  printf '%s\n' "$handle" "$account_id" "$application_auth" "$request_cookie" "$csrf_header" |
    node worker-location-probe.cjs --live --template location-request-template.example.json --browser-auth "$@"
)
