# Cheatcode

Reads how the site does in Google, drafts what to change, says where the link
agency should send links, and later checks whether any of it worked.
**Nothing goes live by itself**: a person presses the button.

Built to the *Cheatcode build specification* (27 Dec 2026), with one
deliberate difference: the spec assumes nobody pays for links, and this site
briefs a link agency every month. See [Link agency](#link-agency).

## Where things are

| Page | What for |
|---|---|
| `/admin-stats/cheatcode` | Ideas to review, backlinks, the agency's orders, competitors, everything decided |
| `/admin-stats` | Google performance: figures, chart, searches, pages, visits |
| `/admin-stats/backlinks` | Make a link campaign now, or copy the brief |
| Admin → Cheatcode settings | DA band, links a month, pages a month, link-text limits |

All need a Payload login.

## Scheduled jobs

| Route | When (UTC) | Does |
|---|---|---|
| `/api/cron/seo-agent` | 1st, 07:00 | The monthly review, the agency's brief and the email |
| `/api/cron/seo-market` | 2nd, 06:00 | Links we have, sites to approach, searches we miss, volumes |
| `/api/cron/backlink-snapshot` | Mondays, 05:00 | Position and link counts per page, kept as history |

Each needs `CRON_SECRET` as `Authorization: Bearer …` or `x-cron-secret`, and
is logged in `cheatcode.cron_runs` before it starts and when it ends, so a row
with no `finished_at` is a run that was killed.

By hand:

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://hampshirepaddockmanagement.com/api/cron/seo-agent?dryRun=1
```

`dryRun=1` saves nothing and sends no email (add `&email=1` for the email), but
does spend Claude credit. `scripts/cheatcode-local.mjs` does the same against a
dev server.

## The monthly review (`src/lib/cheatcode/orchestrate.ts`)

1. 28 days of Search Console, every row.
2. One row per search, on the page shown most; other pages shown for it are kept as a "split" warning. Don't switch this to best position: it hides big searches whose best-placed page is a bit-part one.
3. Triage by position and impressions (`triage.ts` holds the thresholds; nothing under 30 impressions). Rank checkers are left out first: by wording, or by only ever searching on one weekday.
4. Haiku says what the searcher wants and drops searches that aren't ours.
5. An "article" that a page of ours already covers, or that the page Google shows for it covers, becomes an addition to that page.
6. Searches already open, or decided in the last 120 days, rest.
7. Wordings of one search on one page become one idea.
8. Opus drafts, having read the live page. Code then checks the rules: no question already answered, no link already there, no address that doesn't exist.
9. At most two articles a run, not counting searches at rest, saved as unpublished posts. The rest wait on the page with a "Write the article" button.
10. The agency's brief.
11. Ideas done 6–26 weeks ago are measured again: improved, flat, worse or gone.
12. The email goes to `DIGEST_TO_EMAIL` even when nothing was found.

Limits: $2.50 of Claude and 270 seconds a run; $1 for an article written from the page.

"Mark done" takes the search's figures again, so the later check compares
against the day the change was made, not the day it was suggested. Title and
on-page drafts are still pasted in by hand.

Models: `claude-haiku-5-5` to classify, `claude-opus-5-6` to draft. Opus 5.6
needs the Anthropic account to allow 30-day data retention. If it declines a
request, the API passes it to another Claude model (`fallbacks: "default"`).

## Link agency

**Which pages.** Pages at positions 4–20 are ranked by the enquiries more
links should win: clicks to gain by reaching the top three, times the odds of
getting there, times how often visitors to that page enquire (GA4
`generate_lead`, leaning on the average for that kind of page until it has
visits of its own). About half of all links go to the home page.

**Left out:** pages briefed in the last 120 days or marked done; pages people
leave straight away (fix first); pages where another page of ours already ranks
higher for the same search (choose between them first); posts tagged commentary.
The home page may be briefed every month, unless its last brief is still open.

**Link text.** At most 1 in 10 of a page's links use the exact search and 1 in
4 a descriptive phrase; the rest say the business name or bare address. It
counts every link the page has, plus those the agency hasn't delivered yet.
Both limits are in Cheatcode settings.

**Counting.** Links come from three places: ticked off as delivered, found by
DataForSEO, typed in. The highest of each kind is used, never the sum.

**The month.** The 1st-of-month run writes the brief, unless a campaign was made
by hand in the last 25 days. Tick links off under Cheatcode → Backlinks → Link
agency as they go live. Each page is measured 6–26 weeks after its latest link,
allowing for what the whole site did.

## Competitor data (DataForSEO)

Needs `DATAFORSEO_LOGIN` and `DATAFORSEO_PASSWORD`; without them everything
else works. Add up to 10 competitors on the page. Spending stops at $5 a month.
If one part fails, its old list stays and the error is shown.

## Settings in code

`src/lib/cheatcode/config.ts` has everything about this business: how it is
described to Claude, tone, places, services, trade words, the home page's goal
searches. Change that file first.

## Environment

`CRON_SECRET`, `ANTHROPIC_API_KEY`, `DIGEST_TO_EMAIL` (comma-separated),
`RESEND_API_KEY`, `EMAIL_FROM` or `CONTACT_FORM_FROM`, `GOOGLE_OAUTH_CLIENT_ID`,
`GOOGLE_OAUTH_CLIENT_SECRET`, `GSC_SITE_URL`, `GA4_PROPERTY_ID`, and optionally
the two DataForSEO ones. The Google connection itself is made at
`/admin-stats/auth/connect`.

The GA4 property is shared with emmerdaleagriculture.com, so every report must
keep the hostname filter in `src/lib/ga4.ts`.

## Database

Ideas and briefs are the `seo-opportunities` collection. Everything else is in
its own Postgres schema, `cheatcode`, which Payload and Supabase's public API
don't touch. `docs/cheatcode-v2-prod-migration.sql` creates it and **must be run
before the code is deployed**: Payload doesn't change the schema in production.

## Checks

`npm run check:cheatcode` (no database, Google or Claude needed).

## When something is wrong

| You see | Do |
|---|---|
| "GSC pull failed", "invalid_grant" | Reconnect at `/admin-stats/auth/connect` |
| "GSC pull failed: 403" | The Google performance page lists the properties the account can see; fix `GSC_SITE_URL` |
| "Ranked on clicks, not enquiries" | GA4 couldn't be read; the brief is still usable |
| An idea with no draft | Claude credit, the time limit, or nothing usable; articles can be retried from the page |
| "A refresh is already running" | Wait; a refresh that died is closed by the next one |
