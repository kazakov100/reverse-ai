// GET /api/dashboard/data?days=7|30|90: the app-usage totals for the dashboard, signed-in only (the cookie from
// /dashboard). Every count is masked before it leaves the server: nothing from fewer than 10 installs ("<10").
// The website's own counts (api/v1/hit.mjs) come from the same table. Downloads come from GitHub in the browser.
import { getSql } from '../_db.mjs';
import { daysAgo } from '../_shared.mjs';
import { PRIVATE_HEADERS, sampleMode, signedIn } from '../_dash_auth.mjs';
import { oldestDay, summarize } from '../_usage_totals.mjs';
import { SITE_SINCE, siteOldestDay, summarizeSite } from '../_site_totals.mjs';
import { sampleReleases, sampleRows } from '../_dash_sample.mjs';

const PERIODS = [7, 30, 90];
const json = (status, body) => Response.json(body, { status, headers: PRIVATE_HEADERS });

export async function GET(request) {
  if (!signedIn(request)) return json(401, { error: 'sign in at /dashboard' });
  const asked = Number(new URL(request.url).searchParams.get('days'));
  const days = PERIODS.includes(asked) ? asked : 30;
  const today = daysAgo(0), usageFrom = oldestDay(today, days), siteFrom = siteOldestDay(today, days);
  const from = usageFrom < siteFrom ? usageFrom : siteFrom;

  if (sampleMode()) {
    const rows = sampleRows(today, 200);
    return json(200, { sample: true, usage: summarize(rows, today, days), site: summarizeSite(rows, today, days), releases: sampleReleases() });
  }
  try {
    const sql = await getSql();
    if (!sql) return json(200, { sample: false, usage: null, error: 'usage counts are not set up (no DATABASE_URL)' });
    const rows = await sql`
      select to_char(day, 'YYYY-MM-DD') as day, metric, value, n from usage_totals
      where day >= ${from}::date and day <= ${today}::date`;
    return json(200, { sample: false, usage: summarize(rows, today, days), site: summarizeSite(rows, today, days, SITE_SINCE) });
  } catch {
    return json(200, { sample: false, usage: null, error: 'could not read the usage totals' });
  }
}
