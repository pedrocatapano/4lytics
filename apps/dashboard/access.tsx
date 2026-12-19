import { useState, useEffect, useRef } from 'react'
import {
  Search,
  ChevronLeft,
  ChevronRight,
  Copy,
  X,
  ExternalLink,
  ArrowRight,
  ScanLine,
  RefreshCw,
  SlidersHorizontal,
  ChartColumn,
  ChevronDown,
} from 'lucide-react'
import { api, clean, demo, type Site } from './session.ts'
import { sources, devices, icons } from './behavior.tsx'
import {
  pageSize,
  facetSize,
  locationLabel as place,
  type Access,
  type AccessReport,
  type AccessGroup,
  type AccessQuery as Query,
} from '../../packages/contracts/access.ts'
import { Geography } from './geography.tsx'
import './access.css'
const fmt = (n: number) => n.toLocaleString('pt-BR')
const sessions = (n: number) => fmt(n) + (n === 1 ? ' sessão' : ' sessões')
const seconds = (n: number) => (n < 60 ? n + ' s' : Math.floor(n / 60) + ' min ' + (n % 60) + ' s')
const date = (value: string) =>
  new Date(value).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
const status = (r: Access) => (
  <span className={'acState' + (r.closed ? ' ended' : '')}>
    <i />
    {r.closed ? 'Encerrada' : 'Em aberto'}
  </span>
)
function Detail({ row: r, close, filter }: { row: Access; close: () => void; filter: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [copied, notify] = useState('')
  useEffect(() => {
    const media = window.matchMedia('(min-width: 960px)')
    const node = dialog.current!
    const present = () => {
      node.close()
      if (media.matches) node.setAttribute('open', '')
      else node.showModal()
    }
    present()
    media.addEventListener('change', present)
    return () => {
      media.removeEventListener('change', present)
      node.close()
    }
  }, [])
  const j = r.journey
  return (
    <dialog
      className="acDetail"
      ref={dialog}
      aria-labelledby="sessionTitle"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="acInner">
        <div className="acTitle">
          <h2 id="sessionTitle">Detalhes da sessão</h2>
          <button className="icon" onClick={close} aria-label="Fechar detalhes">
            <X size={18} />
          </button>
        </div>
        {status(r)}
        <div className="acAddress">
          <code>{r.ip}</code>
          <button
            className="icon"
            aria-label="Copiar IP"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(r.ip)
                notify('Copiado')
              } catch {
                notify('Copie o endereço manualmente')
              }
            }}
          >
            <Copy size={15} />
          </button>
        </div>
        {copied && <small role="status">{copied}</small>}
        <button onClick={filter}>
          <Search size={14} />
          Histórico deste IP
        </button>
        <dl>
          {[
            ['Localização aproximada', place(r)],
            ['Origem', sources[r.source]],
            ['Campanha', r.campaign ?? '—'],
            ['Dispositivo', devices[r.device]],
            ['Primeiro registro', new Date(r.started).toLocaleString('pt-BR')],
            ['Última atividade', new Date(r.last).toLocaleString('pt-BR')],
            [
              'Fim da medição',
              r.ended
                ? new Date(r.ended).toLocaleString('pt-BR')
                : r.closed
                  ? 'Estimado por tempo limite'
                  : 'Em aberto',
            ],
            ['Tempo ativo', seconds(r.active)],
            ['Visualizações', fmt(r.views)],
            ['Cliques', r.clicks === null ? 'Sem medição' : fmt(r.clicks)],
            ['Rolagem máxima', r.depth === null ? '—' : r.depth + '%'],
            ['Clique de contato', r.contact ? 'Sim' : 'Não'],
          ].map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <h2>Navegação</h2>
        {j ? (
          <>
            <div className="acPath">
              <span>{j.first ?? 'Sem código'}</span>
              <ArrowRight size={16} />
              <span>{j.last ?? 'Sem código'}</span>
            </div>
            <small>Primeira e última página observadas</small>
            {j.pages.length > 0 && <h3>Tempo ativo por página</h3>}
            {j.pages.map((p) => (
              <div className="acPage" key={p.page}>
                <div>
                  <b>{p.page}</b>
                  <span>{seconds(p.seconds)}</span>
                </div>
                <div className="acBar">
                  <div style={{ width: (100 * p.seconds) / Math.max(1, r.active) + '%' }} />
                </div>
                {j.sections
                  .filter((s) => s.page === p.page)
                  .map((s) => (
                    <small key={s.section}>
                      {s.section}
                      <span>{seconds(s.seconds)}</span>
                    </small>
                  ))}
              </div>
            ))}
            {j.limited && <p>O resumo atingiu o limite de códigos.</p>}
          </>
        ) : (
          <p>Sem medição de navegação nesta sessão.</p>
        )}
        <p>O IP é o da entrada. Várias pessoas podem compartilhar o mesmo endereço.</p>
        <p>
          Os horários indicam o recebimento dos dados. O navegador mede o tempo ativo antes do primeiro
          envio, por isso ele pode superar o intervalo entre os registros.
        </p>
        <p>
          Sem sinal de fim, o encerramento é estimado após 30 minutos sem progresso ou 24 horas desde o
          início. Horários locais.
        </p>
      </div>
    </dialog>
  )
}

