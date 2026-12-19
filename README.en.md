# 4lytics

**[Launch live demo](https://pedrocatapano.github.io/4lytics/)** · Explore the dashboard without signing in. Data is synthetic and changes disappear on reload. The first visit downloads PostgreSQL in WebAssembly.

**Web analytics and observability** · [Português](README.md) · [Run locally](#run-locally) · [Architecture](#architecture)

[![CI](https://github.com/pedrocatapano/4lytics/actions/workflows/ci.yml/badge.svg)](https://github.com/pedrocatapano/4lytics/actions/workflows/ci.yml) · [MIT](LICENSE) · TypeScript · React · PostgreSQL · Cloudflare Workers

A traffic spike shows up on Monday. Which pages drove it? Did visitors reach the contact button? Was the site slower on mobile? 4lytics connects traffic comparisons, session journeys and browser performance in a single dashboard.

![Traffic dashboard showing page views over 14 days and acquisition sources](docs/images/overview.png)

*Local demo with synthetic data. The dashboard and detailed guides are in Brazilian Portuguese.*

## Run locally

Use Node.js 24 and npm. The local app starts a local collector and an in-memory PostgreSQL database via PGlite. No cloud account or API key is required.

~~~sh
git clone https://github.com/pedrocatapano/4lytics.git
cd 4lytics
npm ci
npm start
~~~

Open [the sample site](http://127.0.0.1:4174/visita), allow measurement and interact with it. Refresh [your dashboard](http://127.0.0.1:4174/). It starts with zero visits. Restarting clears the local database.

### Optional demo

For a populated dashboard, run `npm run demo` and open [the demo](http://127.0.0.1:4175/). This mode loads synthetic traffic. Try this short investigation.

1. In **Visão geral**, select a date range and compare completed days under **Comparativos**.
2. In **Sessões e IPs**, select a region and inspect a session's views, clicks and active time.
3. In **Observabilidade**, compare browser metrics across device sizes.

| [Geography](docs/images/geo.png) | [Web performance](docs/images/performance.png) |
| --- | --- |
| ![Geography](docs/images/geo.png) | ![Performance](docs/images/performance.png) |


## Architecture

~~~mermaid
flowchart LR
  SDK[Browser SDK] -->|Event batches| C[Collection API]
  C -->|Restricted writes| PG[(PostgreSQL)]
  UI[React dashboard] --> A[Admin API]
  A -->|Workspace-scoped queries| PG
  A --> Auth[Supabase Auth in hosted mode]
~~~

| Engineering question | Implementation | Evidence |
| --- | --- | --- |
| What if a request times out after a write? | The [SDK](packages/tracker-sdk/index.ts) reuses event IDs on retry. The database deduplicates them. | [HTTP replay test](tools/smoke.ts) |
| Who can read a visitor's IP? | [Address encryption and lookup](services/address.ts) plus [owner-scoped database policies](database/migrations/012_access_records.sql). | [Access tests](tests/access.test.ts) |
| How do reports handle missing days? | [Period comparison](services/reports/comparison.ts) tracks data coverage alongside changes. | [Comparison tests](tests/comparison.test.ts) |
| How does the collector handle bursts? | Validated batches, per-site limits and backpressure via HTTP 429. | [Local load test](tools/budget-test.ts) |

## Verification

~~~sh
npm run check
npm test
npm run smoke
npx playwright install chromium
npm run test:browser
npm run test:dashboard
~~~

[CI](.github/workflows/ci.yml) also exercises a disposable PostgreSQL 17 instance. The [native test](tools/postgres-test.ts) creates roles and tables and requires an isolated database.

## Integrating a site

Start with the [SDK guide](docs/instalacao.md), [collector](services/collector/app.ts) and [dashboard API](docs/painel.md). For [hosted use](docs/configuracao.md), configure your own [database and retention](docs/banco.md), authentication, Worker bindings, encryption keys and allowed origins. Local demo identities are for loopback use only.

The SDK starts disabled. Session tracking can process full IP addresses. Review [data collection and access](docs/acessos.md) before enabling it. Location is approximate, and an IP address can represent several people.

[MIT license](LICENSE) · [Map data and sources](docs/acessos.md)
