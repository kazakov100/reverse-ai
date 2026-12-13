// Rephrase's limits and budget in Neon Postgres (db/rephrase.sql), for api/v1/rephrase.mjs and its daily cleanup.
// Files starting with _ in api/ are not routes on Vercel.
import { getSql } from './_db.mjs';
import { utcDay } from './_shared.mjs';
import { cutoff as sixMonthsBack } from './v1/cleanup.mjs';

const DAY_MS = 86_400_000;
const CARD_MS = 5 * 60_000;
let override;

/** The store over Neon, or null when DATABASE_URL is not set (Rephrase then answers "off"). */
export async function getStore() {
  if (override !== undefined && override !== null) return override;
  const sql = await getSql();
  return sql ? sqlStore(sql) : null;
}

/** For tests only: use this store instead of Neon (null goes back to Neon). */
export function setStore(store) { override = store; }

/** The store over a Neon-style tagged-template `sql`. */
export function sqlStore(sql) {
  return {
    /**
     * Counts the card if it is new and decides it: {requests, verdict: 'ok'|'limit'|'budget', slice, remaining, of,
     * resetsAt}. `limits` holds start, free, cap (cards) and budgetMicro, sliceMicro (millionths of a dollar).
     */
    async admit({ owner, paid, card, now, limits }) {
      const rows = await sql`
        select rephrase_admit(${owner}, ${paid}::boolean, ${card}::uuid, ${new Date(now).toISOString()}::timestamptz,
          ${limits.start}::int, ${limits.free}::int, ${limits.cap}::int, ${limits.budgetMicro}::bigint,
          ${limits.sliceMicro}::bigint) as a`;
      const a = typeof rows[0].a === 'string' ? JSON.parse(rows[0].a) : rows[0].a;
      return {
        requests: a.requests, verdict: a.verdict, slice: a.slice, remaining: a.remaining, of: a.of, resetsAt: a.resets_at,
      };
    },

    /** Adds one model call's cost to the month's total for its slice. */
    async addSpend({ now, slice, micro }) {
      await sql`
        insert into rephrase_spend (month, slice, micro_usd)
        values (${`${utcDay(now).slice(0, 7)}-01`}::date, ${slice}, ${micro}::bigint)
        on conflict (month, slice) do update set micro_usd = rephrase_spend.micro_usd + excluded.micro_usd`;
    },

    /** Deletes day counts over 31 days old, IDs 6 months after their last request and cards over 5 minutes old. */
    async cleanup({ now }) {
      const rows = await sql`
        with d as (delete from rephrase_days where day < ${utcDay(now - 31 * DAY_MS)}::date returning 1),
             i as (delete from rephrase_ids where last_day < ${sixMonthsBack(now)}::date returning 1),
             c as (delete from rephrase_cards where first_at < ${new Date(now - CARD_MS).toISOString()}::timestamptz
                   returning 1)
        select (select count(*) from d)::int as days, (select count(*) from i)::int as ids,
               (select count(*) from c)::int as cards`;
      const { days, ids, cards } = rows[0];
      return { days: Number(days), ids: Number(ids), cards: Number(cards) };
    },
  };
}
