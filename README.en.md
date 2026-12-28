# 4lytics

Web analytics dashboard for traffic, conversions and performance. Compare the sources behind a campaign, follow each funnel step and see load times measured in visitors' browsers.

The project is live and in use.

[![CI](https://github.com/pedrocatapano/4lytics/actions/workflows/ci.yml/badge.svg)](https://github.com/pedrocatapano/4lytics/actions/workflows/ci.yml)

**[Open the demo](https://pedrocatapano.github.io/4lytics/)** · [Features](#features) · [Run locally](#run-locally) · [Architecture](#architecture) · [Tests](#tests) · [Português](README.md)

![Traffic overview in the demo](docs/images/overview.png)

*The dashboard and the detailed guides are in Brazilian Portuguese.*

## Demo

The [public demo](https://pedrocatapano.github.io/4lytics/) opens without signing in and uses fictional data. The dashboard API and PostgreSQL run in your browser through WebAssembly, so the first visit downloads the database. It has no collector and no real authentication, and reloading the page discards any changes.

1. In [Campanhas](https://pedrocatapano.github.io/4lytics/#campanhas) (campaigns), compare the two sources of `lancamento`.
2. In [Metas e funis](https://pedrocatapano.github.io/4lytics/#metas) (goals and funnels), select **Início do período de teste** to see how many sessions entered the funnel and how many had a confirmed conversion.
3. In [Comparativos](https://pedrocatapano.github.io/4lytics/#comparativos) (comparisons), compare two periods of completed days.
4. In [Sessões e IPs](https://pedrocatapano.github.io/4lytics/#acessos) (sessions and IPs), filter by region on the map and open a session to check its views, clicks and active time.
5. In [Observabilidade](https://pedrocatapano.github.io/4lytics/#desempenho) (observability), pick one device type at a time and see how the metrics change.

| [Geography](docs/images/geo.png) | [Performance](docs/images/performance.png) |
| --- | --- |
| ![Geographic map](docs/images/geo.png) | ![Performance metrics](docs/images/performance.png) |

## Features

| Area | What it offers |
| --- | --- |
| Traffic | Daily series, page and source rankings, [period comparison](docs/comparativos.md) and CSV export |
| [Campaigns](docs/campanhas.md) | Catalog of UTM combinations, with sessions, contacts and conversion rate by campaign, source or medium |
| [Goals and funnels](docs/metas.md) | Sequences of two to five steps, with outcomes reported by the site and conversions confirmed by the owner |
| [Behavior](docs/comportamento.md) | Active time, engagement, scroll depth, [pages, sections and paths](docs/paginas.md) |
| [Sessions and IPs](docs/acessos.md) | Session history, filters and a map by country and region, for the owner only |
| [Performance](docs/desempenho.md) | LCP, INP and CLS at the 75th percentile, load times and browser errors |
| [Infrastructure](docs/infraestrutura.md) | API, database and collector checks, with a storage estimate |
| [Sites](docs/instalacao.md) | Origin and code registration, SDK generation for HTML or React and installation checks |

## Stack

| Layer | Technologies |
| --- | --- |
| Dashboard | React, TypeScript and Vite |
| SDK | TypeScript, `web-vitals` and esbuild |
| APIs | Cloudflare Workers, Hono and Zod |
| Data | PostgreSQL with row-level security (RLS), Hyperdrive when hosted and PGlite when local |
| Authentication | Supabase Auth with a second factor (TOTP) |
| Tests | Vitest, Playwright and GitHub Actions |

## Run locally

Use Node.js 24 and npm. The collector runs on your machine and the in-memory PostgreSQL uses PGlite. No external account or API key is required.

~~~sh
git clone https://github.com/pedrocatapano/4lytics.git
cd 4lytics
npm ci
npm start
~~~

1. Open the [empty dashboard](http://127.0.0.1:4174/).
2. On the [test page](http://127.0.0.1:4174/visita), allow measurement and interact with the page.
3. Refresh the dashboard and find the visit under **Sessões e IPs**. Restarting discards the local database.

For a dashboard already filled with fictional data, run `npm run demo` and open the [local sample store](http://127.0.0.1:4175/). The [demo](#demo) walkthrough applies to it as well.

## Architecture

~~~mermaid
flowchart LR
  SDK[Browser SDK] -->|Event batches| C[Collection API]
  C -->|Restricted writes| PG[(PostgreSQL)]
  UI[React dashboard] -->|Sign-in and second factor| Auth[Supabase Auth]
  UI -->|Access token| A[Admin API]
  A -->|Public keys to validate the token| Auth
  A -->|Workspace-scoped queries| PG
~~~

The diagram shows the hosted environment. The [collector](services/collector/app.ts) receives events from the sites. The browser signs in directly with Supabase Auth, and the [admin API](services/admin/api.ts) validates the token and checks which workspaces the account can access before querying data. In local mode, test profiles replace Supabase.

### Technical decisions

| Question | Implementation | How to verify |
| --- | --- | --- |
| What if the response is lost after a write? | The [SDK](packages/tracker-sdk/index.ts) retries once with the same identifiers, and the database uses them to avoid duplicates. | [SDK retry tests](tests/tracker.test.ts) and [deduplication over HTTP](tools/smoke.ts) |
| Who can see the full IP? | The system [encrypts addresses](services/address.ts) and [database policies](database/migrations/012_access_records.sql) restrict reads to the workspace owner. | [Access tests](tests/access.test.ts) |
| How should days without data be read? | The [period comparison](apps/dashboard/trends.ts) flags days without data and omits the change when coverage is incomplete. Counts alone cannot tell a lack of traffic from a collection failure. | [Gap tests](tests/trends.test.ts) |
| How does the collector handle traffic spikes? | It validates batches, applies a per-site limit and responds with HTTP 429 when the quota is exceeded. | [Local load test](tools/budget-test.ts), with `node tools/budget-test.ts` |

## Tests

~~~sh
npm run check
npm test
npm run smoke
npx playwright install chromium
npm run test:browser
npm run test:dashboard
~~~

[Continuous integration](.github/workflows/ci.yml) also runs tests on a disposable PostgreSQL 17 instance and checks that the Workers bundle. The [native test](tools/postgres-test.ts) creates roles and tables. Run it only on an isolated instance.

## Connect a site

See the [SDK guide](docs/instalacao.md) and the [dashboard API](docs/painel.md). To [host 4lytics](docs/configuracao.md), configure your own [database and data retention](docs/banco.md), authentication, Worker connections, encryption keys and allowed origins. Use the demo profiles only on your local machine.

The SDK starts disabled. Session measurement can include the full IP. Read the [collection and access rules](docs/acessos.md) before enabling it. Location is approximate, and several people can share the same IP.

[MIT license](LICENSE) · [Map data sources](docs/acessos.md#distribuição-geográfica)
