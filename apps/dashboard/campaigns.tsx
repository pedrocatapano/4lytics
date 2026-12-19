import { useEffect, useRef, useState } from 'react'
import { Plus, X, Copy, Archive, Link2, Users, Megaphone, Percent, CheckCircle2 } from 'lucide-react'
import { media, code, type Campaign } from '../../packages/contracts/campaigns.ts'
import { api, type Site } from './session.ts'
import { sources } from './behavior.tsx'

type Link = Campaign & { archived: boolean }
type Counts = { sessions: number; contacts: number; converted: number }
type Group = Counts & { campaign: string | null; source: keyof typeof sources | null }
type Report = {
  days: number
  campaigns: Link[]
  goals: { id: string; name: string; archived: boolean }[]
  groups: Group[]
}
const fmt = (n: number) => n.toLocaleString('pt-BR')
const pct = (n: number, total: number) =>
  total ? (n / total).toLocaleString('pt-BR', { style: 'percent', maximumFractionDigits: 1 }) : '—'
const sum = (items: Counts[], field: keyof Counts = 'sessions') => items.reduce((n, g) => n + g[field], 0)
const colors = [
  '#48dbb5',
  '#89a6ff',
  '#f1b96e',
  '#ce9afe',
  '#fa9382',
  '#70cce7',
  '#ed91cf',
  '#b4da73',
  '#bbb8fe',
]
function Editor({
  site,
  item,
  close,
  done,
}: {
  site: Site
  item: Link | 'new'
  close: () => void
  done: (id?: string) => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [origin, setOrigin] = useState(site.origins.find((o) => o.startsWith('https://')) ?? site.origins[0])
  const [path, setPath] = useState('/')
  const [copied, setCopied] = useState('')
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  const route = 'sites/' + site.id + '/campaigns'
  const url =
    item !== 'new' && origin && /^\/(?!\/)[a-zA-Z0-9_\/-]*$/.test(path)
      ? origin +
        path +
        '?' +
        new URLSearchParams({ utm_source: item.source, utm_medium: item.medium, utm_campaign: item.campaign })
      : ''
  async function save(data: FormData) {
    setBusy(true)
    setError('')
    try {
      if (item === 'new') {
        const res = await api<{ id: string }>(route, 'POST', Object.fromEntries(data))
        done(res.id)
      } else if (confirm) {
        await api(route + '/' + item.id + '/archive', 'POST', {})
        done()
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao salvar.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <dialog
      ref={ref}
      className="utmEditor"
      aria-labelledby="utmTitle"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <div className="row">
        <h2 id="utmTitle">{item === 'new' ? 'Nova campanha' : item.campaign}</h2>
        <button className="icon" aria-label="Fechar" disabled={busy} onClick={close}>
          <X size={16} />
        </button>
      </div>
      {item === 'new' ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void save(new FormData(e.currentTarget))
          }}
        >
          <p>
            Use códigos públicos de até 48 caracteres. Comece com uma letra minúscula e use apenas letras
            minúsculas sem acentos, números, hífen ou sublinhado. Evite dados pessoais.
          </p>
          <label>
            Campanha · utm_campaign
            <input
              name="campaign"
              pattern={code.source.replace('_-', '_\\-')}
              required
              maxLength={48}
              placeholder="lancamento"
            />
          </label>
          <label>
            Origem · utm_source
            <input
              name="source"
              pattern={code.source.replace('_-', '_\\-')}
              required
              maxLength={48}
              placeholder="newsletter"
            />
          </label>
          <label>
            Mídia · utm_medium
            <select name="medium">
              {Object.entries(media).map(([k, v]) => (
                <option key={k} value={k}>
                  {v} · {k}
                </option>
              ))}
            </select>
          </label>
          <p>Depois de salvar, atualize o código do SDK em Sites → Instalar SDK → Integrar.</p>
          <button disabled={busy} className="primary">
            Salvar campanha
          </button>
        </form>
      ) : (
        <>
          <p>
            {item.source} · {media[item.medium]}
          </p>
          <label>
            Origem autorizada
            <select
              value={origin}
              onChange={(e) => {
                setOrigin(e.target.value)
                setCopied('')
              }}
            >
              {site.origins.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          </label>
          <label>
            Caminho de destino
            <input
              value={path}
              onChange={(e) => {
                setPath(e.target.value)
                setCopied('')
              }}
              maxLength={180}
            />
          </label>
          {url ? (
            <>
              <textarea
                aria-label="Link da campanha"
                rows={4}
                value={url}
                readOnly
                onFocus={(e) => e.target.select()}
              />
              <button
                className="primary"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(url)
                    setCopied('Copiado')
                  } catch {
                    setCopied('Copie manualmente')
                  }
                }}
              >
                <Copy size={15} />
                {copied || 'Copiar link'}
              </button>
            </>
          ) : (
            <p role="alert">Use um caminho como /produto, sem domínio, parâmetros ou fragmento.</p>
          )}
          <p>
            O destino fica só neste navegador. Ative campanhas no SDK e atualize o catálogo no site antes de
            divulgar o link.
          </p>
          <div className="utmArchive">
            {confirm ? (
              <>
                <p>
                  O histórico será preservado durante a retenção do site. Esta combinação não poderá ser
                  reativada.
                </p>
                <button disabled={busy} onClick={() => save(new FormData())}>
                  Confirmar arquivamento
                </button>
              </>
            ) : (
              <button onClick={() => setConfirm(true)}>
                <Archive size={15} />
                Arquivar campanha
              </button>
            )}
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </dialog>
  )
}

