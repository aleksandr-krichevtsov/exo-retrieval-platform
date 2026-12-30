#!/bin/bash
# Checks web/nginx.conf as the web image uses it: render the template the way the nginx image does (the .envsh defaults,
# then envsubst over the defined variables), start a real nginx on a free port in front of a tiny fake gateway, and look at
# what arrives. Needs: nginx, envsubst (gettext), python3, curl. Run from anywhere:  bash web/scripts/test-nginx-template.sh
set -euo pipefail
WEB="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d)"
pids=()
cleanup() { for p in "${pids[@]:-}"; do kill "$p" 2>/dev/null || true; done; rm -rf "$T"; }
trap cleanup EXIT
ok=0; bad=0
expect() { if [ "$2" = "$3" ]; then ok=$((ok+1)); echo "PASS  $1"; else bad=$((bad+1)); echo "FAIL  $1 (expected '$2', got '$3')"; fi; }
free_port() { python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])'; }
# renders like the image: source the defaults, then envsubst with the list of defined variables (20-envsubst-on-templates.sh)
render() { # render <template> <out>
  ( . "$WEB/docker-entrypoint.d/16-exo-upstream.envsh"
    defined=$(awk 'END { for (n in ENVIRON) print "${" n "}" }' < /dev/null | tr '\n' ' ')
    envsubst "$defined" < "$1" > "$2" )
}

echo "== defaults (Docker Compose): the template renders to the old configuration"
render "$WEB/nginx.conf" "$T/default.conf"
expect "gateway upstream default" "1" "$(grep -c 'set \$gateway http://gateway:8080;' "$T/default.conf")"
expect "resolver is the first nameserver of resolv.conf (or 127.0.0.11)" "1" "$(grep -cE '^\s*resolver (\[?[0-9a-fA-F:.]+\]?) valid=10s ipv6=off;' "$T/default.conf")"
expect "no placeholder is left" "0" "$(grep -c '\${' "$T/default.conf")"
expect "nginx's own variables survive envsubst" "3" "$(grep -c 'proxy_set_header Host \$proxy_host;' "$T/default.conf")"
printf 'nameserver 127.0.0.11\noptions ndots:0\n' > "$T/resolv.conf"
expect "the Compose resolver is found" "127.0.0.11" "$(awk '$1 == "nameserver" { print $2; exit }' "$T/resolv.conf")"

echo "== real nginx in front of a fake gateway (Azure-like: upstream given by environment)"
GW=$(free_port); PORT=$(free_port)
mkdir -p "$T/gw" "$T/html/assets" "$T/logs"
cat > "$T/gw/gw.py" <<'PY'
import http.server, json, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = json.dumps({"path": self.path, "host": self.headers.get("Host"), "xfh": self.headers.get("X-Forwarded-Host"),
                           "xff": self.headers.get("X-Forwarded-For"), "xfp": self.headers.get("X-Forwarded-Proto"),
                           "ver": self.request_version}).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(body)))
        self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass
http.server.HTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
PY
python3 "$T/gw/gw.py" "$GW" & pids+=($!)
echo '<html>spa</html>' > "$T/html/index.html"; echo 'x' > "$T/html/assets/a.js"
chmod 755 "$T"; chmod -R a+rX "$T/html"   # the worker may run as another user than the one running this test
( export NGINX_RESOLVER=127.0.0.1 GATEWAY_UPSTREAM="http://127.0.0.1:$GW"; . "$WEB/docker-entrypoint.d/16-exo-upstream.envsh"
  defined=$(awk 'END { for (n in ENVIRON) print "${" n "}" }' < /dev/null | tr '\n' ' ')
  envsubst "$defined" < "$WEB/nginx.conf" > "$T/site.conf" )
sed -i -e "s#listen 8080;#listen 127.0.0.1:$PORT;#" -e "s#root /usr/share/nginx/html;#root $T/html;#" \
       -e "s#/var/log/nginx/access.log#$T/logs/access.log#" \
       -e "s#/etc/nginx/snippets/security-headers.conf#\"$WEB/security-headers.conf\"#g" "$T/site.conf"   # quoted: the path may contain a space
cat > "$T/nginx.conf" <<CONF
pid $T/nginx.pid;
error_log $T/logs/error.log;
events {}
http { access_log off; client_body_temp_path $T/b; proxy_temp_path $T/p; fastcgi_temp_path $T/f; uwsgi_temp_path $T/u; scgi_temp_path $T/s;
       include $T/site.conf; }
CONF
nginx -p "$T" -c "$T/nginx.conf" -t 2>"$T/t.out" && expect "nginx accepts the rendered configuration" ok ok || { cat "$T/t.out"; expect "nginx accepts the rendered configuration" ok failed; }
nginx -p "$T" -c "$T/nginx.conf" & sleep 1
pids+=("$(cat "$T/nginx.pid" 2>/dev/null || echo 0)")
base="http://127.0.0.1:$PORT"
expect "/healthz" "200" "$(curl -s -o /dev/null -w '%{http_code}' "$base/healthz")"
reply="$(curl -s -H 'Host: demo.example.org' -H 'X-Forwarded-For: 203.0.113.9' "$base/api/identity/me?x=1")"
field() { python3 -c 'import json,sys;print(json.loads(sys.argv[1]).get(sys.argv[2]))' "$reply" "$1"; }
expect "/api is forwarded with its path" "/api/identity/me?x=1" "$(field path)"
expect "upstream Host header is the gateway's own (Container Apps routes by it)" "127.0.0.1:$GW" "$(field host)"
expect "the public host travels in X-Forwarded-Host" "demo.example.org" "$(field xfh)"
expect "client address is appended to X-Forwarded-For" "203.0.113.9, 127.0.0.1" "$(field xff)"
expect "X-Forwarded-Proto" "http" "$(field xfp)"
expect "/api reaches the gateway over HTTP/1.1 (the Container Apps ingress answers HTTP/1.0 with 426)" "HTTP/1.1" "$(field ver)"
expect "single-page fallback" "<html>spa</html>" "$(curl -s "$base/some/route")"
expect "assets are cached for a year" "1" "$(curl -sI "$base/assets/a.js" | grep -ci 'cache-control: public, max-age=31536000, immutable')"
expect "security headers are sent" "1" "$(curl -sI "$base/" | grep -ci '^content-security-policy:')"
nginx -p "$T" -c "$T/nginx.conf" -s quit 2>/dev/null || true
sleep 0.2
json_log_ok="$(python3 -c '
import json, sys
try:
    lines = [l for l in open(sys.argv[1], encoding="utf-8").read().splitlines() if l.strip()]
    records = [json.loads(l) for l in lines]
    ok = (
        len(records) >= 4
        and all(r.get("service") == "web" and isinstance(r.get("status"), int) and r.get("method") for r in records)
        and any(r.get("uri") == "/api/identity/me?x=1" for r in records)
        and not any(r.get("uri") == "/healthz" for r in records)
    )
    print("ok" if ok else f"bad:{len(records)}")
except Exception as e:
    print(f"err:{e}")
' "$T/logs/access.log" 2>&1 || true)"
expect "web access logs are structured JSON and exclude /healthz" "ok" "$json_log_ok"
[ "$bad" -eq 0 ] || { echo "--- nginx error log:"; tail -5 "$T/logs/error.log"; }
echo; echo "Passed: $ok  Failed: $bad"; [ "$bad" -eq 0 ]
