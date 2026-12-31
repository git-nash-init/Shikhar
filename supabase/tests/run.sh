#!/usr/bin/env bash
# Tests the migrations on a throw-away local Postgres. Never contacts a Supabase project.
#   bash supabase/tests/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bin="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1 || true)"
[ -n "$bin" ] && PATH="$bin:$PATH"
command -v initdb >/dev/null || { echo 'Postgres is not installed: skipped.'; exit 0; }
dir="$(mktemp -d)"
as() { "$@"; }
if [ "$(id -u)" = 0 ]; then chown postgres "$dir"; as() { runuser -u postgres -- env PATH="$PATH" "$@"; }; fi
trap 'as pg_ctl -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT
as initdb -D "$dir/data" -E UTF8 --locale=C.UTF-8 -A trust >/dev/null
as pg_ctl -D "$dir/data" -w -o "-k $dir -c listen_addresses=''" -l "$dir/log" start >/dev/null
run() { as psql -h "$dir" -d postgres -v ON_ERROR_STOP=1 -q -o /dev/null; }
run < "$here/stubs.sql"
# Twice: they must be safe to repeat. pg_cron is not part of a plain Postgres.
for round in 1 2; do
  for file in "$here"/../migrations/*.sql; do grep -v 'create extension if not exists pg_cron' "$file" | run; done
done
run < "$here/rules.sql" 2>&1 | sed 's/^NOTICE:  //' | tee "$dir/out"
echo "$(grep -c '^ok:' "$dir/out") checks passed."
