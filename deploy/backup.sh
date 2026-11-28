#!/bin/sh
# Nightly copy of the Tuffy database. Keeps the last 14.
set -eu
mkdir -p /var/backups/tuffy
cd /opt/tuffy
docker compose exec -T db pg_dump -U tuffy tuffy | gzip > "/var/backups/tuffy/tuffy-$(date +%F).sql.gz"
ls -1t /var/backups/tuffy/tuffy-*.sql.gz | tail -n +15 | xargs -r rm --
