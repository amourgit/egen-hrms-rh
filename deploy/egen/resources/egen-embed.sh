#!/bin/sh
# Writes the nginx security headers, and lets the EGEN Core embed Frappe HR in an iframe. Runs at container start,
# from nginx-entrypoint.sh, before the nginx configuration is rendered.
#
#   EGEN_FRAME_ANCESTORS  Shell origin(s) allowed to frame the app (space or comma separated). https, or http on
#                         localhost or on the plain-http domains below. Unset: nothing is published and Frappe HR
#                         refuses to be framed (X-Frame-Options).
#   EGEN_PUBLIC_URL       Public URL of this app (same rule): published in /egen-config.json.
#   EGEN_APP_VERSION      Version written in that declaration (default 1.0.0).
#   EGEN_PLAIN_HTTP_DOMAINS  Domains (and their subdomains) where plain http is accepted, space or comma separated.
#                         Default: egen.com, the platform's own domain (http://egen.com, http://rh.egen.com, ...).
#
# The desk sends no anti-framing header itself: it is nginx that does (X-Frame-Options: SAMEORIGIN). With embedding on,
# the edge replaces it by `Content-Security-Policy: frame-ancestors 'self' <origins>`.
# Paths are overridable so the script can be tested outside a container.
set -eu

OUT_DIR="${EGEN_OUT_DIR:-/usr/share/nginx/egen}"
HEADERS="${EGEN_HEADERS_SNIPPET:-/etc/nginx/snippets/security_headers.conf}"
TEMPLATE="${EGEN_CONFIG_TEMPLATE:-/usr/share/egen/egen-config.json.template}"

log() { echo "egen-embed: $*"; }

# An origin and nothing else: scheme, host, optional port; no credentials, no path. https always; http only on
# localhost and on the plain-http domains (the domain itself or any subdomain of it).
is_origin() {
  printf '%s' "$1" | grep -Eq '^https?://(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(:[0-9]+)?$' || return 1
  case "$1" in
    https://*) return 0 ;;
  esac
  host="${1#http://}"
  case "$host" in
    \[*) host="${host%%]*}]" ;;
    *) host="${host%%:*}" ;;
  esac
  case "$host" in
    localhost|127.0.0.1|'[::1]') return 0 ;;
  esac
  for domain in $(printf '%s' "${EGEN_PLAIN_HTTP_DOMAINS:-egen.com}" | tr ',' ' '); do
    case "$host" in
      "$domain"|*."$domain") return 0 ;;
    esac
  done
  return 1
}

origins=""
json_origins=""
for item in $(printf '%s' "${EGEN_FRAME_ANCESTORS:-}" | tr ',' ' '); do
  if is_origin "$item"; then
    origins="${origins:+$origins }$item"
    json_origins="${json_origins:+$json_origins,}\"$item\""
  else
    log "ignoring invalid origin in EGEN_FRAME_ANCESTORS: $item"
  fi
done

# Same headers as frappe_docker, except the framing one.
{
  if [ -n "$origins" ]; then
    printf 'add_header Content-Security-Policy "frame-ancestors '"'"'self'"'"' %s" always;\n' "$origins"
  else
    printf 'add_header X-Frame-Options "SAMEORIGIN" always;\n'
  fi
  printf 'add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;\n'
  printf 'add_header X-Content-Type-Options nosniff always;\n'
  printf 'add_header X-XSS-Protection "1; mode=block" always;\n'
  printf 'add_header Referrer-Policy "same-origin, strict-origin-when-cross-origin" always;\n'
} > "$HEADERS"

mkdir -p "$OUT_DIR"
rm -f "$OUT_DIR/egen-host-origins.json" "$OUT_DIR/egen-config.json"

if [ -z "$origins" ]; then
  [ -z "${EGEN_FRAME_ANCESTORS:-}" ] || log "EGEN_FRAME_ANCESTORS has no valid origin: Frappe HR stays unframable"
  exit 0
fi

printf '{"hostOrigins":[%s]}\n' "$json_origins" > "$OUT_DIR/egen-host-origins.json"
log "framing allowed for: $origins"

if [ -n "${EGEN_PUBLIC_URL:-}" ]; then
  public_url="${EGEN_PUBLIC_URL%/}"
  if is_origin "$public_url"; then
    sed "s|@EGEN_PUBLIC_URL@|$public_url|; s|@EGEN_APP_VERSION@|${EGEN_APP_VERSION:-1.0.0}|" "$TEMPLATE" > "$OUT_DIR/egen-config.json"
    log "declaration published at $public_url/egen-config.json"
  else
    log "EGEN_PUBLIC_URL is not a valid origin: /egen-config.json not published"
  fi
else
  log "EGEN_PUBLIC_URL unset: /egen-config.json not published"
fi
