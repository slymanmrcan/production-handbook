#!/usr/bin/env bash
# Only inside the private, offline test container created by scripts/test-linux.mjs.
set -Eeuo pipefail
[[ "$PWD" == /tmp && "$(id -un)" == postgres && -f /.dockerenv ]]
export PGDATA=/tmp/pg PGHOST=/var/run/postgresql
export PATH="$(pg_config --bindir):$PATH"
initdb --no-locale --auth-local=peer --auth-host=reject >/dev/null
# The OS test account can assume only these roles over the container's local socket.
printf 'local all all peer map=lab\n' >"$PGDATA/pg_hba.conf"
for role in postgres backup_reader drill_admin drill; do
  printf 'lab postgres %s\n' "$role" >>"$PGDATA/pg_ident.conf"
done
pg_ctl -l /tmp/pg.log -o "-c listen_addresses='' -k $PGHOST -c shared_buffers=16MB" -w start
trap 'pg_ctl -m fast -w stop' EXIT
psql -Xq -v ON_ERROR_STOP=1 -d postgres <<'SQL'
CREATE ROLE backup_reader LOGIN;
CREATE ROLE drill LOGIN;
CREATE ROLE drill_admin LOGIN CREATEDB;
GRANT drill TO drill_admin;
CREATE DATABASE orders;
\connect orders
CREATE TABLE orders(id int PRIMARY KEY, amount int);
INSERT INTO orders VALUES (1, 120), (2, 230);
GRANT SELECT ON orders TO backup_reader;
SQL

# Reuse the actual pg_dump, createdb, psql and gzip pipelines. Only the transport
# changes: clients run in this container instead of invoking a host Docker socket.
sed -n '/^docker exec /,$p' backup.sh | sed 's/^docker exec "$container" //' >dump-local.sh
sed -n '/^docker exec /,$p' restore.sh | sed -E 's/^docker exec (-i )?"\$container" //' >restore-local.sh
export tmp=/tmp/dump.tmp file=/tmp/orders.sql.gz sql=/tmp/orders.sql
database=orders role=backup_reader bash -Eeuo pipefail dump-local.sh >digest
sha256sum -c digest
[[ "$(stat -c %a "$file")" == 600 ]]
gzip -dc "$file" >"$sql"
database=drill_db role=drill bash -Eeuo pipefail restore-local.sh
[[ "$(psql -XAt -U drill -d drill_db -c 'SELECT count(*),sum(amount) FROM public.orders')" == '2|350' ]]
if database=drill_db role=drill bash -Eeuo pipefail restore-local.sh >duplicate.log 2>&1; then
  echo "Mevcut hedef reddedilmedi" >&2
  exit 1
fi
grep -Fq 'already exists' duplicate.log
echo 'PostgreSQL yedekleme, yeni hedefe geri yükleme ve çakışma testi geçti.'
