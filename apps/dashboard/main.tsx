import { AccessPanel } from './access.tsx'
import { createRoot } from 'react-dom/client'
import { useState, useEffect, useRef, type ReactNode } from 'react'
import {
  Network,
  Activity,
  LayoutDashboard,
  Users,
  Clock3,
  Globe2,
  LogOut,
  Plus,
  RefreshCw,
  FlaskConical,
  ChevronDown,
  ShieldCheck,
  Layers,
} from 'lucide-react'
import {
  init,
  demo, showcase,
  clean,
  login,
  verifyCode,
  type Enrollment,
  logout,
  api,
  type Role,
  type Context,
  type Report,
  type Site,
} from './session.ts'
import { Behavior, type BehaviorReport } from './behavior.tsx'
import { PerformancePanel, TestPerformance, type Vital, type PerformanceReport } from './performance.tsx'
import { Pages, type NavigationReport } from './pages.tsx'
import { Infrastructure } from './infrastructure.tsx'
import { Campaigns } from './campaigns.tsx'
import { Goals } from './goals.tsx'
import { Comparisons } from './comparisons.tsx'
import { Insights } from './charts.tsx'
import { Installation } from './installation.tsx'
import { Editor } from './editor.tsx'
import './style.css'
import './behavior.css'
import './performance.css'
import './infrastructure.css'
import './pages.css'
import './installation.css'
import './comparisons.css'
import './goals.css'
import './campaigns.css'
import './workbench.css'
import { SiteDirectory } from './sites.tsx'

const brand = (
  <div className="brand">
    <strong>
      <em>4</em>lytics
    </strong>
  </div>
)
const hashes = {
  overview: '',
  access: '#acessos',
  comparison: '#comparativos',
  campaigns: '#campanhas',
  behavior: '#comportamento',
  goals: '#metas',
  pages: '#paginas',
  journey: '#jornada',
  sites: '#sites',
  performance: '#desempenho',
  infrastructure: '#infraestrutura',
}
type Page = keyof typeof hashes
const navigation = [
  ['overview', 'Visão geral', LayoutDashboard],
  ['access', 'Sessões e IPs', Network],
  ['behavior', 'Comportamento', Users],
  ['performance', 'Observabilidade', Activity],
  ['sites', 'Sites', Globe2],
] as const
function area(id: Page) {
  if (id === 'comparison' || id === 'campaigns') return 'overview'
  if (id === 'goals' || id === 'pages' || id === 'journey') return 'behavior'
  if (id === 'infrastructure') return 'performance'
  return id
}
function ReportSection({
  id,
  title,
  focus,
  children,
}: {
  id: Page
  title: string
  focus: Page
  children: ReactNode
}) {
  const [expanded, toggle] = useState(focus === id)
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    if (focus === id) {
      toggle(true)
      ref.current?.scrollIntoView({ block: 'start' })
    }
  }, [focus, id])
  return (
    <section className="reportSection" ref={ref}>
      <button className="reportToggle" aria-expanded={expanded} onClick={() => toggle(!expanded)}>
        <ChevronDown size={16} />
        {title}
      </button>
      {expanded && children}
    </section>
  )
}
function initialPage(): Page {
  return (Object.keys(hashes) as Page[]).find((id) => hashes[id] === location.hash) ?? 'overview'
}

