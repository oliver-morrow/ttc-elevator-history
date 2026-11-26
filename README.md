# TTC elevator and escalator alert archive

Look up a station, cite a permanent incident record, or download the notices active during a date range. The archive polls the TTC’s accessibility feed every minute and records the wording and dates the TTC published. The TTC also publishes aggregate availability in its performance reports.

It is not affiliated with the TTC. All data comes from the TTC's [GTFS-RT accessibility feed](https://gtfsrt.ttc.ca/).

## How it works

A Cloudflare Worker runs two Cron Triggers every minute. The collector (`* * * * *`) does this:

1. Fetch `https://gtfsrt.ttc.ca/alerts/accessibility?format=binary` and decode it (GTFS-RT protobuf).
2. Parse each alert's station and device from its header, for example `Castle Frank: Elevator 5D1L out of service ...`.
3. Compare the alerts that are active now with the outages already open in D1. A new alert opens an outage. An alert that has gone from the feed closes one.
4. Write the whole poll to D1 in one batch, and store the raw feed in R2 whenever the set of alerts changes.

The renderer (`*/1 * * * *`) builds the page and every API response from one load of the data, and stores them in the `rendered` table. The homepage and three JSON routes each read one stored row. Station, incident, CSV and weekly views use indexed archive queries. The two schedules run as separate invocations, so each gets its own CPU budget.

### Rules that keep the history honest

- **Only healthy polls change outages.** A poll is healthy if the fetch returned HTTP 200, the feed decoded, and its timestamp is less than 3 minutes old. A failed or stale poll is recorded in `polls` and changes nothing, so an outage never looks fixed just because the feed was down.
- **Gaps are flagged, not hidden.** If the last healthy poll is more than 5 minutes old, every episode already open or first seen on the resumed reading gets `uncertain = 1`.
- **Scheduled outages wait.** The TTC lists planned work before it starts. An alert only opens an outage once its active period has begun.
- **Edits don't double-count.** If the TTC edits an alert's text, the outage keeps its start time and distinct wording is retained in `alert_versions`. The change log also captures a return to previously seen wording. A new TTC alert ID starts a separate episode.
- **Duplicate runs are harmless.** Each poll is keyed by its scheduled minute, and the whole poll is one D1 transaction. A second run for the same minute fails its insert and changes nothing.
- **Changes are detected from the alerts, not the bytes.** The TTC regenerates the feed every 30 seconds, so the raw file always differs. The collector hashes the alerts themselves.
- **Raw data is kept.** Snapshots are stored in R2 by content hash (`snapshots/<hash>.pb`), and every row in `polls` records which hash was live. If the outage logic changes, the history can be rebuilt from R2. Feeds that fail to decode are kept under `failed/`.

The API uses Unix seconds. The first active and first inactive readings bracket the public notice. An active period can expire while a notice remains published. Physical failure and repair times are unknown.

### Tables

| Table            | One row per                                                                                                |
| ---------------- | ---------------------------------------------------------------------------------------------------------- |
| `polls`          | cron minute: HTTP status, feed timestamp, alert count, content hash, healthy or not, error                 |
| `outages`        | outage: station, device, alert text, the TTC's reported start and end, observed start and end, `uncertain` |
| `alert_versions` | distinct version of an alert, including scheduled ones not yet active                                      |
| `poll_hours`     | hour: healthy and unhealthy readings, so 24-hour coverage costs 24 row reads                               |
| `rendered`       | public path: the stored page or JSON body, when it was rendered, and the newest reading it reflects        |

The schema is in [`migrations/`](migrations/).

### API

| Route                     | Returns                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------- |
| `GET /`                   | station lookup, active notices, recently ended alerts and data links                     |
| `GET /api/status`         | last poll, last healthy poll, polls and healthy polls in the last 24 hours, open outages |
| `GET /api/outages/open`   | outages the TTC is reporting right now                                                   |
| `GET /api/outages/recent` | outages open now or ended in the last 7 days                                             |

These four routes use the last successful render. JSON responses include Last-Modified and, when available, X-Last-Healthy-Reading. The page updates "Last reading … ago" at request time, and it warns if the stored page itself stops updating.

### Permanent records

