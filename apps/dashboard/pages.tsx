import { Journeys } from './journeys.tsx'
import type { JourneyReport } from '../../packages/contracts/journey.ts'
import { useState } from 'react'
import { ArrowRight, Eye, FileText, Layers, Route, FlaskConical, ChevronRight } from 'lucide-react'
import { createTracker } from '../../packages/tracker-sdk/index.ts'
import { demoCollector, type Site } from './session.ts'

type Part = {
  kind: 'page_view' | 'section_view'
  dimension: string | null
  context: string | null
  total: number
}
export type NavigationReport = { siteId: string; days: number; rows: Part[]; journey?: JourneyReport }
const fmt = (value: number) => value.toLocaleString('pt-BR')
const pct = (n: number, total: number) =>
  total ? (n / total).toLocaleString('pt-BR', { style: 'percent', maximumFractionDigits: 1 }) : '—'
function sum(rows: Part[]) {
  return rows.reduce((n, row) => n + row.total, 0)
}
function ranking(rows: Part[]) {
  const map = new Map<string | null, number>()
  for (const row of rows) map.set(row.dimension, (map.get(row.dimension) ?? 0) + row.total)
  return Array.from(map, ([name, n]) => ({ name, n })).sort(
    (a, b) => b.n - a.n || (a.name ?? '').localeCompare(b.name ?? ''),
  )
}

function Expand({ count, open, toggle }: { count: number; open: boolean; toggle: () => void }) {
  return count > 6 ? (
    <button className="morepages" aria-expanded={open} onClick={toggle}>
      {open ? 'Mostrar menos' : 'Mostrar todos (' + fmt(count) + ')'}
    </button>
  ) : null
}
function Paths({
  rows,
  title,
  empty,
  pick,
}: {
  rows: Part[]
  title: string
  empty: string
  pick: (name: string) => void
}) {
  const [open, setOpen] = useState(false)
  const sorted = [...rows].sort((a, b) => b.total - a.total)
  const total = sum(rows)
  return (
    <section className="panel pathpanel">
      <div className="row">
        <h2>{title}</h2>
        <small>{fmt(total)} transições</small>
      </div>
      {total === 0 ? (
        <p>{empty}</p>
      ) : (
        <div className="paths">
          {sorted.slice(0, open ? undefined : 6).map((r) => (
            <div className="pathrow" key={r.context + '>' + r.dimension}>
              <div className="pathcodes">
                <button onClick={() => pick(r.context!)}>{r.context}</button>
                <ArrowRight size={14} />
                <button onClick={() => pick(r.dimension!)}>{r.dimension}</button>
              </div>
              <b>{fmt(r.total)}</b>
              <small>{pct(r.total, total)}</small>
              <div className="track">
                <div style={{ width: (100 * r.total) / total + '%' }} />
              </div>
            </div>
          ))}
        </div>
      )}
      <Expand count={rows.length} open={open} toggle={() => setOpen(!open)} />
    </section>
  )
}

function Simulation({ site, refresh, measure }: { site: Site; refresh: () => void; measure: boolean }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const codes = site.catalog.filter((c) => c.kind === 'page_view').map((c) => c.dimension)
  const first = codes.includes('inicio') ? 'inicio' : codes[0]
  const second =
    first !== 'produto' && codes.includes('produto') ? 'produto' : codes.find((code) => code !== first)
  const sections = site.catalog.filter((c) => c.kind === 'section_view').map((c) => c.dimension)
  const section = sections.includes('pricing') ? 'pricing' : sections[0]
  if (!demoCollector || !site.origins.includes(location.origin) || !site.enabled) return null
  async function simulate() {
    const tracker = createTracker({
      collector: demoCollector,
      siteId: site.id,
      measureVisits: measure,
      measureNavigation: measure,
    })
    setBusy(true)
    setMessage('')
    try {
      tracker.setConsent(true)
      tracker.track({ type: 'page_view', page: first })
      if (second) tracker.track({ type: 'page_view', page: second })
      if (section) tracker.track({ type: 'section_view', section })
      await tracker.flush()
      setMessage('Tentativa concluída. Confira os totais da leitura atualizada.')
      refresh()
    } finally {
      tracker.destroy()
      setBusy(false)
    }
  }
  return (
    <section className="panel testbox">
      <h2>
        <FlaskConical size={16} />
        Teste de navegação
      </h2>
      {first ? (
        <>
          <p>
            Registre no coletor local uma visualização de <b>{first}</b>
            {second && (
              <>
                {' '}
                seguida de <b>{second}</b>
              </>
            )}
            {section && (
              <>
                {' '}
                e a seção <b>{section}</b>
              </>
            )}
            . Os eventos sintéticos entram nos relatórios deste site.
          </p>
          <button disabled={busy} onClick={simulate}>
            {busy ? 'Enviando…' : 'Simular navegação'}
          </button>
          {message && <small role="status">{message}</small>}
        </>
      ) : (
        <p>Cadastre códigos de página em Sites para simular uma navegação.</p>
      )}
    </section>
  )
}

