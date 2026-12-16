-- Typonik usage counts with no install ID: day totals only (Legal, 2026-12-17 FINAL).
-- One row = one date + one metric + one value of that metric, and how many reports or checks it got.
-- update_checks rows are dated by UTC day; weekly-report rows by their ISO week's Monday (never the day they came).
-- Fields are never crossed: a row never holds two fields of one report. No IP, user agent or time of day.
--   update_checks / 'mac' 'windows'              POST /api/v1/check, the app's automatic daily update check, estimate A
--   days_used     / '0'..'7'                     weekly report (POST /api/v1/weekly), estimate B
--   install_age   / 'lt1w' '1to4w' '1to3m' 'gt3m' weekly report, estimate B
-- Run once against the Neon database (DATABASE_URL), e.g. in Neon's SQL editor.
create table if not exists usage_totals (
  day    date    not null,
  metric text    not null check (metric in ('update_checks', 'days_used', 'install_age')),
  value  text    not null default '',
  n      integer not null default 0 check (n >= 0),
  primary key (day, metric, value)
);
