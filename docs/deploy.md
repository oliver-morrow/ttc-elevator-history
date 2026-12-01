# Deploying

## Automatic deploys

[`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml) runs `npm run check`, `npm test` and a dry-run deploy on every pull request. A push to `main` runs the same checks, applies new D1 migrations, then deploys. Migrations go first so new code never runs against an old schema.

The workflow needs two repository secrets: `CLOUDFLARE_API_TOKEN` (a token that can edit Workers, D1 and R2) and `CLOUDFLARE_ACCOUNT_ID`.

## Setting up a new account

Create the database and its schema before the first deploy, so the cron never runs against an empty database:

```sh
npx cf auth login
npx cf d1 create --name ttc-elevator-history --primary-location-hint enam
```

Copy the database UUID from the output into `cloudflare.config.ts` (`bindings.d1({ name: "ttc-elevator-history", id: "<uuid>" })`), and into the migration step in `deploy.yml` and the `db:local` script in `package.json`. Then:

```sh
npx cf d1 migrations apply <uuid>
npx cf deploy      # creates the R2 bucket and starts the cron
```

`cf deploy` doesn't write the IDs of resources it creates back to the config. `npx cf d1 list` shows the database ID again if you need it.

## Workers Free plan

The project is meant to run on the Workers Free plan. It makes about 2,880 cron runs a day, writes several thousand D1 rows a day, and reads well under a million. Station pages and CSV exports add D1 reads. R2 gets a few snapshots a day.

The tight limit is 10 ms of CPU per run. The first production polls measured 6 to 9 ms. If polls start failing for CPU, the $5 Workers Paid plan raises the limit. This streams each run with its CPU time:

```sh
npx cf observability tail --worker ttc-elevator-history
```

On the Free plan, hitting a limit causes errors, not charges. R2 is pay-as-you-go above its free tier, but nothing public reads from or writes to the bucket. The other shared limit is 100,000 requests a day per account, and the crons count toward it. A flood of traffic bigger than that would pause collection until midnight UTC. If that ever matters, move to Workers Paid and set a spending limit.
