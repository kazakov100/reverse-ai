-- Typonik usage counts with no install ID: day totals only (Legal, 2026-12-17 FINAL).
-- One row = one date + one metric + one value of that metric, and how many reports or checks it got.
-- update_checks rows are dated by UTC day; weekly-report rows by their ISO week's Monday (never the day they came).
-- Fields are never crossed: a row never holds two fields of one report. No IP, user agent or time of day.
--   update_checks / 'mac' 'windows'              POST /api/v1/check, the app's automatic daily update check, estimate A
--   days_used     / '0'..'7'                     weekly report (POST /api/v1/weekly), estimate B
--   install_age   / 'lt1w' '1to4w' '1to3m' 'gt3m' weekly report, estimate B
--   site_*        website counts from /assets/typonik/count.js via POST /api/v1/hit (only with SITE_COUNTS=on):
--                 visits / views by page / country per visit / Download clicks by place, by OS / download-again / starts
-- Run against the Neon database (DATABASE_URL), e.g. in Neon's SQL editor. Safe to run again: it keeps the rows and
-- only replaces the list of allowed metrics (so a table made by an earlier version takes the site_* rows too).
create table if not exists usage_totals (
  day    date    not null,
  metric text    not null,
  value  text    not null default '',
  n      integer not null default 0 check (n >= 0),
  primary key (day, metric, value)
);
alter table usage_totals drop constraint if exists usage_totals_metric_check;
alter table usage_totals add constraint usage_totals_metric_check check (metric in (
  'update_checks', 'days_used', 'install_age',
  'site_visits', 'site_views', 'site_country', 'site_click_place', 'site_click_os', 'site_again', 'site_start'));