export function Pages({
  journey,
  data,
  site,
  test,
  refresh,
}: {
  journey: boolean
  data: NavigationReport
  site: Site
  test: boolean
  refresh: () => void
}) {
  const [selection, pick] = useState('')
  const [expanded, expand] = useState(false)
  const views = data.rows.filter((r) => r.kind === 'page_view')
  const sections = data.rows.filter((r) => r.kind === 'section_view')
  const links = views.filter((r) => r.dimension && r.context && r.context !== r.dimension)
  const ranked = ranking(views)
  const codes = new Set<string>()
  for (const r of data.rows) {
    if (r.kind === 'page_view' && r.dimension) codes.add(r.dimension)
    if (r.context) codes.add(r.context)
  }
  const selected = codes.has(selection) ? selection : ''
  const visibleSections = selected ? sections.filter((r) => r.context === selected) : sections
  const sectionTotal = sum(visibleSections)
  const bySection = ranking(visibleSections)
  const all = sum(views)
  const named = sum(views.filter((r) => r.dimension !== null))
  const cards = [
    [Eye, 'Visualizações', all, fmt(all - named) + ' sem código', '#48dbb5'],
    [
      FileText,
      'Páginas vistas',
      ranked.filter((r) => r.name !== null).length,
      pct(named, all) + ' das visualizações com código',
      '#87a7ff',
    ],
    [
      Layers,
      'Exibições de seção',
      sum(sections),
      fmt(sum(sections.filter((r) => !r.context))) + ' sem página vinculada',
      '#eeb15e',
    ],
    [Route, 'Transições', sum(links), fmt(links.length) + ' caminhos distintos', '#ca9aff'],
  ] as const
  return (
    <div className="pagesreport">
      {journey && !data.journey ? (
        <p role="alert">A análise por sessão está indisponível nesta versão do serviço.</p>
      ) : journey && data.journey ? (
        <Journeys data={data.journey} />
      ) : !data.rows.length ? (
        <section className="panel empty">
          <h2>Sem páginas ou seções neste período</h2>
          <p>Cadastre códigos em Sites e envie eventos com o SDK.</p>
        </section>
      ) : (
        <>
          <div className="metrics presence">
            {cards.map(([Icon, title, n, caption, color]) => (
              <section key={title} className="panel metric">
                <span>
                  <Icon size={16} color={color} />
                  {title}
                </span>
                <strong>{fmt(n)}</strong>
                <small>{caption}</small>
              </section>
            ))}
          </div>
          {codes.size > 0 && (
            <div className="pagefilter">
              <label>
                Explorar página
                <select aria-label="Explorar página" value={selected} onChange={(e) => pick(e.target.value)}>
                  <option value="">Todas as páginas</option>
                  {[...codes].sort().map((code) => (
                    <option key={code}>{code}</option>
                  ))}
                </select>
              </label>
              {selected ? (
                <button className="light" onClick={() => pick('')}>
                  Limpar filtro
                </button>
              ) : (
                <small>Selecione um código para explorar as seções e os caminhos.</small>
              )}
            </div>
          )}
          <div className="pagegrid">
            <div>
              <section className="panel pagelist">
                <h2>Páginas mais vistas</h2>
                <p>Participação nas visualizações do site</p>
                {ranked.length ? (
                  ranked.map(({ name, n }) => (
                    <button
                      key={name ?? '-'}
                      className="rankpage"
                      disabled={!name}
                      aria-pressed={!!name && selected === name}
                      onClick={() => pick(name ?? '')}
                    >
                      <span>
                        {name ?? 'Sem código'}
                        {name && <ChevronRight size={14} />}
                      </span>
                      <b>{fmt(n)}</b>
                      <small>{pct(n, all)}</small>
                      <div className="track">
                        <div style={{ width: (100 * n) / all + '%' }} />
                      </div>
                    </button>
                  ))
                ) : (
                  <small>Nenhuma visualização recebida.</small>
                )}
              </section>
              <section className="panel sectionlist">
                <h2>Seções exibidas</h2>
                <p>{selected ? 'Na página ' + selected : 'Em todas as páginas, inclusive sem código'}</p>
                {!bySection.length ? (
                  <small>Nenhuma seção neste recorte.</small>
                ) : (
                  bySection.slice(0, expanded ? undefined : 6).map(({ name, n }) => (
                    <div key={name} className="sectionline">
                      <span>{name}</span>
                      <b>{fmt(n)}</b>
                      <small>{pct(n, sectionTotal)}</small>
                    </div>
                  ))
                )}
                <Expand count={bySection.length} open={expanded} toggle={() => expand(!expanded)} />
              </section>
            </div>
            <div>
              {selected ? (
                <>
                  <Paths
                    key={'in' + selected}
                    rows={links.filter((r) => r.dimension === selected)}
                    title="Páginas anteriores"
                    empty="Sem transições conhecidas para esta página."
                    pick={pick}
                  />
                  <Paths
                    key={'out' + selected}
                    rows={links.filter((r) => r.context === selected)}
                    title="Páginas seguintes"
                    empty="Sem transições conhecidas a partir desta página."
                    pick={pick}
                  />
                </>
              ) : (
                <Paths
                  rows={links}
                  title="Caminhos mais frequentes"
                  empty="Nenhuma transição entre páginas com código."
                  pick={pick}
                />
              )}
              <details className="panel formulas">
                <summary>Como interpretar os dados</summary>
                <p>
                  Os cartões e o ranking mostram o site inteiro. A página selecionada filtra as seções e os
                  caminhos. Cada percentual de caminho usa o total de transições do seu grupo.
                </p>
                <p>
                  Uma transição corresponde a duas páginas diferentes informadas em sequência pela mesma
                  instância do SDK. A contagem pertence ao dia de recebimento do destino. Voltar a uma página
                  pode gerar outra transição.
                </p>
                <p>
                  Uma recarga, uma visualização sem código, a revogação do consentimento ou 30 minutos sem
                  eventos interrompem a sequência. A ausência de uma página anterior ou seguinte não comprova
                  entrada ou saída do site.
                </p>
              </details>
            </div>
          </div>
        </>
      )}
      {test && <Simulation site={site} refresh={refresh} measure={journey} />}
    </div>
  )
}