- `/stations/Castle%20Frank` lists recorded incidents newest first and links older pages. Optional `from` and `to` select episodes overlapping the inclusive Toronto dates. A station without notices may still have had unreported equipment issues.
- `/stations/Castle%20Frank/export.csv` accepts the same dates and streams the full selection with UTC timestamps, the latest active wording, citation URL, gap flag and licence.
- `/incidents/35` identifies an archive episode by its existing database ID. Each page separates TTC dates from observation times, lists observed revisions and coverage gaps, and retains earlier records after the recent API window. Castle Frank has TTC-sourced directions for its two mapped elevator paths.
- `/weekly?through=YYYY-MM-DD` summarizes elevator notices over seven completed Toronto calendar days, including overlapping device notices and coverage. Omit the date for the latest complete window.

Apply migrations in order before updating the Worker. Existing episode IDs survive migration. Early revision history exposes the first sighting of each distinct version. Old closed records have no recorded closure reason.

## Develop

Requires Node.js 22.23+, 24.22+ or 26.12+.

```sh
npm install
npm test           # runs in the Workers runtime with local D1 and R2
npm run check      # format, lint and typecheck
```

To run the collector locally against the live feed:

```sh
npm run dev                       # starts the dev server on port 5173
npm run db:local                  # applies migrations/ to the local database
curl 'http://localhost:5173/cdn-cgi/local/scheduled?cron=*+*+*+*+*'      # one poll
curl 'http://localhost:5173/cdn-cgi/local/scheduled?cron=*/1+*+*+*+*'    # one render
open http://localhost:5173/
```

Local development does not run the crons automatically. Each `curl` above runs one job. You can also trigger them from Local Explorer at `/cdn-cgi/local/explorer`.

## Deploy

The collector targets the Workers Free plan:

- About 2,880 cron runs a day.
- Several thousand D1 rows written a day, and well under a million rows read.
- Station archive and export traffic adds D1 reads.
- A few snapshots a day in R2.

The tight limit is 10 ms of CPU per run. The first production polls measured 6–9 ms. If polls start failing for CPU, the $5 Workers Paid plan raises the limit. `npx cf observability tail --worker ttc-elevator-history` streams each run with its CPU time.

On the Free plan, hitting a limit causes errors, not charges. R2 is pay-as-you-go above its free tier, but nothing public reads from or writes to the bucket. The remaining shared limit is 100,000 requests a day per account, and the crons count toward it. A flood bigger than that would pause collection until midnight UTC. If that ever matters, move to Workers Paid and set a spending limit.

### Automatic deploys

GitHub Actions ([`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)) runs the checks and tests on every pull request. Each push to `main` runs them again, applies new database migrations, then deploys. It needs two repository secrets: `CLOUDFLARE_API_TOKEN` (a token that can edit Workers, D1 and R2) and `CLOUDFLARE_ACCOUNT_ID`.

To set up a new account, create the database and its schema before the first deploy, so the cron never runs against an empty database:

```sh
npx cf auth login
npx cf d1 create --name ttc-elevator-history --primary-location-hint enam
```

Copy the database UUID from the output into `cloudflare.config.ts` (`bindings.d1({ name: "ttc-elevator-history", id: "<uuid>" })`), then:

```sh
npx cf d1 migrations apply <uuid>
npx cf deploy      # creates the R2 bucket and starts the cron
```

`cf deploy` doesn't write the IDs of resources it creates back to the config. `npx cf d1 list` shows the database ID again if you need it.

## Data licence

Contains information licensed under the [Open Government Licence – Toronto](https://open.toronto.ca/open-data-licence/). The [City dataset record](https://open.toronto.ca/dataset/ttc-gtfs-realtime-gtfs-rt/) lists planned and unplanned elevator and escalator alerts. The project is unofficial.

## Next

- Rebuild the `outages` table from R2 snapshots, to test the outage logic against real history.
- Spot-check counts against the per-line outage counts on ttc.ca.
- An optional second collector on another machine, to measure each collector's gaps.

## Credits

- Accessibility icon: [Ontario Design System](https://github.com/ongov/ontario-design-system), Apache License 2.0 (`licenses/ontario-design-system-Apache-2.0.txt`).
- Elevator pictogram: AIGA/DOT Symbol Signs, public domain, from [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Aiga_elevator_inv.svg).
- Font: [Overpass](https://github.com/RedHatOfficial/Overpass), SIL Open Font License (`public/fonts/OFL-overpass.txt`).
- Station-to-line table: [Wikipedia's list of Toronto subway stations](https://en.wikipedia.org/wiki/List_of_Toronto_subway_stations), CC BY-SA 4.0 (`data/station-lines.json` records the revision).
