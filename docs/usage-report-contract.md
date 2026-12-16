# Usage counts: what the app sends (contract for the app repo)

_Engineering, 2026-12-17 (revised after review the same day). Server side: `api/v1/weekly.mjs`, `middleware.js`, `db/usage_totals.sql` on branch `dashboard`.
Rules: Legal's FINAL sign-off `legal/sign-offs/2026-12-17-usage-counts-on-by-default.md` (no-ID totals, on by default,
first-run notice, one-click off switch, `DisableUsageCounts`). Metrics: `product/prds/usage-dashboard-metrics.md` (A and B)._

## A. Daily update check: no app change
The existing once-a-day `GET https://reverseai.vercel.app/update.json` is counted by the server as one check for that
UTC day. Nothing is added to the request. The server keeps only the day's number (no IP, user agent or time).
- Only the apps' own User-Agents count: exactly `Typonik`, `Harfio`, `Typeslip` or `reverse.ai` (the Mac app since
  0.1.2), or none at all (the Windows app sends no User-Agent on this request). Browsers, curl and crawlers send
  something else and are not counted. An empty User-Agent can also come from a script; that noise is accepted.
- **Ask for the next app release (Windows):** send `User-Agent: Typonik` on the update check too, as the other Windows
  requests already do. The server will keep counting the empty one for older versions.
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
dated by the **ISO week** of arrival (its Monday), not the day, and the report itself is not stored.

The dashboard:
- shows only finished weeks (Monday–Sunday UTC), never the week still filling up;
- shows any number from fewer than 10 installs as "<10";
- in a split with one hidden part next to a shown total, hides the next smallest part too;
- shows "active installs" (all reports minus the "0 days" part) only when the "0 days" part is shown;
- shows the average update checks a day only when no day in the period is hidden.

## Privacy notes
- **No ID, no IP, no time of day, no user agent** is written to our database, and nothing is logged by our code.
- **Vercel's own request logs** (the platform, not our code) record each request with its IP address and time,
  including these two. They are kept for a short time under Vercel's log retention for our plan, and we don't copy,
  export or drain them anywhere. The privacy text should say "our server doesn't keep your IP address" only in that
  sense: our database never stores it. Legal: please confirm that wording, or add "our hosting provider keeps
  standard request logs for a short time".
- **For Legal to choose: a week with very few reports.** If only one install reports in an ISO week, that week's two
  rows (days_used = X, n = 1; install_age = Y, n = 1) are exactly that install's report. They carry no ID, IP, day or
  time, and nothing else is stored next to them, but they are one install's two numbers. Options:
  1. **As built: ISO week, no batching.** Simple, and nothing is held back. The lone-report case only happens while
     there are very few installs, and the dashboard never shows it ("<10").
  2. **Pending batch:** new reports go into a pending set of totals (same shape) that is added to the weekly totals
     only once it holds 10 or more reports. Trade-offs: the lone report is still stored, only in the pending set
     instead, until 9 more arrive (this moves the problem, it doesn't remove it); counts reach the dashboard late
     and unevenly; about 40 lines more code and one more table.
  3. **Don't store small weeks at all:** keep a week's reports only in memory and drop them if fewer than 10 arrive.
     Not workable on Vercel: instances are short-lived and don't share memory, so reports would be lost.

  Engineering's view: option 1. Option 2 adds complexity without removing the stored lone report.
