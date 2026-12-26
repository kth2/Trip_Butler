-- Trip Butler: day plans can look up to 150 km out.
--
-- plan_radius_km (Settings) and trip_plans.radius_km were capped at 50 km.
-- Day trips (Sanxingdui from Chengdu, Leshan's Giant Buddha) are often 40 to
-- 130 km away, so the cap is now 150 km. Safe to run more than once.

alter table preferences drop constraint if exists preferences_plan_radius_km_check;
alter table preferences add constraint preferences_plan_radius_km_check check (plan_radius_km between 1 and 150);

alter table trip_plans drop constraint if exists trip_plans_radius_km_check;
alter table trip_plans add constraint trip_plans_radius_km_check check (radius_km is null or radius_km between 1 and 150);