function Breakdown({ report, owner, edit }: { report: Report; owner: boolean; edit: (link: Link) => void }) {
  const [view, setView] = useState('link')
  const tags = report.groups.filter((g) => g.campaign)
  const sessions = sum(tags),
    converted = sum(tags, 'converted'),
    total = sum(report.groups)
  const byId = new Map(tags.map((g) => [g.campaign, g]))
  const links = report.campaigns.map((link) => {
    const g = byId.get(link.id)
    return { ...link, sessions: g?.sessions ?? 0, converted: g?.converted ?? 0, contacts: g?.contacts ?? 0 }
  })
  const buckets = new Map<string, Counts>()
  const entries: { key: string; name: string; detail: string; counts: Counts; link?: Link }[] = []
  if (view === 'other') {
    for (const g of report.groups)
      if (g.source)
        entries.push({ key: g.source, name: sources[g.source], detail: 'Origem observada', counts: g })
  } else if (view === 'link') {
    for (const link of links)
      entries.push({
        key: link.id,
        name: link.campaign,
        detail: link.source + ' · ' + media[link.medium],
        link,
        counts: link,
      })
  } else {
    for (const link of links) {
      const name = view === 'campaign' ? link.campaign : view === 'source' ? link.source : media[link.medium]
      const b = buckets.get(name) ?? { sessions: 0, contacts: 0, converted: 0 }
      b.sessions += link.sessions
      b.contacts += link.contacts
      b.converted += link.converted
      buckets.set(name, b)
    }
    for (const [name, counts] of buckets) entries.push({ key: name, name, detail: '', counts })
  }
  entries.sort((a, b) => b.counts.sessions - a.counts.sessions || b.counts.converted - a.counts.converted)
  const channels = Object.entries(media)
    .map(([key, name]) => ({ name, n: sum(links.filter((l) => l.medium === key)) }))
    .filter((g) => g.n)
    .sort((a, b) => b.n - a.n)
  const cards = [
    [Users, 'Sessões', fmt(total), 'Todas as origens', '#89a6ff'],
    [
      Megaphone,
      'Com campanha',
      fmt(sessions),
      total ? pct(sessions, total) + ' das sessões' : 'Sem visitas',
      '#f1b96e',
    ],
    [CheckCircle2, 'Convertidas', fmt(converted), 'Com campanha e confirmação', '#48dbb5'],
    [Percent, 'Taxa de conversão', pct(converted, sessions), 'Por sessão com campanha', '#ce9afe'],
  ] as const
  return (
    <>
      <div className="metrics presence goalmetrics utmStats">
        {cards.map(([Icon, title, value, hint, color]) => (
          <section className="panel metric" key={title}>
            <span>
              <Icon size={16} color={color} />
              {title}
            </span>
            <strong>{value}</strong>
            <small>{hint}</small>
          </section>
        ))}
      </div>
      {sessions > 0 ? (
        <section className="panel goalbox utmMix">
          <div className="row">
            <h2>Participação por mídia</h2>
            <small>{fmt(sessions)} sessões com campanha</small>
          </div>
          <div className="utmBar" aria-hidden="true">
            {channels.map(({ name, n }, i) => (
              <div key={name} style={{ flex: n, background: colors[i] }} />
            ))}
          </div>
          <div className="utmLegend">
            {channels.map(({ name, n }, i) => (
              <span key={name}>
                <i style={{ background: colors[i] }} />
                {name} <b>{pct(n, sessions)}</b>
              </span>
            ))}
          </div>
        </section>
      ) : (
        <section className="panel goalbox utmMix">
          <h2>Sem sessões com campanha neste período</h2>
          <p>
            Em Sites, gere o código com as campanhas ativas. A primeira visita autorizada com os três
            parâmetros correspondentes aparecerá aqui.
          </p>
        </section>
      )}
      <section className="panel goalbox utmResults">
        <div className="goaltools">
          <h2>Desempenho</h2>
          <select aria-label="Agrupar tráfego por" value={view} onChange={(e) => setView(e.target.value)}>
            <option value="link">Links UTM</option>
            <option value="campaign">Campanha</option>
            <option value="source">Origem UTM</option>
            <option value="medium">Mídia</option>
            <option value="other">Sem campanha ({fmt(total - sessions)})</option>
          </select>
        </div>
        <div className="utmLine utmHead">
          <span>{view === 'link' ? 'Campanha e origem' : 'Grupo'}</span>
          <span>Sessões</span>
          <span>Contatos</span>
          <span>Convertidas</span>
          <span>Taxa</span>
          <span />
        </div>
        {entries.map(({ key, name, detail, counts: g, link }) => (
          <div className="utmLine" key={key}>
            <div>
              <strong>{name}</strong>
              {detail && (
                <small>
                  {detail}
                  {link?.archived ? ' · Arquivada' : ''}
                </small>
              )}
            </div>
            <span>
              <small>Sessões</small>
              {fmt(g.sessions)}
            </span>
            <span>
              <small>Contatos</small>
              {fmt(g.contacts)}
            </span>
            <span>
              <small>Convertidas</small>
              {fmt(g.converted)}
            </span>
            <span>
              <small>Taxa</small>
              {pct(g.converted, g.sessions)}
            </span>
            {link && !link.archived && owner && (
              <button
                className="icon"
                title="Gerar link ou arquivar"
                aria-label={'Gerar link de ' + name + ' via ' + link.source + ' ' + link.medium}
                onClick={() => edit(link)}
              >
                <Link2 size={18} />
              </button>
            )}
          </div>
        ))}
        {!entries.length && <p>Nenhum registro neste grupo.</p>}
      </section>
      <p className="goalscope">
        Cada sessão conta uma vez. Contatos indicam cliques. A taxa considera sessões com pelo menos uma
        confirmação da meta escolhida. Em “Sem campanha”, a origem é estimada pela referência do navegador.
      </p>
    </>
  )
}

