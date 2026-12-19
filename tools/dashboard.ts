import { seedDemo } from './examples.ts'
import { getConnInfo } from '@hono/node-server/conninfo'
import { randomBytes } from 'node:crypto'
import { addressVault } from '../services/address.ts'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { adminApi, type Transaction } from '../services/admin/api.ts'
import { sandbox, workspace, site, viewer } from './sandbox.ts'

const testing = process.argv.includes('--test')
const preview = process.argv.includes('--preview')
const alternate = process.argv.includes('--alternate')
const requested = process.argv.find((arg) => arg.startsWith('--port='))
const port = testing
  ? 4274
  : requested
    ? Number(requested.slice(7))
    : alternate
      ? 4176
      : preview
        ? 4175
        : 4174
if (!Number.isInteger(port) || port < 1024 || port > 60921) throw Error('Porta inválida.')
const ingestPort = port + 4614
const host = '127.0.0.1:' + port
const clean = process.argv.includes('--empty')
const vault = addressVault(randomBytes(32).toString('hex'))
const { db, app: collector } = await sandbox({
  vault,
  peer: (ctx) => {
    const ip = getConnInfo(ctx).remote.address
    return ip ? { ip } : undefined
  },
})
const owner = crypto.randomUUID()
const tx: Transaction = (run) => db.transaction((conn) => run((q, params) => conn.query(q, params)))
await db.query("INSERT INTO analytics.memberships VALUES ($1,$2,'owner')", [workspace, owner])
await db.query('UPDATE analytics.workspaces SET name=$1', [clean ? 'Local' : 'Equipe de teste'])
await db.query('UPDATE analytics.sites SET name=$1', [clean ? 'Site local' : 'Loja de exemplo'])
if (clean) await db.query('DELETE FROM analytics.origins')
else await db.query("UPDATE analytics.origins SET origin='https://loja.example'")
await db.query('INSERT INTO analytics.origins VALUES ($1,$2)', [site, 'http://' + host])
if (clean) {
  await db.query('DELETE FROM analytics.catalog')
  await db.query(
    "INSERT INTO analytics.catalog(site_id,kind,dimension) VALUES ($1,'page_view','inicio'),($1,'section_view','projetos')",
    [site],
  )
} else {
  await seedDemo(db, site, vault, testing, preview || testing)
}

// Somente em loopback, com banco descartável. Nenhum login real é aceito aqui.
const app = new Hono()
const sessions = new Map<string, { user: string; until: number }>()
const cookie = 'ap_demo_' + port
app.use('*', async (c, next) => {
  if (c.req.header('host') !== host) return c.body(null, 403)
  if (!['GET', 'HEAD'].includes(c.req.method) && c.req.header('origin') !== 'http://' + host)
    return c.body(null, 403)
  c.header('Cache-Control', 'no-store')
  c.header(
    'Content-Security-Policy',
    `default-src 'self'; img-src 'self' data: blob:; connect-src 'self' http://127.0.0.1:${ingestPort}; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; style-src 'self' 'unsafe-inline'`,
  )
  c.header('X-Content-Type-Options', 'nosniff')
  await next()
})
app.get('/api/config', (c) => c.json({ mode: 'demo', clean, collector: 'http://127.0.0.1:' + ingestPort }))
app.post('/api/session/:role', (c) => {
  const role = c.req.param('role')
  if (role !== 'owner' && role !== 'viewer') return c.body(null, 400)
  sessions.delete(getCookie(c, cookie) ?? '')
  for (const [key, value] of sessions) if (value.until <= Date.now()) sessions.delete(key)
  if (sessions.size >= 100) return c.body(null, 429)
  const id = crypto.randomUUID()
  sessions.set(id, { user: role === 'owner' ? owner : viewer, until: Date.now() + 1800000 })
  setCookie(c, cookie, id, { httpOnly: true, sameSite: 'Strict', path: '/api', maxAge: 1800 })
  return c.body(null, 204)
})
app.delete('/api/session', (c) => {
  sessions.delete(getCookie(c, cookie) ?? '')
  deleteCookie(c, cookie, { path: '/api' })
  return c.body(null, 204)
})
app.route(
  '/api/v1',
  adminApi(
    async (request) => {
      const id = request.headers
        .get('cookie')
        ?.split(';')
        .map((s) => s.trim())
        .find((s) => s.startsWith(cookie + '='))
        ?.slice(cookie.length + 1)
      const session = id && sessions.get(id)
      return session && session.until > Date.now() ? session.user : null
    },
    tx,
    (signal) =>
      fetch('http://127.0.0.1:' + ingestPort + '/health', { signal, redirect: 'error', cache: 'no-store' }),
    vault,
  ),
)
if (clean || testing) {
  app.get('/visita', (c) =>
    c.html(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>4lytics · Visita local</title><style>body{background:#0b0e12;color:#edf1f5;font:16px/1.55 system-ui;margin:12vh auto;padding:22px;max-width:580px}button{background:#48dbb5;border:none;padding:12px 18px;border-radius:6px;font-weight:600;cursor:pointer}button:disabled{opacity:.5}small{color:#99a7b8}h1{font-size:26px}</style>
    <small>4lytics / Ambiente local</small><h1>Visita de teste</h1>
    <p>Ao autorizar, o painel local registra o IP da conexão, horários, cliques e tempo ativo nesta página. Os dados ficam na memória do servidor local até a reinicialização.</p>
    <button id="start">Autorizar esta visita</button>
    <details hidden><summary>Projetos</summary><p>Esta seção está visível. Abra e feche para medir o tempo ativo.</p></details>
    <p><button hidden id="end">Encerrar medição</button></p><p role="status"></p>
    <script type="module" src="/visita.js"></script></html>`),
  )
  app.get('/visita.js', (c) =>
    c.body(
      `import { createTracker } from '/sdk/v1/tracker.js'
    const tracker=createTracker({siteId:'${site}',collector:'http://127.0.0.1:${ingestPort}',measureVisits:true,measureNavigation:true})
    const start=document.querySelector('#start'), end=document.querySelector('#end'), section=document.querySelector('details'), message=document.querySelector('[role=status]')
    start.onclick=async()=>{
      start.disabled=true
      tracker.setConsent(true)
      tracker.track({type:'page_view',page:'inicio'})
      await tracker.flush()
      if(tracker.delivery?.status!=='accepted'){tracker.destroy();message.textContent='Falha ao registrar a visita. Confira a coleta e o catálogo.';return}
      start.hidden=true
      end.hidden=section.hidden=false
      message.textContent='Visita registrada. Atualize o painel para consultar.'
    }
    section.ontoggle=()=>section.open?tracker.track({type:'section_view',section:'${clean ? 'projetos' : 'destaques'}'}):tracker.leaveSection('${clean ? 'projetos' : 'destaques'}')
    end.onclick=async()=>{
      end.disabled=true
      await tracker.finish()
      section.hidden=end.hidden=true
      message.textContent='Medição encerrada. Atualize o painel para conferir os dados recebidos.'
    }
  `,
      200,
      { 'Content-Type': 'text/javascript' },
    ),
  )
}
app.get('/favicon.ico', (c) => c.body(null, 204))
app.use('*', serveStatic({ root: './dist/web' }))
const dashboard = serve({ fetch: app.fetch, hostname: '127.0.0.1', port }, () =>
  console.log('Painel local http://' + host),
)
const ingest = serve({ fetch: collector.fetch, hostname: '127.0.0.1', port: ingestPort })
function stop() {
  ingest.close()
  dashboard.close(() => void db.close())
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
