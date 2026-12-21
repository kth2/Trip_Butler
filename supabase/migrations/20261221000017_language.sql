-- Trip Butler: app language and Chinese place names.
--
-- preferences.language is the language chosen in Settings: 'en', 'zh-Hans'
-- (Simplified Chinese) or 'zh-Hant' (Traditional Chinese). The app also keeps
-- it on the phone so it opens in that language before signing in. The
-- collector uses it for alert titles.
--
-- Airports get Chinese names and city names from Wikidata (CC0), filled by
-- `butler sync-airports`. The app converts between Simplified and
-- Traditional when only one of them is known. Safe to run more than once.

alter table preferences add column if not exists language text not null default 'en';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'preferences_language_check') then
    alter table preferences add constraint preferences_language_check check (language in ('en', 'zh-Hans', 'zh-Hant'));
  end if;
end $$;

alter table airports add column if not exists name_zh_hans text;
alter table airports add column if not exists name_zh_hant text;
alter table airports add column if not exists city_zh_hans text;
alter table airports add column if not exists city_zh_hant text;
