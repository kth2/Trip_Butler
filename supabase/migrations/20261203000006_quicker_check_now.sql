-- "Check now" / Explore: allow a new start after 1 minute instead of 3.
-- GitHub queues at most one extra run behind a running one, and the
-- collector picks up Explore searches again at the end of each run, so a
-- second search made while one is running is not lost. Safe to run more than once.
create or replace function run_collector_now() returns text
language plpgsql security definer set search_path = public as $$
declare
  last timestamptz;
begin
  if not is_owner() then
    return 'not_owner';
  end if;
  select value::timestamptz into last from app_config where key = 'last_dispatch_at';
  if last is not null and last > now() - interval '1 minute' then
    return 'recently_started';
  end if;
  return dispatch_collector('app');
end;
$$;
revoke all on function run_collector_now() from public;
grant execute on function run_collector_now() to authenticated;
