#!/usr/bin/env bash
set -euo pipefail
base=/srv/jingyu-finclip
version=${FINCLIP_RELEASE_VERSION:?set FINCLIP_RELEASE_VERSION}
work="$base/releases/$version"
unit=/etc/systemd/system/jingyu-finclip.service
vhost=/etc/nginx/conf.d/jingyu-ip-https.conf
snip=/etc/nginx/jingyu-finclip.locations
limits=/etc/nginx/conf.d/jingyu-finclip-limits.conf
install -d -m 0755 "$work"
archive=${FINCLIP_ARCHIVE:-/tmp/景域随行-服务器部署包-$version.tar.gz}
tar -xzf "$archive" -C "$work"
test -f "$work/release/backend/server.cjs"
test -f "$work/public/experience.zip"
test -f "$work/public/android-download.html"
cd "$work/release/backend"
npm ci --ignore-scripts --omit=dev --no-audit --no-fund
umask 077
if [[ ! -e "$base/service.env" ]]; then
    {
        printf 'FINCLIP_ADMIN_TOKEN=%s\n' "$(openssl rand -hex 32)"
        printf '%s\n' 'NOTICE_RESEARCH_ENABLED=true'
    } > "$base/service.env"
fi
if grep -q '^TTS_PROVIDER_ORDER=' "$base/service.env"; then
    sed -i 's/^TTS_PROVIDER_ORDER=.*/TTS_PROVIDER_ORDER=siliconflow-tts,edge-tts/' "$base/service.env"
else
    printf '%s\n' 'TTS_PROVIDER_ORDER=siliconflow-tts,edge-tts' >> "$base/service.env"
fi
umask 022
cat > "$unit" <<EOF
[Unit]
Description=Jingyu FinClip review backend
After=network-online.target
Wants=network-online.target
[Service]
Type=simple
DynamicUser=yes
StateDirectory=jingyu-finclip
StateDirectoryMode=0700
WorkingDirectory=$work/release/backend
EnvironmentFile=$base/service.env
Environment=NODE_ENV=production FINCLIP_PORT=18967 FINCLIP_DATA_DIR=/var/lib/jingyu-finclip
ExecStart=/usr/bin/env node $work/release/backend/server.cjs
Restart=on-failure
RestartSec=3
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable jingyu-finclip.service
systemctl restart jingyu-finclip.service
for attempt in {1..20}; do
    health=$(curl -fsS http://127.0.0.1:18967/health 2>/dev/null || true)
    [[ "$health" == *'"service":"jingyu-scenic"'* ]] && break
    sleep 1
done
[[ "$health" == *'"service":"jingyu-scenic"'* ]]
printf '%s\n' "$health"
cat > "$limits" <<'EOF'
limit_req_zone $binary_remote_addr zone=jingyu_finclip_ip:10m rate=3r/s;
limit_req_zone $server_name zone=jingyu_finclip_total:1m rate=12r/s;
limit_conn_zone $binary_remote_addr zone=jingyu_finclip_connections:10m;
upstream jingyu_finclip_backend {
    server 127.0.0.1:18967;
    keepalive 16;
    keepalive_timeout 60s;
}
EOF
cat > "$snip" <<EOF
location = /finclip { return 302 /finclip/; }
location = /finclip/ { rewrite ^ /finclip/index.html last; }
location = /finclip/index.html { alias $work/public/index.html; default_type text/html; add_header X-Content-Type-Options nosniff; }
location = /finclip/experience.zip { alias $work/public/experience.zip; default_type application/zip; add_header X-Content-Type-Options nosniff; add_header Content-Disposition 'attachment; filename="jingyu-scenic-companion.zip"'; }
location = /finclip/android { return 302 /finclip/android/; }
location = /finclip/android/ { return 302 /finclip/android/index.html; }
location = /finclip/android/index.html { alias $work/public/android-download.html; default_type text/html; add_header X-Content-Type-Options nosniff; }
EOF
if [[ -f "$work/public/jingyu-scenic-android.apk" ]]; then
    cat >> "$snip" <<EOF
location = /finclip/android/latest.apk { alias $work/public/jingyu-scenic-android.apk; default_type application/vnd.android.package-archive; add_header X-Content-Type-Options nosniff; add_header Content-Disposition 'attachment; filename="JingyuScenic-Android-Demo.apk"'; add_header Cache-Control 'no-cache, must-revalidate'; }
EOF
fi
cat >> "$snip" <<EOF
location ^~ /finclip-api/ { limit_req zone=jingyu_finclip_ip burst=24 nodelay; limit_req zone=jingyu_finclip_total burst=48 nodelay; limit_req_status 429; limit_conn jingyu_finclip_connections 10; limit_conn_status 429; client_max_body_size 12m; proxy_pass http://jingyu_finclip_backend/; proxy_set_header Host 127.0.0.1:18967; proxy_set_header Connection ""; proxy_http_version 1.1; proxy_buffering on; proxy_read_timeout 45s; gzip on; gzip_types application/json text/plain; }
EOF
python3 - "$vhost" <<'PY'
import pathlib, sys
p = pathlib.Path(sys.argv[1])
text = p.read_text()
anchor = "    location / {"
assert text.count(anchor) == 1
include = "    include /etc/nginx/jingyu-finclip.locations;\n"
if include not in text:
    text = text.replace(anchor, include + anchor, 1)
p.write_text(text)
PY
nginx -t
systemctl reload nginx
curl -fsS https://47.95.255.102/finclip-api/health
