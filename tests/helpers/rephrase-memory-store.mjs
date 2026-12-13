// A stand-in for api/_rephrase_store.mjs's Postgres store, for the endpoint tests: the same answers as the
// rephrase_admit function in db/rephrase.sql, kept in Maps. tests/rephrase-limits.test.mjs runs the same scenarios
// against both, so the two can't drift apart unnoticed (the Postgres half runs when PGlite is installed).
const FIVE_MIN = 5 * 60_000;
const DAY_MS = 86_400_000;
const utcDay = ms => new Date(ms).toISOString().slice(0, 10);
const midnightAfter = ms => `${utcDay(Date.parse(`${utcDay(ms)}T00:00:00Z`) + DAY_MS)}T00:00:00Z`;
const monthOf = ms => `${utcDay(ms).slice(0, 7)}-01`;
function firstOfNextMonth(ms) {
  const d = new Date(ms);
  return `${utcDay(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))}T00:00:00Z`;
}
const sixMonthsBack = ms => {
  const d = new Date(ms);
  const year = d.getUTCFullYear(), month = d.getUTCMonth() - 6;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return utcDay(Date.UTC(year, month, Math.min(d.getUTCDate(), lastDay)));
};

export function memoryStore() {
  const days = new Map(), ids = new Map(), cards = new Map(), spend = new Map();
  const view = c => ({
    requests: c.requests, verdict: c.verdict, slice: c.slice, remaining: c.remaining, of: c.of, resetsAt: c.resetsAt,
  });

  return {
    tables: { days, ids, cards, spend },

    async admit({ owner, paid, card, now, limits }) {
      const today = utcDay(now), dayKey = `${owner} ${today}`;
      let id = null;
      if (paid) { if (!days.has(dayKey)) days.set(dayKey, { owner, day: today, cards: 0 }); }
      else {
        id = ids.get(owner) ?? { total: 0, startUsedOn: null, lastDay: today };
        id.lastDay = today;
        ids.set(owner, id);
      }
      const cardsToday = days.get(dayKey)?.cards ?? 0;

      const cardKey = `${owner} ${card}`;
      let c = cards.get(cardKey);
      if (!c) { c = { owner, firstAt: now, requests: 1, verdict: null }; cards.set(cardKey, c); }
      else if (c.firstAt <= now - FIVE_MIN) Object.assign(c, { firstAt: now, requests: 1, verdict: null });
      else c.requests += 1;
      // after the card upsert, as rephrase_admit does: this card is fresh now, so only others go
      for (const [k, v] of cards) if (v.firstAt <= now - FIVE_MIN) cards.delete(k);
      if (c.verdict !== null) return view(c);

      let slice = paid ? 'paid' : id.total < limits.start ? 'start' : 'daily';
      const month = monthOf(now);
      let all = 0;
      for (const [k, v] of spend) if (k.startsWith(`${month} `)) all += v;
      const mine = spend.get(`${month} ${slice}`) ?? 0;

      let verdict, remaining = null, of = null, resetsAt = null;
      if (all >= limits.budgetMicro || (slice !== 'paid' && mine >= limits.sliceMicro)) {
        verdict = 'budget'; resetsAt = firstOfNextMonth(now);
      } else if (slice === 'daily' && id.startUsedOn !== null && id.startUsedOn >= today) {
        verdict = 'limit'; slice = 'start'; resetsAt = midnightAfter(now);
      } else if (slice !== 'start' && cardsToday >= (paid ? limits.cap : limits.free)) {
        verdict = 'limit'; resetsAt = midnightAfter(now);
      } else {
        verdict = 'ok';
        const counted = cardsToday + 1;
        days.set(dayKey, { owner, day: today, cards: counted });
        if (!paid) {
          id.total += 1;
          if (id.total === limits.start) id.startUsedOn = today;
        }
        of = slice === 'start' ? limits.start : slice === 'daily' ? limits.free : limits.cap;
        remaining = Math.max(0, slice === 'start' ? limits.start - id.total : of - counted);
      }
      Object.assign(c, { verdict, slice, remaining, of, resetsAt });
      return view(c);
    },

    async addSpend({ now, slice, micro }) {
      const key = `${monthOf(now)} ${slice}`;
      spend.set(key, (spend.get(key) ?? 0) + micro);
    },

    async cleanup({ now }) {
      const dayCut = utcDay(now - 31 * DAY_MS), idCut = sixMonthsBack(now);
      const deleted = { days: 0, ids: 0, cards: 0 };
      for (const [k, v] of days) if (v.day < dayCut) { days.delete(k); deleted.days++; }
      for (const [k, v] of ids) if (v.lastDay < idCut) { ids.delete(k); deleted.ids++; }
      for (const [k, v] of cards) if (v.firstAt < now - FIVE_MIN) { cards.delete(k); deleted.cards++; }
      return deleted;
    },
  };
}