export function Campaigns({ site, owner, revision }: { site: Site; owner: boolean; revision: number }) {
  const [days, setDays] = useState(14)
  const [goal, setGoal] = useState('')
  const [report, setReport] = useState<Report>()
  const [reload, refresh] = useState(0)
  const [dialog, edit] = useState<Link | 'new'>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const [pending, setPending] = useState('')
  useEffect(() => {
    const ctrl = new AbortController()
    setBusy(true)
    setError('')
    api<Report>(
      'sites/' + site.id + '/campaigns?days=' + days + (goal ? '&goal=' + goal : ''),
      'GET',
      undefined,
      ctrl.signal,
    )
      .then((data) => {
        if (!ctrl.signal.aborted) setReport(data)
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setError('Falha ao consultar campanhas. Tente atualizar o painel.')
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setBusy(false)
      })
    return () => ctrl.abort()
  }, [site.id, days, goal, revision, reload])
  useEffect(() => {
    if (!pending || busy) return
    const created = report?.campaigns.find((c) => c.id === pending)
    if (created) {
      edit(created)
      setPending('')
    }
  }, [pending, busy, report])
  return (
    <div className="goalpage utm">
      <div className="goaltools">
        <select
          className="goalpicker"
          aria-label="Meta de conversão"
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
        >
          <option value="">Todas as metas</option>
          {report?.goals.map((g) => (
            <option value={g.id} key={g.id}>
              {g.name}
              {g.archived ? ' · Arquivada' : ''}
            </option>
          ))}
        </select>
        <select aria-label="Período de campanhas" value={days} onChange={(e) => setDays(+e.target.value)}>
          {[1, 7, 14, 30].map((n) => (
            <option value={n} key={n}>
              {n === 1 ? 'Hoje' : 'Últimos ' + n + ' dias'}
            </option>
          ))}
        </select>
        {owner && (
          <button className="primary" onClick={() => edit('new')}>
            <Plus size={16} />
            Nova campanha
          </button>
        )}
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : busy || !report ? (
        <p role="status">Consultando campanhas…</p>
      ) : (
        <>
          <p className="goalscope">
            Atribuição na entrada da sessão · {report.days === 1 ? 'Hoje' : report.days + ' dias até hoje'} em
            UTC{report.days < days ? ' · Período limitado pela retenção do site' : ''}
          </p>
          <Breakdown report={report} owner={owner} edit={edit} />
        </>
      )}
      {owner && dialog && (
        <Editor
          site={site}
          item={dialog}
          close={() => edit(undefined)}
          done={(id) => {
            edit(undefined)
            setPending(id ?? '')
            refresh((n) => n + 1)
          }}
        />
      )}
    </div>
  )
}
