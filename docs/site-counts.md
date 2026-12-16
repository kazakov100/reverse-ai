# Website counts: our own (Assaf, 2026-12-17: "ourselves for now")

What `/assets/typonik/count.js` sends to `POST /api/v1/hit` (only typonik.io itself; nothing to anyone else):
- a page view: `{"v":1,"t":"view","p":"/get","entry":true}`. `entry` is true when the visitor came from another site
  or typed the address (`document.referrer` is not typonik.io); that one view counts as a visit.
- a Download click: `{"v":1,"t":"download","place":"hero","os":"mac"}` (the buttons' `data-umami-event` attributes);
  `{"v":1,"t":"download-again","os":"mac"}`;
- a download start on /get, opened from a home button with `#mac` / `#win`: `{"v":1,"t":"start","os":"mac"}`.

What the server keeps: day totals, one field each (date + metric + one value), in `usage_totals`: visits; views per
page; country per visit (Vercel's own lookup of the address, `x-vercel-ip-country`; the address itself is not kept);
clicks per button; clicks, starts and "again" per Mac/Windows. No IP, cookie, ID, user agent, referrer or time of day.
Nothing is stored in the browser. Not sent with Do Not Track on, by automated browsers, or in the owner's browser
(the dashboard's "Don't count them" flag).

**Off until the privacy page says so:** the endpoint drops everything until `SITE_COUNTS=on` is set in Vercel
(Production). The dashboard shows "No website counts yet" until then.

Dashboard: visits, views and clicks are shown as counted (they count page loads, not people), for full days up to
yesterday. **Countries** are shown per finished calendar month only, not for the rolling 7/30/90-day period: two
tables that overlap but differ would give a single country's small count back by subtraction, and calendar months
never overlap and never change once finished. In each month, countries under 10 visits go into "Other", and the
smallest named country joins it while Other is 1–9, so every number shown is 10+ (or the whole total, if that is
under 10).

## Database restore history (for Legal)
Neon's point-in-time restore keeps every change to the database with its time for the project's history window:
6 hours (Neon Free; also the plan's maximum, checked in the console). So for that window a single
"+1 for Germany at 14:03" could be read back from it, though not who sent it. It can be shortened in the Neon
Console (project → Settings → Postgres → History window; 0 turns restore off). Sources:
[plans](https://neon.com/docs/introduction/plans), [history window](https://neon.com/docs/postgres/backup-restore/history-window).
Legal: please decide the window and whether the privacy text mentions it (same point as in `usage-report-contract.md`).

## For Legal: a privacy line to add (draft, Legal decides)
EN: "The website also counts visits itself, without cookies: how many visits and page views each day, from which
country (worked out from your address by our host and not kept), and how many times the Download buttons are clicked,
for Mac or Windows. Only these daily totals are kept: no address, ID or time of day. Browsers with Do Not Track on are
not counted."
