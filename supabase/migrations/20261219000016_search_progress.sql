-- Trip Butler: a progress bar while a route is being searched.
--
-- The collector writes search_progress on the route as it works:
--   {"stage": "queued", "ahead": 1, "at": ...}             waiting for other routes
--   {"stage": "searching", "done": 2, "total": 6, "started": ..., "at": ...}
--   {"stage": "saving", "done": 6, "total": 6, ...}        scoring and sellers
-- and clears it (null) when the route's check ends. Safe to run more than once.

alter table watches add column if not exists search_progress jsonb;
