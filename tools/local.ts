import { serve } from '@hono/node-server'
import { build } from 'esbuild'
import { Hono } from 'hono'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dailySummary } from '../services/reports/summary.ts'
import { sandbox, origin as normalOrigin, site, viewer } from './sandbox.ts'

// Isolado do Worker. Tanto a identidade quanto os dados são sintéticos.
const { db, app: collector } = await sandbox()
const testing = process.argv.includes('--test')
const origin = testing ? 'http://127.0.0.1:4273' : normalOrigin
const port = testing ? 8887 : 8787
const collectorOrigin = 'http://127.0.0.1:' + port
if(testing) await db.query('UPDATE analytics.origins SET origin=$1 WHERE site_id=$2',[origin,site])
const lab = new Hono()
const source = (file: string) => new URL('../apps/lab/' + file, import.meta.url)
const [html, css, script] = await Promise.all([
  readFile(source('index.html'), 'utf8'),
  readFile(source('style.css'), 'utf8'),
  build({ entryPoints: [fileURLToPath(source('main.ts'))], write: false, format: 'esm', bundle: true, define:{ COLLECTOR_ORIGIN:JSON.stringify(collectorOrigin) } }),
])
lab.use('*', async (c, next) => {
  if (c.req.header('host') !== new URL(origin).host) return c.body(null, 403)
  c.header('Cache-Control', 'no-store')
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Content-Security-Policy',
    "default-src 'self'; connect-src 'self' " + collectorOrigin + "; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
  await next()
})
lab.get('/', c => c.html(html))
lab.get('/style.css', c => c.body(css, 200, { 'Content-Type': 'text/css; charset=utf-8' }))
lab.get('/main.js', c => c.body(script.outputFiles[0].text, 200, { 'Content-Type': 'text/javascript; charset=utf-8' }))
lab.get('/favicon.ico', c => c.body(null, 204))
lab.get('/summary', async c => {
  const { rows } = await db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE analytics_reader')
    await tx.query("SELECT set_config('analytics.user_id', $1, true)", [viewer])
    return tx.query(dailySummary, [site])
  })
  return c.json({ siteId: site, rows })
})
lab.onError((_, c) => c.json({ error: 'unavailable' }, 503))

const servers: ReturnType<typeof serve>[] = []
async function listen(app: Hono, port: number) {
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port })
  servers.push(server)
  await once(server, 'listening')
}
async function stop() {
  await Promise.all(servers.map(server => new Promise<void>(resolve => server.close(() => resolve()))))
  await db.close()
}
try {
  await listen(collector, port)
  await listen(lab, Number(new URL(origin).port))
  console.log('Laboratório de dados sintéticos em ' + origin + ' · Ctrl+C para encerrar')
  console.log('Coletor em ' + collectorOrigin + '/v1/sites/' + site + '/events')
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
} catch (error) {
  await stop()
  throw error
}
