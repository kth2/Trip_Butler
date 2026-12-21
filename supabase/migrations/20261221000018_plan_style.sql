-- Trip Butler: plan styles.
--
-- trip_plans.style is how the days are arranged: 'classic' (best-known
-- sights first, a day trip on longer stays), 'relaxed' (one stop fewer a day,
-- close to the hotel), 'culture' or 'nature'. The places themselves (now with
-- Wikivoyage must-sees, day trips and Wikipedia page views) stay in the
-- places column. Safe to run more than once.

alter table trip_plans add column if not exists style text not null default 'classic';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'trip_plans_style_check') then
    alter table trip_plans add constraint trip_plans_style_check check (style in ('classic', 'relaxed', 'culture', 'nature'));
  end if;
end $$;
