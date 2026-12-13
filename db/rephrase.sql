-- Rephrase V1: limits and budget for POST /api/v1/rephrase (contract: code/rephrase/docs/v1-api.md).
-- No text, rewrite, IP address or user agent is stored. An owner is a salted hash (HMAC-SHA256 with REPHRASE_SALT)
-- of a license key ('k:…') or of a Rephrase ID ('r:…'), never the key or the ID itself.
-- Retention (Legal, code/rephrase/docs/v1-server-conditions.md), applied by GET /api/v1/rephrase/cleanup every day:
-- day counts after 31 days, an ID's running total 6 months after its last request, cards once 5 minutes old. Cards 5
-- minutes old are also deleted by every request (rephrase_admit), so they usually go within minutes.
-- Run once against the Neon database (DATABASE_URL), in Neon's SQL editor. Safe to run again.

-- Cards counted per owner (license key or Rephrase ID) and UTC day.
create table if not exists rephrase_days (
  owner text not null, day date not null, cards int not null default 0,
  primary key (owner, day));

-- Per Rephrase ID: the running total of cards, the UTC day its starting allowance ran out, and its last request's day.
create table if not exists rephrase_ids (
  owner text primary key, total int not null default 0, start_used_on date, last_day date not null);

-- The month's model spend per slice ('start', 'daily', 'paid'), in millionths of a dollar. Holds no owner.
create table if not exists rephrase_spend (
  month date not null, slice text not null, micro_usd bigint not null default 0,
  primary key (month, slice));

-- Per card (a random UUID the app makes for each card): its first request's time, how many requests came, and what
-- was decided for it, so that a card counts once over its 3 styles and their retries.
create table if not exists rephrase_cards (
  owner text not null, card uuid not null, first_at timestamptz not null, requests int not null,
  verdict text, slice text, remaining int, of_n int, resets_at text,
  primary key (owner, card));
create index if not exists rephrase_cards_first_at on rephrase_cards (first_at);

-- One request's admission, in one transaction: count the card if it is new, then decide it against the owner's limit
-- and the month's budget (failing closed). Returns {requests, verdict: ok|limit|budget, slice: start|daily|paid,
-- remaining, of, resets_at}. The owner's row stays locked until the end, so an owner's requests are decided one at a
-- time, and a card's later requests wait for its first one's verdict.
create or replace function rephrase_admit(
  p_owner text, p_paid boolean, p_card uuid, p_now timestamptz,
  p_start int, p_free int, p_cap int, p_budget bigint, p_slice_budget bigint)
returns jsonb language plpgsql as $$
declare
  v_today date := (p_now at time zone 'UTC')::date;
  v_month date := date_trunc('month', p_now at time zone 'UTC')::date;
  v_total int := 0;
  v_start_used date;
  v_cards int := 0;
  v_all bigint;
  v_mine bigint;
  v_requests int;
  v_verdict text;
  v_slice text;
  v_remaining int;
  v_of int;
  v_resets text;
begin
  -- lock the owner: a license key's row for today, or the Rephrase ID's row (whose last request is now today)
  if p_paid then
    insert into rephrase_days as d (owner, day, cards) values (p_owner, v_today, 0)
      on conflict (owner, day) do update set cards = d.cards
      returning d.cards into v_cards;
  else
    insert into rephrase_ids as i (owner, total, last_day) values (p_owner, 0, v_today)
      on conflict (owner) do update set last_day = excluded.last_day
      returning i.total, i.start_used_on into v_total, v_start_used;
    select coalesce(max(d.cards), 0) into v_cards from rephrase_days d where d.owner = p_owner and d.day = v_today;
  end if;

  -- the card: its first request, a later one, or one first seen 5 minutes ago or more, which counts as a new card
  insert into rephrase_cards as c (owner, card, first_at, requests) values (p_owner, p_card, p_now, 1)
    on conflict (owner, card) do update set
      requests = case when c.first_at <= p_now - interval '5 minutes' then 1 else c.requests + 1 end,
      verdict = case when c.first_at <= p_now - interval '5 minutes' then null else c.verdict end,
      first_at = case when c.first_at <= p_now - interval '5 minutes' then p_now else c.first_at end
    returning c.requests, c.verdict, c.slice, c.remaining, c.of_n, c.resets_at
      into v_requests, v_verdict, v_slice, v_remaining, v_of, v_resets;

  -- cards first seen 5 minutes ago or more are done with: delete up to 100 of any owner's on every request, skipping
  -- rows another request holds, and the daily cleanup takes what is left.
  -- This runs after the card upsert on purpose. Run before it, two requests could deadlock: A's delete locks B's own
  -- stale card while B's delete locks A's, then each one's upsert waits on the other. After the upsert, a request's own
  -- card is fresh (so its delete never selects it), and once its delete has run it waits on no row another request
  -- holds: an upsert can wait on a delete, but a delete never waits (skip locked), so no cycle can form.
  -- PGlite runs one connection, so the tests can't show this.
  delete from rephrase_cards c
    using (select s.owner, s.card from rephrase_cards s
           where s.first_at <= p_now - interval '5 minutes'
           order by s.first_at limit 100 for update skip locked) old
    where c.owner = old.owner and c.card = old.card;

  if v_verdict is null then
    v_remaining := null; v_of := null; v_resets := null;
    v_slice := case when p_paid then 'paid' when v_total < p_start then 'start' else 'daily' end;
    select coalesce(sum(s.micro_usd), 0), coalesce(sum(s.micro_usd) filter (where s.slice = v_slice), 0)
      into v_all, v_mine from rephrase_spend s where s.month = v_month;

    if v_all >= p_budget or (v_slice <> 'paid' and v_mine >= p_slice_budget) then
      v_verdict := 'budget';
      v_resets := to_char((v_month + interval '1 month')::timestamp, 'YYYY-MM-DD"T00:00:00Z"');
    elsif v_slice = 'daily' and v_start_used >= v_today then
      -- the starting allowance ran out today: the daily one starts tomorrow
      v_verdict := 'limit'; v_slice := 'start';
      v_resets := to_char((v_today + 1)::timestamp, 'YYYY-MM-DD"T00:00:00Z"');
    elsif v_slice <> 'start' and v_cards >= (case when p_paid then p_cap else p_free end) then
      v_verdict := 'limit';
      v_resets := to_char((v_today + 1)::timestamp, 'YYYY-MM-DD"T00:00:00Z"');
    else
      v_verdict := 'ok';
      insert into rephrase_days as d (owner, day, cards) values (p_owner, v_today, 1)
        on conflict (owner, day) do update set cards = d.cards + 1
        returning d.cards into v_cards;
      if not p_paid then
        update rephrase_ids i set total = i.total + 1,
            start_used_on = case when i.total + 1 = p_start then v_today else i.start_used_on end
          where i.owner = p_owner
          returning i.total into v_total;
      end if;
      v_of := case v_slice when 'start' then p_start when 'daily' then p_free else p_cap end;
      v_remaining := greatest(0, case when v_slice = 'start' then p_start - v_total else v_of - v_cards end);
    end if;

    update rephrase_cards c set verdict = v_verdict, slice = v_slice, remaining = v_remaining, of_n = v_of,
        resets_at = v_resets
      where c.owner = p_owner and c.card = p_card;
  end if;

  return jsonb_build_object('requests', v_requests, 'verdict', v_verdict, 'slice', v_slice,
    'remaining', v_remaining, 'of', v_of, 'resets_at', v_resets);
end $$;
