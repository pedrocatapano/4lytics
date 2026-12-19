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
  await seedExamples()
  if (preview || testing) await seedAccessExamples()
}

// Somente na prévia e nos testes locais. Os IPs de documentação são fictícios.
async function seedAccessExamples() {
  const examples = [
    ['192.0.2.18', 'São Paulo', 'SP', 'BR'],
    ['198.51.100.47', 'Curitiba', 'PR', 'BR'],
    ['203.0.113.52', 'Fortaleza', 'CE', 'BR'],
    ['192.0.2.74', 'Belo Horizonte', 'MG', 'BR'],
    ['198.51.100.92', 'Porto Alegre', 'RS', 'BR'],
    ['203.0.113.126', 'Rio de Janeiro', 'RJ', 'BR'],
    ['2001:db8::16', 'Recife', 'PE', 'BR'],
    ['192.0.2.33', 'Lisboa', 'Lisboa', 'PT'],
    ['198.51.100.6', 'Porto', 'Porto', 'PT'],
    ['203.0.113.40', 'Austin', 'Texas', 'US'],
    ['203.0.113.12', 'Seattle', 'Washington', 'US'],
    ['192.0.2.50', 'Boston', 'Massachusetts', 'US'],
    ['192.0.2.65', 'Berlim', 'Berlim', 'DE'],
    ['2001:db8::25', 'Tóquio', 'Tóquio', 'JP'],
    ['198.51.100.115', null, null, null],
  ] as const
  const visits = await db.query<{ id: string }>(
    `SELECT id FROM analytics.visits WHERE site_id=$1 AND campaign_id IS NULL ORDER BY started_at DESC LIMIT $2`,
    [site, testing ? 15 : 30],
  )
  const ages = [
    0, 1, 1, 2, 2, 2, 4, 5, 7, 7, 9, 10, 10, 11, 12, 14, 14, 14, 14, 15, 16, 17, 17, 18, 19, 20, 20, 21, 21,
    22,
  ]
  for (const [i, { id }] of visits.rows.entries()) {
    const index = (i * 7) % examples.length
    const [ip, city, region, country] =
      i >= 15 && index === 2 ? ['203.0.113.87', 'Campinas', 'São Paulo', 'BR'] :
      i >= 15 && index === 4 ? ['192.0.2.89', 'Santos', 'SP', 'BR'] :
      i >= 15 && index === 6 ? ['198.51.100.95', 'Uberlândia', 'MG', 'BR'] : examples[index]
    const address = await vault.seal(site, id, { ip, city, region, country })
    await db.query(
      `UPDATE analytics.visits SET started_at=now()-($3::int*interval '1 minute')-active*interval '1 second',
      last_activity_at=now()-($3::int*interval '1 minute'),
      ended_at=CASE WHEN $4::boolean THEN now()-($3::int*interval '1 minute') END WHERE site_id=$1 AND id=$2`,
      [site, id, ages[i], i % 5 !== 0],
    )
    await db.query(
      `INSERT INTO analytics.access_records(site_id,visit_id,lookup,sealed,location_key,country_key,region_key,clicks)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [site, id, address.lookup, address.sealed, address.locationKey, address.countryKey, address.regionKey, 1 + ((i * 7 + 3) % 17)],
    )
  }
}

async function seedExamples() {
  await db.query(
    `
 INSERT INTO analytics.catalog(site_id,kind,dimension)
 SELECT $1::uuid,'page_view',name FROM unnest(ARRAY['inicio','catalogo','produto','carrinho','checkout','ajuda']) AS name
 UNION ALL
 SELECT $1::uuid,'section_view',name FROM unnest(ARRAY['destaques','ofertas','avaliacoes','entrega','perguntas']) AS name`,
    [site],
  )
  await db.query(
    `
  INSERT INTO analytics.daily_counts(site_id,day,kind,dimension,context_page,total)
  SELECT $1, (now() AT TIME ZONE 'UTC')::date - d, kind, dimension,context_page,
    greatest(1,floor((120 + 25*cos(d*1.41) + 20*sin(d*2.6) - d*0.32 + (d*49)%37)*weight*(1+0.21*sin(d*weight*2.71+weight)+0.10*cos(d*1.7+weight*17)))::int)
  FROM generate_series(0,180) d CROSS JOIN (VALUES
    ('page_view','inicio',NULL::text,0.29), ('page_view','catalogo','inicio',0.18),
    ('page_view','produto','catalogo',0.16), ('page_view','produto','inicio',0.08),
    ('page_view','carrinho','produto',0.10),('page_view','checkout','carrinho',0.07),
    ('page_view','ajuda','checkout',0.02),('page_view','ajuda','inicio',0.03),
    ('page_view','catalogo','produto',0.04),('page_view',NULL,NULL,0.03),
    ('section_view','destaques','inicio',0.15),('section_view','ofertas','catalogo',0.12),
    ('section_view','pricing','produto',0.11),('section_view','entrega','produto',0.05),
    ('section_view','avaliacoes','produto',0.09),('section_view','perguntas','ajuda',0.03),
    ('section_view','entrega','checkout',0.05),('section_view','ofertas','inicio',0.07),
    ('contact_clicked','email',NULL,0.08), ('custom','trial_started',NULL,0.16)
  ) AS dims(kind,dimension,context_page,weight)`,
    [site],
  )

  // Sessões fictícias agregadas. Sites criados no painel começam vazios.
  await db.query(
    `
  INSERT INTO analytics.visit_counts (site_id,day,device,source,depth,sessions,active_seconds,engaged,contacts)
  SELECT $1, (now() AT TIME ZONE 'UTC')::date - d, device, source, depth,
    count(*), sum(seconds), count(*) FILTER(WHERE seconds >= 10 OR intent),
    count(*) FILTER(WHERE intent)
  FROM (
    SELECT d,
      (ARRAY['mobile','desktop','desktop','mobile','desktop','tablet','mobile','mobile','desktop','mobile'])[(i*7+d)%10+1] AS device,
      (ARRAY['direct','search','social','linkedin','search','referral','direct','github','search','direct','social'])[(i*3+d)%11+1] AS source,
      (ARRAY[0,25,25,50,50,75,90,100,NULL])[(i*5+d)%9+1] AS depth,
      CASE WHEN (i+d)%4=0 THEN 3 ELSE 10+(i*17+d*31)%148 END AS seconds,
      (i+d)%13=0 AS intent
    FROM generate_series(0,180) d CROSS JOIN LATERAL generate_series(1,28+(d*29)%22+floor(11*exp(-d/50.0))::int) i
  ) seed GROUP BY d, device, source, depth`,
    [site],
  )

  // Amostras técnicas sintéticas por documento. Alguns valores faltam de propósito.
  await db.query(
    `
  INSERT INTO analytics.web_samples
    (site_id,id,received_at,revision,device,lcp,inp,cls,fcp,ttfb,load_ms,scripts,rejections,failures,tasks,resources,resource_ms)
  SELECT $1,gen_random_uuid(),now()-d*interval '24 hours',1,device,
    CASE WHEN i%11<>0 THEN paint END,
    CASE WHEN i%4<>0 THEN 48+(i*31+d*37)%162+extra/7 END,
    CASE WHEN i%13<>0 THEN 12+(i*47+d*41)%95 END,
    paint/2, 90+(i*47+d*31)%530, paint+500+(i*71)%980,
    (i%43=0)::int,(i%59=0)::int,((i+3*d)%29=0)::int,
    (i*5+d*9)%8, 23+i%29, (23+i%29)*(42+(i*7+d*13)%119)
  FROM (SELECT d,i,device,extra, (890+extra+(i*57)%1000+280*sin(d*1.3)+95*cos(d*0.5)+
         CASE WHEN d%11=3 THEN 900 ELSE 0 END)::int AS paint
    FROM generate_series(0,29) d CROSS JOIN LATERAL generate_series(1,57+(d*29)%42) i
    CROSS JOIN LATERAL (SELECT CASE WHEN i%10=0 THEN 'tablet' WHEN i%2=1 THEN 'mobile' ELSE 'desktop' END AS device,
       CASE WHEN i%2=1 THEN 650 ELSE 160 END AS extra) f) s`,
    [site],
  )

  // Exemplos recentes envelhecem com o relógio do banco. Não manter uma
  // simulação em execução nem inventar atividade quando a janela esvaziar.
  await db.query(
    `
  INSERT INTO analytics.visits(site_id,id,started_at,last_activity_at,device,source,active,views,depth,contact,journey)
  SELECT $1,gen_random_uuid(),now()-(i+6)*interval '40 seconds',now()-i*interval '13 seconds',
    (ARRAY['mobile','desktop','mobile','tablet','desktop','mobile'])[(i%6)+1],
    (ARRAY['direct','github','search','social','search','direct','linkedin','referral','search','direct'])[(i%10)+1],
    20+i*7,1+i%3,(ARRAY[0,25,50,75,90,100])[(i%6)+1],i%7=0,
    CASE WHEN i<=6 THEN jsonb_build_object(
      'revision',1,'first',entry.code,'last',entry.code,'limited',false,'sections','[]'::jsonb,
      'pages',CASE WHEN entry.code IS NULL THEN '[]'::jsonb ELSE
         jsonb_build_array(jsonb_build_object('page',entry.code,'seconds',20+i*7)) END) END
  FROM generate_series(1,30) i
  CROSS JOIN LATERAL (SELECT (ARRAY['inicio','catalogo','produto','produto','inicio',NULL])[i] AS code) entry`,
    [site],
  )
  await db.query(
    `
  INSERT INTO analytics.events(site_id,id,received_at,kind,dimension,context_page)
  SELECT $1,gen_random_uuid(),now()-d*interval '1 minute'-(i*7%49)*interval '1 second',
    CASE WHEN k=0 THEN 'contact_clicked' WHEN k=1 THEN 'custom'
         WHEN k<=5 THEN 'section_view' ELSE 'page_view' END,
    CASE WHEN k=0 THEN 'email' WHEN k=1 THEN 'trial_started'
         WHEN k<=5 THEN 'pricing' WHEN k<=9 THEN 'inicio' ELSE 'produto' END,
    CASE WHEN k BETWEEN 2 AND 5 THEN 'produto' WHEN k>9 THEN 'inicio' END
  FROM generate_series(0,29) d
  CROSS JOIN LATERAL generate_series(1,(8+4*sin(d*0.68)+3*cos(d*1.68)+d%4)::int) i
  CROSS JOIN LATERAL (SELECT (i*5+d*3)%14 AS k) v`,
    [site],
  )

  // Links de demonstração usam apenas códigos de campanha fictícios.
  await db.query(
    `INSERT INTO analytics.campaigns(site_id,id,campaign,source,medium) VALUES
  ($1,'55555555-5555-4555-8555-555555555551','lancamento','newsletter','email'),
  ($1,'55555555-5555-4555-8555-555555555552','lancamento','instagram','paid_social'),
  ($1,'55555555-5555-4555-8555-555555555553','plano_anual','google','cpc'),
  ($1,'55555555-5555-4555-8555-555555555554','guia_gratuito','linkedin','social')`,
    [site],
  )

  // Funil fictício com sessões abertas e encerradas, sem identificadores reais.
  await db.query(
    `
 INSERT INTO analytics.goals(site_id,id,name,steps,created_at)
 VALUES($1,'44444444-4444-4444-8444-444444444444','Início do período de teste',
 ARRAY['page_view:produto','section_view:pricing','custom:trial_started'],now()-interval '30 days')
`,
    [site],
  )
  await db.query(
    `
 WITH seeds AS MATERIALIZED (
   SELECT gen_random_uuid() AS vid, i,
     now()-(i%13)*interval '1 day'-interval '1 hour' AS started,
     (ARRAY['produto','inicio','catalogo','inicio','produto'])[(i%5)+1] AS first_page,
     (ARRAY['produto','carrinho','produto','checkout','ajuda','produto','carrinho'])[(i%7)+1] AS last_page,
     CASE WHEN i%10<3 THEN 1 WHEN i%10<6 THEN 2 ELSE 3 END AS stage
   FROM generate_series(1,84) i
 ), added AS (
   INSERT INTO analytics.visits(site_id,id,started_at,last_activity_at,device,source,active,views,depth,contact,campaign_id,journey)
   SELECT $1,vid,started,started,
     (ARRAY['desktop','mobile','tablet','desktop','mobile'])[(i%5)+1],
     (ARRAY['search','linkedin','direct','social','github','search','referral'])[(i%7)+1],
     21+i,1+(first_page<>'produto')::int+(last_page<>'produto')::int,50,false,
     CASE WHEN i%9<7 THEN ('55555555-5555-4555-8555-55555555555' || (ARRAY[1,2,3,1,4,1,2])[(i%9)+1])::uuid END,
     jsonb_build_object('revision',1,'first',first_page,'last',last_page,'limited',false,
       'pages',jsonb_build_array(jsonb_build_object('page','produto','seconds',10+i)) ||
          CASE WHEN first_page='produto' THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('page',first_page,'seconds',4)) END ||
          CASE WHEN last_page='produto' THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('page',last_page,'seconds',7)) END,
       'sections', CASE WHEN stage>=2 THEN jsonb_build_array(jsonb_build_object('page','produto','section','pricing','seconds',5+i/2))
                         ELSE jsonb_build_array(jsonb_build_object('page','produto','section','avaliacoes','seconds',4+i/3)) END ||
         CASE WHEN first_page='inicio' THEN jsonb_build_array(jsonb_build_object('page','inicio','section','destaques','seconds',3)) ELSE '[]'::jsonb END)
     FROM seeds RETURNING site_id,id
 )
 INSERT INTO analytics.goal_runs(site_id,goal_id,visit_id,stage,receipt,confirmed_at)
 SELECT a.site_id,'44444444-4444-4444-8444-444444444444',a.id,s.stage,
 CASE WHEN s.stage=3 THEN gen_random_uuid() END,
 CASE WHEN s.stage=3 AND i%3<>0 THEN s.started+interval '10 minutes' END
 FROM added a JOIN seeds s ON a.id=s.vid
`,
    [site],
  )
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
