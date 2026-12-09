-- Harfio usage counts (opt-in): one row per usage ID and finished day, from POST /api/v1/daily.
-- No IP address, user agent or time of receipt is stored. Run once against the Neon database (DATABASE_URL).
create table if not exists daily (
  usage_id uuid not null, day date not null, platform text not null, app text not null, os text not null,
  langs text[] not null, settings jsonb not null, arms jsonb not null, counts jsonb not null, state text not null,
  primary key (usage_id, day));
