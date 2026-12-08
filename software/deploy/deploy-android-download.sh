#!/usr/bin/env bash
set -euo pipefail

base=/srv/jingyu-finclip/releases
version=${1:?set a new download release version}
archive=${2:?set the server release archive path}
expected_sha256=${3:?set the Android APK SHA-256}
if [[ ! "$version" =~ ^[A-Za-z0-9._-]+$ || ! "$expected_sha256" =~ ^[a-fA-F0-9]{64}$ ]]; then
    echo 'Invalid release version or APK SHA-256' >&2
    exit 2
fi

work="$base/$version"
if [[ -e "$work" ]]; then
    echo "Release already exists: $work" >&2
    exit 2
fi
install -d -m 0755 "$work"
tar -xzf "$archive" -C "$work" public
public="$work/public"
apk="$public/jingyu-scenic-android.apk"
test -s "$public/index.html"
test -s "$public/android-download.html"
test -s "$public/experience.zip"
test -s "$apk"
find "$public" -type d -exec chmod 0755 {} +
find "$public" -type f -exec chmod 0644 {} +
actual_sha256=$(sha256sum "$apk" | cut -d ' ' -f 1)
[[ "$actual_sha256" == "${expected_sha256,,}" ]]

snippet=/etc/nginx/jingyu-finclip.locations
backup="$snippet.bak-$(date +%Y%m%d-%H%M%S)"
cp -a "$snippet" "$backup"
temporary="$snippet.new"
downloaded=$(mktemp)

restore_config() {
    status=$?
    if [[ $status -ne 0 && -f "$backup" ]]; then
        cp -a "$backup" "$snippet"
        nginx -t && systemctl reload nginx || true
    fi
    rm -f "$temporary" "$downloaded"
    exit "$status"
}
trap restore_config EXIT

cat > "$temporary" <<EOF
location = /finclip { return 302 /finclip/; }
location = /finclip/ { rewrite ^ /finclip/index.html last; }
location = /finclip/index.html { alias $public/index.html; default_type text/html; add_header X-Content-Type-Options nosniff; }
location = /finclip/experience.zip { alias $public/experience.zip; default_type application/zip; add_header X-Content-Type-Options nosniff; add_header Content-Disposition 'attachment; filename="jingyu-scenic-companion.zip"'; }
location = /finclip/android { return 302 /finclip/android/; }
location = /finclip/android/ { return 302 /finclip/android/index.html; }
location = /finclip/android/index.html { alias $public/android-download.html; default_type text/html; add_header X-Content-Type-Options nosniff; }
location = /finclip/android/latest.apk { alias $apk; default_type application/vnd.android.package-archive; add_header X-Content-Type-Options nosniff; add_header Content-Disposition 'attachment; filename="JingyuScenic-Android-Demo.apk"'; add_header Cache-Control 'no-cache, must-revalidate'; }
location = /finclip/jingyu-scenic-companion-demo.apk { alias $apk; default_type application/vnd.android.package-archive; add_header X-Content-Type-Options nosniff; add_header Content-Disposition 'attachment; filename="JingyuScenic-Android-Demo.apk"'; add_header Cache-Control 'no-cache, must-revalidate'; }
location ^~ /finclip-api/ { limit_req zone=jingyu_finclip_ip burst=24 nodelay; limit_req zone=jingyu_finclip_total burst=48 nodelay; limit_req_status 429; limit_conn jingyu_finclip_connections 10; limit_conn_status 429; client_max_body_size 12m; proxy_pass http://jingyu_finclip_backend/; proxy_set_header Host 127.0.0.1:18967; proxy_set_header Connection ""; proxy_http_version 1.1; proxy_buffering on; proxy_read_timeout 45s; gzip on; gzip_types application/json text/plain; }
EOF

install -m 0644 "$temporary" "$snippet"
nginx -t
systemctl reload nginx

page_url=https://47.95.255.102/finclip/android/
apk_url=https://47.95.255.102/finclip/android/latest.apk
show_response() {
    url=$1
    printf '\nURL: %s\n' "$url" >&2
    curl -sSL -D - -o /dev/null -w 'Final status: %{http_code}\nFinal URL: %{url_effective}\n' "$url" >&2 || true
}
page_status=000
for attempt in {1..20}; do
    page_status=$(curl -sSL -o "$downloaded" -w '%{http_code}' "$page_url" || true)
    [[ "$page_status" == '200' ]] && break
    sleep 1
done
if [[ "$page_status" != '200' ]]; then
    show_response "$page_url"
    show_response https://47.95.255.102/finclip/android/index.html
    exit 1
fi
grep -q '/finclip/android/latest.apk' "$downloaded"
index_status=000
for attempt in {1..20}; do
    index_status=$(curl -sSL -o /dev/null -w '%{http_code}' https://47.95.255.102/finclip/android/index.html || true)
    [[ "$index_status" == '200' ]] && break
    sleep 1
done
if [[ "$index_status" != '200' ]]; then
    show_response https://47.95.255.102/finclip/android/index.html
    exit 1
fi
headers=''
for attempt in {1..20}; do
    headers=$(curl -sSI "$apk_url" || true)
    if grep -qi '^Content-Type: application/vnd.android.package-archive' <<< "$headers" &&
        grep -qi '^Content-Disposition: attachment;' <<< "$headers"; then
        break
    fi
    sleep 1
done
if ! grep -qi '^Content-Type: application/vnd.android.package-archive' <<< "$headers" ||
    ! grep -qi '^Content-Disposition: attachment;' <<< "$headers"; then
    printf '%s\n' "$headers" >&2
    show_response "$apk_url"
    exit 1
fi
range_status=''
for attempt in {1..20}; do
    range_status=$(curl -sS --range 0-0 -o /dev/null -w '%{http_code} %{size_download}' "$apk_url" || true)
    [[ "$range_status" == '206 1' ]] && break
    sleep 1
done
[[ "$range_status" == '206 1' ]]
download_status=000
for attempt in {1..20}; do
    download_status=$(curl -sS -o "$downloaded" -w '%{http_code}' "$apk_url" || true)
    [[ "$download_status" == '200' ]] && break
    sleep 1
done
[[ "$download_status" == '200' ]]
downloaded_sha256=$(sha256sum "$downloaded" | cut -d ' ' -f 1)
[[ "$downloaded_sha256" == "${expected_sha256,,}" ]]
curl -fsS https://47.95.255.102/finclip-api/health

trap - EXIT
rm -f "$temporary" "$downloaded"
printf '\nDownload page: %s\nAPK SHA-256: %s\nNginx backup: %s\n' "$page_url" "$actual_sha256" "$backup"