export function AccessPanel({
  site,
  revision,
  refresh,
}: {
  site: Site
  revision: number
  refresh: () => void
}) {
  const [query, setQuery] = useState<Query>({ ip: '', days: 14, page: 0 })
  const olderDemo = useRef(false)
  const [input, type] = useState('')
  const [response, display] = useState<{ result: AccessReport; query: Query }>()
  const result = response?.result
  const [error, fail] = useState('')
  const [invalid, warn] = useState(false)
  useEffect(() => {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 12000)
    let cancelled = false
    fail('')
    api<AccessReport>(
      'sites/' + site.id + '/access',
      'POST',
      { ...(olderDemo.current ? { days: query.days, page: query.page } : query), ip: query.ip || undefined },
      ctrl.signal,
    )
      .then(async (report) => {
        if (cancelled) return
        if (query.page > 0 && !report.rows.length) {
          setQuery({ ...query, page: 0 })
          return
        }
        if (demo && report.enabled && !report.analysis && report.rows.length === report.total) {
          olderDemo.current = true
          const { singlePage } = await import('./single-page.ts')
          if (cancelled) return
          report = singlePage(report, query)
        }
        display({ result: report, query })
      })
      .catch(() => {
        if (!cancelled)
          fail('Não foi possível consultar as sessões. Verifique a conexão e a configuração do coletor.')
      })
      .finally(() => clearTimeout(timer))
    return () => {
      cancelled = true
      ctrl.abort()
      clearTimeout(timer)
    }
  }, [query, revision, site.id])
  function search(value: string) {
    const ip = value.trim()
    if (ip && !validIP(ip)) {
      warn(true)
      return
    }
    type(ip)
    warn(false)
    setQuery({ days: query.days, ip, page: 0 })
  }
  const [filtersOpen, toggleFilters] = useState(() => window.matchMedia('(min-width: 820px)').matches)
  const local =
    demo &&
    clean &&
    site.enabled &&
    site.origins.includes(location.origin) &&
    site.id === '11111111-1111-4111-8111-111111111111'
  return (
    <section className="ac">
      <form
        className="acTools"
        onSubmit={(e) => {
          e.preventDefault()
          search(input)
        }}
      >
        <button type="button" aria-pressed={filtersOpen} onClick={() => toggleFilters(!filtersOpen)}>
          <SlidersHorizontal size={14} />
          Filtros
        </button>
        <label>
          <Search size={15} />
          <input
            aria-label="Endereço IP"
            placeholder="Filtrar por IP completo (IPv4 ou IPv6)"
            value={input}
            onChange={(e) => {
              type(e.target.value)
              warn(false)
            }}
            autoComplete="off"
            spellCheck={false}
            maxLength={45}
          />
        </label>
        <button type="submit" className="acSubmit">
          Buscar
        </button>
        {(input || query.ip) && (
          <button type="button" onClick={() => search('')}>
            Limpar
          </button>
        )}
        <select
          aria-label="Janela de acessos"
          value={query.days}
          onChange={(e) =>
            setQuery({
              ip: query.ip,
              days: +e.target.value,
              page: 0,
              country: query.country,
              region: query.region,
              filters: query.filters,
            })
          }
        >
          {[1, 7, 14, 30].map((n) => (
            <option value={n} key={n}>
              {n === 1 ? 'Últimas 24 h' : 'Últimos ' + n + ' dias'}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label="Atualizar"
          title="Atualizar"
          onClick={() => {
            setQuery({ ...query, page: 0, bin: undefined, asOf: undefined })
            refresh()
          }}
        >
          <RefreshCw size={14} />
        </button>
        {local && (
          <a href="/visita" target="_blank" rel="noreferrer">
            Abrir visita local <ExternalLink size={14} />
          </a>
        )}
      </form>
      {invalid && <p role="alert">Informe um endereço IPv4 ou IPv6 completo.</p>}
      {query.ip && (
        <div className="acFilter">
          Histórico de <code>{query.ip}</code>
          <button className="icon" aria-label="Remover filtro de IP" onClick={() => search('')}>
            <X size={14} />
          </button>
        </div>
      )}
      {error ? (
        <p role="alert">{error}</p>
      ) : !result || !response ? (
        <p role="status">Consultando acessos…</p>
      ) : !result.enabled ? (
        <p role="status">A consulta de IP está desativada. Configure a chave de acesso nos dois serviços.</p>
      ) : !result.analysis ? (
        <p role="status">
          Esta instância usa uma versão anterior do coletor. Para ver o explorador atualizado, abra a prévia
          do painel atual.
        </p>
      ) : (
        <Explorer
          result={result}
          filtersOpen={filtersOpen}
          search={search}
          local={local}
          query={response.query}
          loading={query !== response.query}
          setQuery={(q) => setQuery({ ...q, asOf: result.analysis?.asOf })}
        />
      )}
    </section>
  )
}
const facets: { key: AccessGroup; name: string; label: (value: string) => string }[] = [
  { key: 'state', name: 'Estado', label: (v) => (v === 'closed' ? 'Encerrada' : 'Em aberto') },
  { key: 'device', name: 'Dispositivo', label: (v) => devices[v as Access['device']] },
  { key: 'source', name: 'Origem', label: (v) => sources[v as Access['source']] },
  { key: 'address', name: 'Endereço IP', label: (v) => v },
  { key: 'location', name: 'Localização', label: (v) => v },
]
function Explorer({
  loading,
  result,
  filtersOpen,
  search,
  local,
  query,
  setQuery,
}: {
  loading: boolean
  result: AccessReport
  filtersOpen: boolean
  search: (ip: string) => void
  local: boolean
  query: Query
  setQuery: (q: Query) => void
}) {
  const start = query.page * pageSize
  const [selection, select] = useState<string | null>()
  const [hover, inspect] = useState<number>()
  const visible = result.rows
  const { bins, facets: options, sizes, step, origin, longest } = result.analysis!
  const filter = query.filters ?? {}
  const period = query.bin
  const peak = Math.max(1, ...bins.map((b) => b.total))
  const current = hover !== undefined && bins[hover] ? hover : period
  const zoom = (bin?: number) => {
    select(undefined)
    setQuery({ ...query, bin, page: 0 })
  }
  const stamp = (i: number) =>
    new Date(origin + i * step).toLocaleString(
      'pt-BR',
      step >= 86400000
        ? { day: '2-digit', month: '2-digit' }
        : {
            ...(step >= 1800000 ? { day: '2-digit', month: '2-digit' } : {}),
            hour: '2-digit',
            minute: '2-digit',
            ...(step < 60000 ? { second: '2-digit' } : {}),
          },
    )
  const [desktop, setDesktop] = useState(() => window.matchMedia('(min-width: 1160px)').matches)
  useEffect(() => {
    const media = window.matchMedia('(min-width: 1160px)')
    const resize = () => setDesktop(media.matches)
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [])
  const selected =
    visible.find((r) => r.id === selection) ?? (desktop && selection !== null ? visible[0] : undefined)
  const reset = () => {
    setQuery({ days: query.days, ip: query.ip, page: 0 })
    select(undefined)
  }
  const narrowed =
    !!query.country || Object.values(filter).some((group) => group.length) || period !== undefined
  const totals = result
  const hasData = sizes.state > 0
  return (
    <div
      className="acWorkspace"
      aria-busy={loading}
      inert={loading}
      onKeyDown={(e) => {
        if (e.key === 'Escape') select(null)
      }}
    >
      {filtersOpen && (
        <div className="acFacets">
          <div className="acLine">
            <h2>Filtros</h2>
            <button className="light" onClick={reset} disabled={!narrowed}>
              Redefinir
            </button>
          </div>
          <small>{result.days === 1 ? 'Últimas 24 h' : 'Últimos ' + result.days + ' dias'}</small>
          {facets.map(({ key, name, label }) => {
            const group = filter[key] ?? []
            const pages = query.facetPages ?? {}
            const index = key === 'location' || key === 'address' ? (pages[key] ?? 0) : 0
            const navigate = (next: number) => setQuery({ ...query, facetPages: { ...pages, [key]: next } })
            return (
              <details key={key} open>
                <summary>
                  <ChevronDown size={13} />
                  {name}
                  {!!group.length && <b>{group.length}</b>}
                </summary>
                {options[key].map(({ value, count }) => (
                  <label key={value}>
                    <input
                      type="checkbox"
                      checked={group.includes(value)}
                      disabled={group.length >= 30 && !group.includes(value)}
                      onChange={(e) => {
                        const list = e.target.checked ? [...group, value] : group.filter((v) => v !== value)
                        select(undefined)
                        setQuery({ ...query, page: 0, filters: { ...filter, [key]: list } })
                      }}
                    />
                    <span>{label(value)}</span>
                    <b>{count}</b>
                  </label>
                ))}
                {sizes[key] > facetSize && (
                  <div className="acOptions">
                    <button
                      aria-label={'Anterior · ' + name}
                      disabled={!index}
                      onClick={() => navigate(index - 1)}
                    >
                      <ChevronLeft size={13} />
                    </button>
                    <small>
                      {index + 1} / {Math.ceil(sizes[key] / facetSize)}
                    </small>
                    <button
                      aria-label={'Próxima · ' + name}
                      disabled={(index + 1) * facetSize >= sizes[key]}
                      onClick={() => navigate(index + 1)}
                    >
                      <ChevronRight size={13} />
                    </button>
                  </div>
                )}
                {group.length >= 30 && <small>Máximo de 30 opções por grupo.</small>}
              </details>
            )
          })}
        </div>
      )}
      <div className="acLog">
        <div className="acLine acTotals">
          <strong>{sessions(totals.total)}</strong>
          {narrowed && (
            <button className="acClear" onClick={reset}>
              Remover filtros <X size={12} />
            </button>
          )}
          <span>{seconds(totals.active)} de atividade</span>
          <span>
            {totals.clicks === null
              ? 'Sem medição de cliques'
              : fmt(totals.clicks) +
                (totals.clicks === 1 ? ' clique' : ' cliques') +
                ' em ' +
                sessions(totals.measured)}
          </span>
        </div>
        {(hasData || narrowed) && (
          <>
            <div className="acHistogram">
              <div className="acLine">
                <h2>
                  <ChartColumn size={15} />
                  Início das sessões
                </h2>
                <small>
                  {current !== undefined && bins[current]
                    ? stamp(current) + ' · ' + sessions(bins[current].total)
                    : 'Hora local'}
                </small>
              </div>
              <div className="acGraph" onMouseLeave={() => inspect(undefined)}>
                <span>{peak}</span>
                <span>0</span>
                {bins.map((b, i) => {
                  const closed = b.closed
                  return (
                    <button
                      key={i}
                      className="acBin"
                      aria-label={stamp(i) + ' a ' + stamp(i + 1) + ', ' + sessions(b.total)}
                      aria-pressed={period === i}
                      onFocus={() => inspect(i)}
                      onBlur={() => inspect(undefined)}
                      onMouseEnter={() => inspect(i)}
                      onClick={() => {
                        zoom(period === i ? undefined : i)
                        select(undefined)
                      }}
                    >
                      <span style={{ height: (100 * closed) / peak + '%' }} />
                      <span style={{ height: (100 * (b.total - closed)) / peak + '%' }} />
                    </button>
                  )
                })}
              </div>
              <div className="acTicks">
                {[0, Math.floor(bins.length / 2), bins.length].map((i) => (
                  <span key={i}>{stamp(i)}</span>
                ))}
              </div>
              <div className="acKey">
                <span>Encerrada</span>
                <span>Em aberto</span>
                {period !== undefined && (
                  <button onClick={() => zoom(undefined)}>
                    {stamp(period)} – {stamp(period + 1)} <X size={12} />
                  </button>
                )}
              </div>
            </div>
            {result.analysis?.countries && (
              <Geography
                rows={result.analysis.countries}
                total={result.total}
                selected={query.country}
                regions={result.analysis.regions}
                region={query.region}
                choose={(country, region) => {
                  select(undefined)
                  setQuery({ ...query, country, region, page: 0, facetPages: undefined })
                }}
              />
            )}
            <div className="acLine acListTitle">
              <h2>Registro de acessos</h2>
              <small>
                {visible.length} de {sessions(result.total)}
              </small>
            </div>
            <div className="acRow acHead">
              <span>Endereço IP</span>
              <span>Início ↓</span>
              <span>Estado</span>
              <span>Origem</span>
              <span>Tempo ativo</span>
              <span>Cliques</span>
              <span>Telas</span>
              <span />
            </div>
            {visible.map((r) => {
              const Device = icons[r.device]
              return (
                <button
                  className="acRow"
                  key={r.id}
                  aria-pressed={selected?.id === r.id}
                  onClick={() => select(r.id)}
                >
                  <code>{r.ip}</code>
                  <span title={'Última atividade ' + date(r.last)}>{date(r.started)}</span>
                  {status(r)}
                  <span className="acSource" title={devices[r.device]}>
                    <Device size={13} />
                    {sources[r.source]}
                  </span>
                  <span className="acDuration">
                    <small>Tempo ativo</small>
                    {seconds(r.active)}
                    <span style={{ width: (100 * r.active) / Math.max(1, longest) + '%' }} />
                  </span>
                  <span>
                    <small>Cliques</small>
                    {r.clicks === null ? '—' : fmt(r.clicks)}
                  </span>
                  <span>
                    <small>Telas</small>
                    {fmt(r.views)}
                  </span>
                  <ChevronRight size={14} />
                </button>
              )
            })}
            {!visible.length && (
              <div className="acEmpty">
                <p>Nenhuma sessão corresponde aos filtros.</p>
                <button onClick={reset}>Limpar filtros</button>
              </div>
            )}
          </>
        )}
        {!hasData && !narrowed && (
          <div className="acEmpty">
            <ScanLine size={28} />
            <h2>{query.ip ? 'Nenhum acesso deste IP' : 'Nenhuma sessão registrada'}</h2>
            <p>
              {query.ip
                ? 'Ajuste o período ou limpe a busca.'
                : local
                  ? 'Abra a visita local, autorize a medição e atualize o painel.'
                  : 'Ative a medição de sessões na integração do site para registrar novos acessos.'}
            </p>
          </div>
        )}
        {result.total > 0 && (
          <div className="acPages">
            <small>
              {start + 1}–{start + result.rows.length} de {fmt(result.total)}
            </small>
            <button
              aria-label="Página anterior"
              disabled={query.page === 0}
              onClick={() => setQuery({ ...query, page: query.page - 1 })}
            >
              <ChevronLeft size={14} />
            </button>
            <button
              aria-label="Próxima página"
              disabled={start + result.rows.length >= result.total}
              onClick={() => setQuery({ ...query, page: query.page + 1 })}
            >
              <ChevronRight size={14} />
            </button>
          </div>
        )}
      </div>

      {selected && (
        <Detail
          key={selected.id}
          row={selected}
          filter={() => {
            select(null)
            search(selected.ip)
          }}
          close={() => select(null)}
        />
      )}
    </div>
  )
}
function validIP(ip: string) {
  if (ip.includes(':')) {
    if (!/^[\da-f:.]+$/i.test(ip)) return false
    try {
      return !!new URL('http://[' + ip + ']/').hostname
    } catch {
      return false
    }
  }
  const parts = ip.split('.')
  return parts.length === 4 && parts.every((s) => /^(0|[1-9]\d{0,2})$/.test(s) && +s < 256)
}
