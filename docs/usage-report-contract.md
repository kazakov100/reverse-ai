# Usage counts: what the app sends (contract for the app repo)

_Engineering, 2026-12-17. Server side: `api/v1/weekly.mjs`, `middleware.js`, `db/usage_totals.sql` on branch `dashboard`.
Rules: Legal's FINAL sign-off `legal/sign-offs/2026-12-17-usage-counts-on-by-default.md` (no-ID totals, on by default,
first-run notice, one-click off switch, `DisableUsageCounts`). Metrics: `product/prds/usage-dashboard-metrics.md` (A and B)._

## A. Daily update check: no app change
The existing once-a-day `GET https://reverseai.vercel.app/update.json` is counted by the server as one check for that
UTC day. Nothing is added to the request. The server keeps only the day's number (no IP, user agent or time).
- Keep the app's own `User-Agent` without "Mozilla" (Mac sends `Typonik`; Windows sends none). Requests whose user
  agent contains "Mozilla" are treated as browsers and not counted.
- The update check has its own switch and IT key already; turning off usage counts does not stop update checks. This
  number therefore also includes installs with usage counts off. That is what A is meant to measure.

## B. Weekly report: new
**Request**
```
POST https://reverseai.vercel.app/api/v1/weekly
Content-Type: application/json
User-Agent: Typonik            (no cookies, ephemeral session, as for update.json)

{"v":1,"days_used":3,"age":"1to4w"}
```
Exactly these three keys, nothing else (any extra key is refused with 400). Body at most 256 bytes.

| key | value |
|---|---|
| `v` | `1` |
| `days_used` | integer 0–7: on how many of the last 7 finished local days (the 7 days before today) the app followed at least one line |
| `age` | from the install date kept on the computer: `lt1w` under 7 days, `1to4w` 7–27 days, `1to3m` 28–89 days, `gt3m` 90 days or more |

Never send an ID, the install date, the days themselves, the OS, version, keyboards or anything else in this request.

**When**
- At most once every 7 days, at the first hourly tick when usage counts are on, the first-run notice has been shown and
  7 or more days have passed since the last report that the server accepted (`lastWeeklySent`, kept locally).
- The first report goes 7 days after the notice was first shown (so `days_used` covers a full week).
- Not at all when the user turned usage counts off or `DisableUsageCounts` is set.

**What the app keeps locally** (never sent): the install date, and one "used" flag for each of the last 7 local days.
Days older than 7 are dropped. No text, app names or websites.

**Answers**
| status | meaning | app does |
|---|---|---|
| 201 | added to the day's totals | set `lastWeeklySent` = now |
| 400, 413 | the body is wrong | drop this report, set `lastWeeklySent` = now (don't loop) |
| 429, 5xx, network error | try later | retry at the next hourly tick, at most 3 times in that week, then skip the week |

There is no retry ID: a retry after a lost 201 may add a second count. That is accepted (rare, and it only shifts a
weekly total by one).

## What the server does with it
The two numbers are added at once to two separate rows of `usage_totals` (`days_used` / value, `install_age` / value)
for the UTC day of arrival, and the report itself is not stored. The dashboard shows any number from fewer than
10 installs as "<10".
