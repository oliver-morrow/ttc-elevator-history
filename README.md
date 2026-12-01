# TTC elevator and escalator alert archive

Live site: https://ttc.toronnoh.ca/

The TTC has a live feed of elevator and escalator alerts, but it only shows what's out of service right now. When an alert is cleared, it's gone. The TTC does publish overall availability numbers in its performance reports, but those don't tell you which elevator at which station was out, or for how long.

This project keeps that history. It checks the TTC's feed every minute and records each alert: the wording and dates the TTC published, and when the alert appeared and disappeared. Every outage gets a permanent page you can link to.

It's an unofficial side project and isn't affiliated with the TTC. All data comes from the TTC's [GTFS-RT accessibility feed](https://gtfsrt.ttc.ca/).

## What you can do with it

- Look up a station and see every alert recorded there, newest first. You can narrow it to a date range or download it as CSV.
- Open a single outage to see the TTC's notice, its dates, and how its wording changed.
- Read a weekly summary: how many elevator outages there were, how many were breakdowns, the median outage length, the longest one, and a day-by-day timeline of every elevator.
- Get the current alerts as JSON.

## How it works

It's a Cloudflare Worker written in TypeScript, with a D1 database and an R2 bucket. Two cron jobs run every minute.

The collector:

1. Fetches the GTFS-RT feed from `https://gtfsrt.ttc.ca/alerts/accessibility?format=binary` and decodes it.
2. Reads the station and device from each alert's header, for example `Castle Frank: Elevator 5D1L out of service ...`.
3. Compares the active alerts with the outages already open in D1. A new alert opens an outage. An alert that's gone from the feed closes one.
4. Writes the whole poll to D1 in one batch. If the set of alerts changed, it also saves the raw feed to R2.

The renderer builds the home page and the JSON API responses and stores them in a `rendered` table. A visit to those pages reads one row, so traffic can't use up the daily D1 reads the collector needs. Station, incident, CSV and weekly pages query the archive directly. The two jobs run as separate invocations, so each gets its own CPU budget.

### Keeping the history accurate

The feed sometimes fails and polls can be missed, so a few rules keep bad data out:

- Only a healthy poll can open or close an outage. Healthy means the fetch returned HTTP 200, the feed decoded, and its timestamp is no more than 3 minutes old. A failed poll is logged and changes nothing, so a broken feed can't make an elevator look fixed.
- If the feed suddenly comes back empty while 5 or more outages are open, the collector waits for a second, newer empty feed before closing them.
- If there's no healthy poll for more than 5 minutes, the gap is recorded. Outages that were open during the gap, or first seen right after it, are marked uncertain.
- The TTC lists planned work before it starts. An alert only opens an outage once its active period has begun.
- If the TTC edits an alert, the outage keeps its start time and each version of the wording is saved. A new TTC alert ID starts a new outage.
- Each poll is keyed by its scheduled minute and written in one transaction. If the cron fires twice for the same minute, the second run fails its insert and changes nothing.
- The TTC regenerates the feed about every 30 seconds, so the raw file is always different. The collector hashes the alerts themselves to tell whether anything really changed.
- Each distinct feed is saved to R2 by its hash (`snapshots/<hash>.pb`), and every poll records which one was live. If the outage logic changes, the history can be rebuilt from R2. Feeds that fail to decode are kept under `failed/`.

The times are when the archive saw an alert appear and disappear, not when an elevator actually broke or was fixed. Those aren't known. A station with no alerts may still have had problems that weren't reported.

### Main tables

| Table            | One row per                                                                                     |
| ---------------- | ----------------------------------------------------------------------------------------------- |
| `polls`          | cron minute: HTTP status, feed timestamp, alert count, content hash, healthy or not, error      |
| `outages`        | outage: station, device, alert text, the TTC's start and end, observed start and end, uncertain |
| `alert_versions` | distinct version of an alert, including scheduled ones that aren't active yet                   |
| `coverage_gaps`  | gap of more than 5 minutes between healthy polls                                                |
| `poll_hours`     | hour: healthy and unhealthy polls, so 24-hour coverage costs 24 row reads instead of 1,440      |
| `rendered`       | pre-rendered page or JSON body, when it was rendered, and the newest healthy poll it reflects   |

The full schema, with comments, is in [`migrations/`](migrations/).

### Routes

| Route                         | Returns                                                                                                       |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `/`                           | station lookup, current alerts, recently ended alerts and data links                                          |
| `/stations/<name>`            | every outage recorded at a station, newest first. `from` and `to` take Toronto dates.                         |
| `/stations/<name>/export.csv` | the same list as CSV, with UTC times, a link to each outage, the gap flag and the licence                     |
| `/incidents/<id>`             | one outage: the TTC's notice and dates, when the archive saw it, gaps and wording changes                     |
| `/weekly?through=YYYY-MM-DD`  | weekly summary of elevator outages over the 7 days ending on that date. Leave out the date for the latest one |
| `/api/status`                 | last poll, last healthy poll, poll counts for the last 24 hours, open outages                                 |
| `/api/outages/open`           | outages the TTC is reporting right now                                                                        |
| `/api/outages/recent`         | outages open now or ended in the last 7 days                                                                  |

JSON times are Unix seconds. API responses include `Last-Modified` and, when there's been a healthy poll, `X-Last-Healthy-Reading`. Incident pages for Castle Frank also show the TTC's directions for getting around a broken elevator.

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

The crons don't run on their own locally. Each `curl` runs one job. You can also trigger them from Local Explorer at `/cdn-cgi/local/explorer`.

## Deploy

GitHub Actions ([`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)) runs the checks and tests on every pull request. A push to `main` runs them again, applies any new database migrations, deploys, then checks that https://ttc.toronnoh.ca answers. You can also deploy `main` by hand from the Actions tab. The deploy token needs Workers Scripts, D1 and R2 write access on the account, and Workers Routes write access on the `toronnoh.ca` zone for the custom domain.

Setting up a new Cloudflare account, and notes on staying within the Workers Free plan, are in [`docs/deploy.md`](docs/deploy.md).

## Data licence

Contains information licensed under the [Open Government Licence – Toronto](https://open.toronto.ca/open-data-licence/). The [City dataset record](https://open.toronto.ca/dataset/ttc-gtfs-realtime-gtfs-rt/) lists planned and unplanned elevator and escalator alerts. The project is unofficial.

## Next

- Rebuild the `outages` table from the R2 snapshots, to test the outage logic against real history.
- Spot-check counts against the per-line outage counts on ttc.ca.
- Run a second collector on another machine, to measure each collector's gaps.

## Credits

- Accessibility icon: [Ontario Design System](https://github.com/ongov/ontario-design-system), Apache License 2.0 (`licenses/ontario-design-system-Apache-2.0.txt`).
- Elevator pictogram: AIGA/DOT Symbol Signs, public domain, from [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Aiga_elevator_inv.svg).
- Font: [Overpass](https://github.com/RedHatOfficial/Overpass), SIL Open Font License (`public/fonts/OFL-overpass.txt`).
- Station-to-line table: [Wikipedia's list of Toronto subway stations](https://en.wikipedia.org/wiki/List_of_Toronto_subway_stations), CC BY-SA 4.0 (`data/station-lines.json` records the revision).
