#!/usr/bin/env bash
# Apply supabase/migrations/*.sql that haven't been applied yet, in name order.
# Needs SUPABASE_DB_URL (Supabase > Connect > Session pooler connection string).
set -euo pipefail
: "${SUPABASE_DB_URL:?Set SUPABASE_DB_URL}"
dir="$(cd "$(dirname "$0")/.." && pwd)/supabase/migrations"
psql_() { psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -qAt "$@"; }
psql_ -c "create table if not exists public.schema_migrations (name text primary key, applied_at timestamptz not null default now()); alter table public.schema_migrations enable row level security;"
for f in "$dir"/*.sql; do
  name="$(basename "$f")"
  if [ -n "$(psql_ -c "select 1 from public.schema_migrations where name = '$name'")" ]; then
    echo "already applied: $name"
    continue
  fi
  echo "applying: $name"
  psql_ --single-transaction -f "$f" -c "insert into public.schema_migrations (name) values ('$name')"
done
