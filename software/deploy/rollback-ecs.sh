#!/usr/bin/env bash
set -euo pipefail
backup=${JINGYU_DEPLOY_BACKUP:?set JINGYU_DEPLOY_BACKUP to the private pre-deployment backup}
test -f "$backup"
tar -tzf "$backup" | grep -qx 'etc/systemd/system/jingyu-finclip.service'
tar -xzf "$backup" -C / \
  etc/systemd/system/jingyu-finclip.service \
  etc/nginx/conf.d/jingyu-ip-https.conf \
  etc/nginx/jingyu-finclip.locations \
  etc/nginx/conf.d/jingyu-finclip-limits.conf \
  srv/jingyu-finclip/service.env
systemctl daemon-reload
systemctl restart jingyu-finclip.service
nginx -t
systemctl reload nginx
curl -fsS https://47.95.255.102/finclip-api/health
