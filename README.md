# TTC elevator history (unofficial)

The TTC publishes which elevators and escalators are out of service right now, but not how often they fail or for how long. This project records the TTC's public accessibility feed every minute and turns it into an outage history.

It is not affiliated with the TTC. All data comes from the TTC's [GTFS-RT accessibility feed](https://gtfsrt.ttc.ca/).

## How it works

A Cloudflare Worker runs on a one-minute Cron Trigger:

1. Fetch `https://gtfsrt.ttc.ca/alerts/accessibility?format=binary` and decode it (GTFS-RT protobuf).
2. Parse each alert's station and device from its header, for example `Castle Frank: Elevator 5D1L out of service ...`.
3. Compare the alerts that are active now with the outages already open in D1. A new alert opens an outage. An alert that has gone from the feed closes one.
4. Write the whole poll to D1 in one batch, and store the raw feed in R2 whenever the set of alerts changes.

### Rules that keep the history honest

- **Only healthy polls change outages.** A poll is healthy if the fetch returned HTTP 200, the feed decoded, and its timestamp is less than 3 minutes old. A failed or stale poll is recorded in `polls` and changes nothing, so an outage never looks fixed just because the feed was down.
- **Gaps are flagged, not hidden.** If the last healthy poll is more than 5 minutes old, every outage that was open across the gap gets `uncertain = 1`.
- **Scheduled outages wait.** The TTC lists planned work before it starts. An alert only opens an outage once its active period has begun.
- **Edits don't double-count.** If the TTC edits an alert's text, the outage keeps its start time and the new text is saved as another row in `alert_versions`.
- **Duplicate runs are harmless.** Each poll is keyed by its scheduled minute, and the whole poll is one D1 transaction. A second run for the same minute fails its insert and changes nothing.
- **Changes are detected from the alerts, not the bytes.** The TTC regenerates the feed every 30 seconds, so the raw file always differs. The collector hashes the alerts themselves.
- **Raw data is kept.** Snapshots are stored in R2 by content hash (`snapshots/<hash>.pb`), and every row in `polls` records which hash was live. If the outage logic changes, the history can be rebuilt from R2. Feeds that fail to decode are kept under `failed/`.

Times are unix seconds in UTC. An outage's observed start and end are the first polls that showed the change, so durations are accurate to about a minute. The history measures what the TTC reported, not what riders found at the station.

### Tables

| Table            | One row per                                                                                                |
| ---------------- | ---------------------------------------------------------------------------------------------------------- |
| `polls`          | cron minute: HTTP status, feed timestamp, alert count, content hash, healthy or not, error                 |
| `outages`        | outage: station, device, alert text, the TTC's reported start and end, observed start and end, `uncertain` |
| `alert_versions` | distinct version of an alert, including scheduled ones not yet active                                      |

The schema is in [`migrations/0001_init.sql`](migrations/0001_init.sql).

### API

| Route                            | Returns                                                                                  |
| -------------------------------- | ---------------------------------------------------------------------------------------- |
| `GET /`                          | the record page: summary, out of service now, back in service, station records, method   |
| `GET /api/status`                | last poll, last healthy poll, polls and healthy polls in the last 24 hours, open outages |
| `GET /api/outages/open`          | outages the TTC is reporting right now                                                   |
| `GET /api/outages/recent?days=7` | outages active in the last 1–31 days                                                     |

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
npm run db:local                  # in a second terminal: creates the local schema
curl 'http://localhost:5173/cdn-cgi/local/scheduled?cron=*+*+*+*+*'
open http://localhost:5173/
```

Local development does not run the cron automatically. Each `curl` above runs one poll. You can also trigger polls from Local Explorer at `/cdn-cgi/local/explorer`.

The page's fonts (Atkinson Hyperlegible Next and Mono) are self-hosted from `public/fonts/`.

## Deploy

Everything fits the Workers Free plan: about 1,440 cron runs and 1,500 D1 rows written a day, and a few snapshots a day in R2. The tight limit is 10 ms of CPU per run. The first production polls measured 6–9 ms. If polls start failing for CPU, the $5 Workers Paid plan raises the limit. `npx cf observability tail --worker ttc-elevator-history` streams each run with its CPU time.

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

## Before making it public

- The feed page shows a TTC copyright notice but no licence. Ask the TTC to confirm the data can be reused and published.
- Label the site unofficial, credit the feed, and don't use the TTC's logo or colours.
- Talk to riders who rely on elevators before publishing anything called a reliability score.

## Next

- Rebuild the `outages` table from R2 snapshots, to test the outage logic against real history.
- Per-device and per-station pages, and 30-day stats.
- Spot-check counts against the per-line outage counts on ttc.ca.
- A weekly report.
- An optional second collector on another machine, to measure each collector's gaps.