function Login({ start }: { start: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [setup, setSetup] = useState(false)
  const [pending, setPending] = useState<Enrollment>()
  async function submit(role: Role, form?: FormData) {
    setBusy(true)
    setError('')
    try {
      if (pending) {
        await verifyCode(pending.id, String(form?.get('code')))
      } else {
        const enrollment = await login(role, form, setup)
        if (enrollment) {
          setPending(enrollment)
          return
        }
      }
      start()
    } catch {
      setError(
        demo
          ? 'Sessão local indisponível.'
          : pending
            ? 'Confira o código do autenticador.'
            : setup
              ? 'Confira suas credenciais. Se já configurou o autenticador, volte para entrar.'
              : 'Confira suas credenciais e o código do autenticador.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="login">
      <div className="panel">
        {brand}
        <h1>{demo ? (clean ? 'Ambiente local' : showcase ? 'Demonstração' : 'Demonstração local') : 'Acesso administrativo'}</h1>
        {demo ? (
          <>
            <p>
              {clean ? 'Visitas locais em memória.' : 'Dados sintéticos em memória.'} Escolha um perfil para
              testar as permissões.
            </p>
            <button className="primary" disabled={busy} onClick={() => submit('owner')}>
              Entrar como proprietário
            </button>
            <button disabled={busy} onClick={() => submit('viewer')}>
              Entrar como leitor
            </button>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void submit('owner', new FormData(e.currentTarget))
            }}
          >
            {pending ? (
              <>
                <p>Leia o QR code no seu aplicativo autenticador e digite o código de seis números.</p>
                <img className="login-qr" src={pending.qr} alt="QR code para configurar o autenticador" />
              </>
            ) : (
              <>
                <label>
                  E-mail
                  <input required type="email" name="email" autoComplete="username" />
                </label>
                <label>
                  Senha
                  <input required type="password" name="password" autoComplete="current-password" />
                </label>
              </>
            )}
            {(!setup || pending) && (
              <label>
                Código do autenticador
                <input
                  required
                  name="code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  autoComplete="one-time-code"
                />
              </label>
            )}
            <button disabled={busy} className="primary">
              {pending ? 'Confirmar e entrar' : setup ? 'Gerar QR code' : 'Entrar'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setError('')
                if (pending) {
                  setPending(undefined)
                  setBusy(true)
                  await logout().catch(() => location.reload())
                  setBusy(false)
                }
                setSetup(!setup)
              }}
            >
              {setup ? 'Voltar ao login' : 'Primeiro acesso · Configurar autenticador'}
            </button>
          </form>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </main>
  )
}

function Console({ exit }: { exit: () => void }) {
  const [focus, setPage] = useState<Page>(initialPage)
  const page = area(focus)
  const journey = focus === 'journey'
  const [traffic, setTraffic] = useState<NavigationReport>()
  const historical = page !== 'access' && page !== 'sites'
  const [checkNow, requestCheck] = useState(0)
  const [days, setDays] = useState(14)
  const [context, setContext] = useState<Context>()
  const [wid, setWid] = useState('')
  const [sid, setSid] = useState('')
  const [install, setInstall] = useState<string>()
  const [edit, setEdit] = useState<Site | 'new'>()
  const [report, setReport] = useState<Report>()
  const [performanceReport, setPerformanceReport] = useState<PerformanceReport>()
  const [device, setDevice] = useState('all')
  const [vital, setVital] = useState<Vital>('lcp')
  const [technicalDays, setTechnicalDays] = useState(14)
  const [behavior, setBehavior] = useState<BehaviorReport>()
  const [interval, setIntervalSeconds] = useState(0)
  const [lastRead, setLastRead] = useState('')
  const [stale, setStale] = useState(false)
  const [revision, reload] = useState(0)
  const [error, setError] = useState('')
  const workspace = context?.workspaces.find((w) => w.id === wid) ?? context?.workspaces[0]
  const sites = context?.sites.filter((s) => s.workspace === workspace?.id) ?? []
  const installing = sites.find((s) => s.id === install)
  const site = sites.find((s) => s.id === sid) ?? sites[0]
  const windowDays = page === 'performance' ? technicalDays : days
  const owner = workspace?.role === 'owner'
  const [refresh, requestRefresh] = useState(0)
  const fetching = useRef(false)
  const showExplorer = page === 'access' && owner && site && !error
  useEffect(() => {
    let cancelled = false
    setError('')
    api<Context>('context')
      .then((res) => {
        if (!cancelled) setContext(res)
      })
      .catch(() => {
        if (!cancelled) setError('Não foi possível carregar os sites. Tente atualizar.')
      })
    return () => {
      cancelled = true
    }
  }, [revision])

  useEffect(() => {
    setReport(undefined)
    setBehavior(undefined)
    setPerformanceReport(undefined)
    setTraffic(undefined)
    setStale(false)
    setLastRead('')
    if (!site || !historical) return
    fetching.current = false
  }, [site?.id, windowDays, page, device])

  useEffect(() => {
    const current = site?.id
    if (!current || !historical) return
    let cancelled = false
    let controller: AbortController | undefined
    const read = async () => {
      if (cancelled || document.hidden || fetching.current) return
      fetching.current = true
      controller = new AbortController()
      const request = controller
      const timeout = setTimeout(() => request.abort(), 12000)
      try {
        const path = 'sites/' + current + '/'
        if (page === 'performance') {
          const result = await api<PerformanceReport>(
            path + 'performance?days=' + windowDays + '&device=' + device,
            'GET',
            undefined,
            request.signal,
          )
          if (!cancelled) setPerformanceReport(result)
        } else {
          const query = '?days=' + windowDays
          const engagement = api<BehaviorReport>(path + 'behavior' + query, 'GET', undefined, request.signal)
          if (page === 'behavior') {
            const [stats, navigation] = await Promise.all([
              engagement,
              api<NavigationReport>(
                path + 'navigation' + query + (journey ? '&journey=1' : ''),
                'GET',
                undefined,
                request.signal,
              ),
            ])
            if (!cancelled) {
              setBehavior(stats)
              setTraffic(navigation)
            }
          } else {
            const [stats, summary] = await Promise.all([
              engagement.catch(() => undefined),
              api<Report>(path + 'summary' + query, 'GET', undefined, request.signal),
            ])
            if (!cancelled) {
              setBehavior(stats)
              setReport(summary)
            }
          }
        }
        if (!cancelled) {
          setLastRead(new Date().toLocaleTimeString('pt-BR'))
          setStale(false)
        }
      } catch {
        if (!cancelled) {
          setStale(true)
          setBehavior(undefined)
          setPerformanceReport(undefined)
          setTraffic(undefined)
          setReport(undefined)
        }
      } finally {
        clearTimeout(timeout)
        if (!cancelled) fetching.current = false
      }
    }
    void read()
    const timer = interval ? window.setInterval(read, interval * 1000) : undefined
    let pending = document.hidden
    const visible = () => {
      if (!document.hidden && (interval || pending)) {
        pending = false
        void read()
      }
    }
    document.addEventListener('visibilitychange', visible)
    return () => {
      cancelled = true
      fetching.current = false
      controller?.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [site?.id, windowDays, page, device, interval, refresh, revision, journey])
  useEffect(() => {
    const sync = () => {
      setPage(initialPage())
      setInstall(undefined)
      setEdit(undefined)
    }
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])
  const changePage = (id: Page) => {
    if (focus === id) {
      window.scrollTo(0, 0)
      return
    }
    history.pushState(null, '', location.pathname + location.search + hashes[id])
    setPage(id)
    window.scrollTo(0, 0)
  }
  const toolbar = (
    <div className="headline">
      <h1>{navigation.find(([id]) => id === page)![1]}</h1>
      {historical && site && (
        <div className="periods">
          {(page === 'performance' ? [1, 7, 14, 30] : [7, 14, 30, 90]).map((d) => (
            <button
              key={d}
              onClick={() => (page === 'performance' ? setTechnicalDays(d) : setDays(d))}
              aria-pressed={windowDays === d}
            >
              {d === 1 ? 'Hoje' : d + ' dias'}
            </button>
          ))}
        </div>
      )}
      {page === 'sites' && owner && (
        <button className="primary" onClick={() => setEdit('new')}>
          <Plus size={16} />
          Adicionar site
        </button>
      )}
      {historical && site && (
        <label className="auto" title="Atualização automática">
          <Clock3 size={15} />
          <select
            aria-label="Atualização automática"
            value={interval}
            onChange={(e) => setIntervalSeconds(+e.target.value)}
          >
            <option value={0}>Manual</option>
            <option value={30}>30 s</option>
            <option value={60}>1 min</option>
            <option value={120}>2 min</option>
          </select>
        </label>
      )}
      <button
        className="icon refresh"
        aria-label="Atualizar"
        title="Atualizar"
        onClick={() => {
          if (page === 'performance') requestCheck((n) => n + 1)
          reload((n) => n + 1)
        }}
      >
        <RefreshCw size={16} />
      </button>
    </div>
  )
  const jump = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (
      ((focus === 'pages' || focus === 'journey') && traffic) ||
      (focus === 'infrastructure' && performanceReport)
    )
      jump.current?.scrollIntoView({ block: 'start' })
  }, [focus, !!traffic, !!performanceReport])
  const switchSite = (id: string) => {
    setSid(id)
    setReport(undefined)
    if (page === 'sites') changePage('overview')
  }
  return (
    <div className="shell">
      <header>
        {brand}
        <div className="workspace">
          <Layers size={16} />
          <select
            aria-label="Espaço de trabalho"
            value={workspace?.id ?? ''}
            onChange={(e) => {
              setWid(e.target.value)
              switchSite('')
            }}
          >
            {context?.workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </div>

        {site && (
          <div className="picker">
            <Globe2 size={15} />
            <select
              aria-label="Site selecionado"
              value={site.id}
              onChange={(e) => switchSite(e.target.value)}
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <ChevronDown size={14} />
          </div>
        )}
        {site && (
          <small className={site.enabled ? 'enabled' : 'paused'}>
            <i />
            {site.enabled ? 'Coleta ativa' : 'Coleta pausada'}
          </small>
        )}
        {demo && (
          <span className="demo">
            <FlaskConical size={14} />
            {clean ? 'Ambiente local' : 'Dados sintéticos'}
          </span>
        )}

        <div className="profile">
          <ShieldCheck size={17} />
          <span>{!workspace ? 'Sem vínculo' : owner ? 'Proprietário' : 'Leitor'}</span>
          <button
            className="icon"
            aria-label="Sair"
            title="Sair"
            onClick={() =>
              void logout()
                .then(exit)
                .catch(() => setError('Falha ao encerrar a sessão. Tente novamente.'))
            }
          >
            <LogOut size={16} />
          </button>
        </div>
      </header>
      <nav aria-label="Menu principal">
        {navigation.map(([id, title, Icon]) => {
          if (id === 'access' && !owner) return null
          const active = area(id) === page
          return (
            <button
              key={id}
              className={active ? 'active' : ''}
              aria-current={active ? 'page' : undefined}
              aria-label={title}
              title={title}
              onClick={() => changePage(id)}
            >
              <Icon size={16} />
              <span>{title}</span>
            </button>
          )
        })}
      </nav>

      <main>
        <div className={showExplorer ? 'body explorer' : 'body workbench'}>
          {!showExplorer && toolbar}
          {error ? (
            <p role="alert">{error}</p>
          ) : !context ? (
            <p role="status">Carregando…</p>
          ) : !workspace ? (
            <p>Esta conta não pertence a nenhum espaço de trabalho.</p>
          ) : !site ? (
            <section className="panel empty">
              <h2>Nenhum site cadastrado</h2>
              {owner && page !== 'sites' && (
                <button onClick={() => changePage('sites')}>Gerenciar sites</button>
              )}
            </section>
          ) : page === 'access' ? (
            owner ? (
              <>
                <h1 className="srOnly">Sessões e IPs</h1>
                <AccessPanel
                  key={site.id}
                  site={site}
                  revision={revision}
                  refresh={() => reload((n) => n + 1)}
                />
              </>
            ) : (
              <p role="alert">Somente o proprietário do site pode consultar os acessos individuais.</p>
            )
          ) : page === 'sites' ? (
            <SiteDirectory
              key={site.id}
              current={site.id}
              sites={sites}
              owner={owner}
              edit={setEdit}
              install={setInstall}
              open={switchSite}
            />
          ) : stale ? (
            <p role="alert">Falha ao atualizar. Tente novamente.</p>
          ) : page === 'performance' ? (
            <>
              {performanceReport &&
              performanceReport.siteId === site.id &&
              performanceReport.device === device ? (
                <PerformancePanel
                  selected={vital}
                  select={setVital}
                  report={performanceReport}
                  days={technicalDays}
                  setDevice={setDevice}
                />
              ) : (
                <p role="status">Consultando desempenho…</p>
              )}
              <div ref={jump} className="inlineHeading">
                <h2>Infraestrutura</h2>
              </div>
              <Infrastructure key={site.id} site={site} interval={interval} checkNow={checkNow} />
            </>
          ) : page === 'behavior' ? (
            <>
              {behavior?.siteId === site.id && traffic?.siteId === site.id && traffic.days === windowDays ? (
                <>
                  <Behavior
                    key={site.id}
                    site={site}
                    data={behavior}
                    test={demo && !clean && owner}
                    reload={() => requestRefresh((n) => n + 1)}
                  />
                  <div className="inlineHeading" ref={jump}>
                    <h2>Páginas e seções</h2>
                    <button aria-pressed={journey} onClick={() => changePage(journey ? 'pages' : 'journey')}>
                      Por sessão
                    </button>
                  </div>
                  <Pages
                    key={'pages-' + site.id}
                    site={site}
                    data={traffic}
                    journey={journey}
                    test={demo && !clean && owner}
                    refresh={() => requestRefresh((n) => n + 1)}
                  />
                </>
              ) : (
                <p role="status">Consultando sessões…</p>
              )}
              <ReportSection id="goals" title="Metas e funis" focus={focus}>
                <Goals key={site.id} site={site} owner={owner} revision={revision} />
              </ReportSection>
            </>
          ) : (
            <>
              {report?.siteId === site.id ? (
                <Insights key={site.id + ':' + days} report={report} days={days} behavior={behavior} />
              ) : (
                <p role="status">Consultando eventos…</p>
              )}
              <ReportSection id="comparison" title="Comparativos" focus={focus}>
                <Comparisons key={site.id} siteId={site.id} revision={revision} />
              </ReportSection>
              <ReportSection id="campaigns" title="Campanhas" focus={focus}>
                <Campaigns key={site.id} site={site} owner={owner} revision={revision} />
              </ReportSection>
            </>
          )}
          {page === 'performance' &&
            demo &&
            !clean &&
            owner &&
            site?.enabled &&
            site.origins.includes(location.origin) && (
              <TestPerformance key={site.id} siteId={site.id} refresh={() => requestRefresh((n) => n + 1)} />
            )}
          <footer>
            {showcase ? 'Demonstração · Dados fictícios · Alterações descartadas ao recarregar' : demo ? 'Ambiente local · Dados descartados ao reiniciar' : 'Área administrativa'}
            {historical && ' · Dias em UTC, incluindo hoje'}
            {historical && lastRead && !stale && ' · Leitura às ' + lastRead}
          </footer>
        </div>
      </main>
      {installing && page === 'sites' && (
        <Installation
          key={installing.id}
          site={installing}
          owner={owner}
          close={() => setInstall(undefined)}
          edit={() => {
            setInstall(undefined)
            setEdit(installing)
          }}
        />
      )}
      {edit && workspace && (
        <Editor
          initial={edit === 'new' ? undefined : edit}
          workspace={workspace}
          close={() => setEdit(undefined)}
          saved={(id) => {
            setEdit(undefined)
            setSid(id)
            reload(revision + 1)
          }}
        />
      )}
    </div>
  )
}

function App() {
  const [phase, setPhase] = useState<'loading' | 'login' | 'panel' | 'error'>('loading')
  useEffect(() => {
    const end = () => setPhase('login')
    window.addEventListener('session-ended', end)
    init()
      .then(async () => {
        if (demo && !showcase && !localStorage.getItem('demo-entered')) {
          const existing = await fetch('/api/v1/context')
          if (existing.status === 401) await login('owner')
          localStorage.setItem('demo-entered', 'yes')
        }
        setPhase(demo ? 'panel' : 'login')
      })
      .catch(() => setPhase('error'))
    return () => window.removeEventListener('session-ended', end)
  }, [])
  if (phase === 'panel') return <Console exit={() => setPhase('login')} />
  if (phase === 'login') return <Login start={() => setPhase('panel')} />
  return (
    <div className="login">
      {phase === 'error' ? (
        <button onClick={() => location.reload()}>Falha ao iniciar. Tentar novamente</button>
      ) : (
        showcase ? '4lytics · Preparando a loja de demonstração no navegador…' : 'Carregando…'
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
