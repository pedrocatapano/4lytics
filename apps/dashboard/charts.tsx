import { sources, type BehaviorReport } from './behavior.tsx'
import { useRef, useState } from 'react'
import { Activity, Download, ArrowDown, ArrowUp, CalendarDays, ChartLine, X } from 'lucide-react'
import { clean, demo, type Report, type Row } from './session.ts'
import { dailyPath, series, type Value } from './trends.ts'

const categories = [
  ['page_view', 'Visualizações', '#48dbb5'],
  ['section_view', 'Seções vistas', '#879dff'],
  ['custom', 'Personalizados', '#e2aa5b'],
  ['contact_clicked', 'Cliques de contato', '#cd91f3'],
] as const
const number = (value: number) => value.toLocaleString('pt-BR')
const label = (day: string) => day.slice(8) + '/' + day.slice(5, 7)
const short = (value: number) =>
  value.toLocaleString('pt-BR', { notation: 'compact', maximumFractionDigits: 1 })
const percent = (fraction: number) =>
  fraction.toLocaleString('pt-BR', { style: 'percent', maximumFractionDigits: 1 })
function Timeline({ dates, values, color }: { dates: string[]; values: Value[]; color: string }) {
  const [index, setIndex] = useState<number>()
  const peak = Math.max(1, ...values.map((v) => v ?? 0))
  const magnitude = 10 ** Math.max(0, Math.floor(Math.log10(peak / 4)))
  const max = Math.ceil(peak / 4 / magnitude) * magnitude * 4
  const { line, isolated } = dailyPath(values, max)
  const description = (i: number) =>
    label(dates[i]) + ' · ' + (values[i] === null ? 'Sem dados' : number(values[i]))
  const current = index !== undefined && index < dates.length ? index : undefined
  return (
    <div className="plot">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="guide" style={{ top: i * 25 + '%' }}>
          <span>{short((max * (4 - i)) / 4)}</span>
        </div>
      ))}
      <svg className="series" aria-hidden="true" viewBox="0 0 720 200" preserveAspectRatio="none">
        <defs>
          <linearGradient id="shade" x2="0" y2="1">
            <stop stopColor={color} stopOpacity=".24" />
            <stop offset="1" stopColor={color} stopOpacity=".015" />
          </linearGradient>
        </defs>
        {!values.includes(null) && <path d={line + ' L720,200 L0,200 Z'} fill="url(#shade)" />}
        {isolated.map(({ x, y }) => (
          <circle key={x} cx={x} cy={y} r="4" fill={color} />
        ))}
        <path
          fill="none"
          stroke={color}
          vectorEffect="non-scaling-stroke"
          strokeWidth="2.25"
          strokeLinejoin="round"
          d={line}
        />
      </svg>
      {Array.from({ length: 5 }, (_, i) => {
        const n = Math.round((i * (dates.length - 1)) / 4)
        return (
          <span key={n} className="tick" style={{ left: (n * 100) / (dates.length - 1) + '%' }}>
            {label(dates[n])}
          </span>
        )
      })}
      {current !== undefined && (
        <div className="cross" style={{ left: (current * 100) / (dates.length - 1) + '%' }}>
          {values[current] !== null && (
            <i style={{ top: 100 * (1 - values[current] / max) + '%', background: color }} />
          )}
          <span className={current >= dates.length / 2 ? 'rightTip' : ''}>{description(current)}</span>
        </div>
      )}
      <input
        type="range"
        aria-label="Consultar contagem diária"
        min={0}
        max={dates.length - 1}
        value={current ?? dates.length - 1}
        aria-valuetext={description(current ?? dates.length - 1)}
        onFocus={() => setIndex(dates.length - 1)}
        onBlur={() => setIndex(undefined)}
        onMouseLeave={() => setIndex(undefined)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          setIndex(
            Math.round(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * (dates.length - 1)),
          )
        }}
        onChange={(e) => setIndex(+e.target.value)}
      />
    </div>
  )
}

function exportData(rows: Row[]) {
  const data = [
    'ambiente,dia_utc,tipo,dimensao,total',
    ...rows.map((row) =>
      [
        demo && !clean ? 'sintetico' : 'administrativo',
        row.day,
        row.kind,
        row.dimension ?? '',
        row.total,
      ].join(','),
    ),
  ].join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([data], { type: 'text/csv;charset=utf-8' }))
  a.download = demo && !clean ? 'eventos-sinteticos-utc.csv' : 'eventos-utc.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export function Insights({
  report,
  days,
  behavior,
}: {
  report: Report
  days: number
  behavior?: BehaviorReport
}) {
  const summary = useRef<HTMLDivElement>(null)
  const [eventsOnly, setEventsOnly] = useState(false)
  const [focus, setFocus] = useState(0)
  const [dimension, setDimension] = useState<string | null>()
  const [filter, setFilter] = useState('')
  const [descending, setDescending] = useState(true)
  const [page, setPage] = useState(0)
  const dates = Array.from({ length: days }, (_, i) =>
    new Date(Date.parse(report.today) - 86400000 * (days - 1 - i)).toISOString().slice(0, 10),
  )
  const coverage = new Set(report.rows.map((row) => row.day))
  const results = categories.map(([kind, name, color]) => {
    const amounts = new Map<string, number>()
    for (const r of report.rows) if (r.kind === kind) amounts.set(r.day, (amounts.get(r.day) ?? 0) + r.total)
    const daily = series(dates, coverage, amounts)
    return { kind, name, color, daily, total: daily.total ?? 0 }
  })
  const total = results.reduce((sum, item) => sum + item.total, 0)
  const selected = results[focus]
  const matchesDimension = (row: Row) => row.kind === selected.kind && row.dimension === dimension
  const scoped = new Map(report.rows.filter(matchesDimension).map((r) => [r.day, r.total]))
  const daily = scoped.size ? series(dates, coverage, scoped) : selected.daily
  const origins = Object.entries(sources)
    .map(([key, label]) => ({
      label,
      n: behavior?.rows.filter((r) => r.source === key).reduce((s, r) => s + r.sessions, 0) ?? 0,
    }))
    .filter((r) => r.n)
    .sort((a, b) => b.n - a.n)
  const sessions = origins.reduce((s, r) => s + r.n, 0)
  const rows = report.rows
    .filter((r) => !filter || r.kind === filter)
    .sort((a, b) => (descending ? b.total - a.total : a.total - b.total) || b.day.localeCompare(a.day))
  const pages = Math.max(1, Math.ceil(rows.length / 10))
  const active = Math.min(page, pages - 1)
  const ranked = Object.values(
    report.rows.reduce<Record<string, Row>>((items, r) => {
      const key = r.kind + '/' + r.dimension
      items[key] = { ...r, total: (items[key]?.total || 0) + r.total }
      return items
    }, {}),
  ).sort((a, b) => b.total - a.total)
  if (!total)
    return (
      <section className="empty panel">
        <Activity size={32} />
        <h2>Sem eventos no período</h2>
        <p>Confira a instalação do SDK, a origem autorizada e o consentimento.</p>
      </section>
    )
  return (
    <div className="desk analyticsGrid">
      <div className="seriesMenu">
        <h2>
          Eventos <b>{number(total)}</b>
        </h2>
        {results.map(({ kind, name, color, total: amount }, i) => (
          <button
            key={kind}
            className="metric"
            aria-pressed={focus === i}
            onClick={() => {
              setFocus(i)
              setDimension(undefined)
            }}
          >
            <span>
              <i style={{ background: color }} />
              {name}
            </span>
            <b>{number(amount)}</b>
            <small>{percent(amount / total)}</small>
          </button>
        ))}
      </div>
      <div className="eventCenter">
        <div className="deskStats" ref={summary} aria-live="polite">
          <b>
            {number(daily.total ?? 0)} {selected.name.toLowerCase()}
          </b>
          {daily.average === null ? (
            <span>
              Dados em{' '}
              <strong>
                {daily.count} de {days} dias
              </strong>
            </span>
          ) : (
            <span>
              Média diária{' '}
              <strong>{daily.average.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}</strong>
            </span>
          )}
          {daily.peakDay && daily.peak !== null && (
            <span>
              Pico de <strong>{number(daily.peak)}</strong> em {label(daily.peakDay)}
            </span>
          )}
        </div>
        <section className="chart">
          <div className="row">
            <h2>
              <ChartLine size={16} />
              {selected.name} por dia
            </h2>
            {!!scoped.size && (
              <button
                className="scopeTag"
                aria-label="Remover filtro de dimensão"
                onClick={() => setDimension(undefined)}
              >
                {dimension ?? 'Sem código'} <X size={13} />
              </button>
            )}
            <small>
              <CalendarDays size={14} />
              {label(dates[0])} – {label(report.today)}
            </small>
          </div>
          <Timeline dates={dates} values={daily.points} color={selected.color} />
        </section>

        <section className="panel listing">
          <div className="row">
            <h2>{eventsOnly ? 'Registros por dia' : 'Eventos mais frequentes'}</h2>
            <div className="periods" role="group" aria-label="Tabela de eventos">
              <button aria-pressed={!eventsOnly} onClick={() => setEventsOnly(false)}>
                Ranking
              </button>
              <button aria-pressed={eventsOnly} onClick={() => setEventsOnly(true)}>
                Eventos
              </button>
            </div>
            {eventsOnly && (
              <select
                aria-label="Tipo de evento"
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value)
                  setPage(0)
                }}
              >
                <option value="">Todos os tipos</option>
                {results.map((r) => (
                  <option key={r.kind} value={r.kind}>
                    {r.name}
                  </option>
                ))}
              </select>
            )}
            <button className="light" onClick={() => exportData(eventsOnly ? rows : report.rows)}>
              <Download size={15} />
              Exportar CSV
            </button>
          </div>
          <div className={'scroll' + (eventsOnly ? ' dated' : '')}>
            <table>
              <thead>
                <tr>
                  {eventsOnly && <th>Dia (UTC)</th>}
                  <th>Evento</th>
                  <th>
                    Dimensão <ChartLine size={12} aria-hidden="true" />
                  </th>
                  <th className="num">
                    {eventsOnly ? (
                      <button
                        className="sort"
                        onClick={() => {
                          setDescending(!descending)
                          setPage(0)
                        }}
                      >
                        Total {descending ? <ArrowDown size={14} /> : <ArrowUp size={14} />}
                      </button>
                    ) : (
                      'Total'
                    )}
                  </th>
                  <th className="num" aria-label="Parcela do total do período">
                    <span className="wide">Do período</span>
                    <span className="narrow">%</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {(eventsOnly ? rows.slice(active * 10, active * 10 + 10) : ranked).map((r) => (
                  <tr key={r.day + r.kind + r.dimension} className={matchesDimension(r) ? 'isSelected' : ''}>
                    {eventsOnly && <td>{r.day.split('-').reverse().join('/')}</td>}
                    <td>
                      <i style={{ background: results.find((item) => item.kind === r.kind)?.color }} />
                      {r.kind}
                    </td>
                    <td>
                      <button
                        className="eventDimension"
                        title="Ver evolução desta dimensão"
                        aria-pressed={matchesDimension(r)}
                        onClick={() => {
                          setDimension(matchesDimension(r) ? undefined : r.dimension)
                          summary.current?.scrollIntoView({ block: 'nearest' })
                          setFocus(results.findIndex((item) => item.kind === r.kind))
                        }}
                      >
                        {r.dimension || '—'}
                      </button>
                    </td>
                    <td className="num">{number(r.total)}</td>
                    <td className="num">{percent(r.total / total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {eventsOnly && (
            <div className="pager">
              <span>{rows.length} registros</span>
              <button disabled={!active} onClick={() => setPage(active - 1)}>
                Anterior
              </button>
              {active + 1} / {pages}
              <button disabled={active + 1 === pages} onClick={() => setPage(active + 1)}>
                Próxima
              </button>
            </div>
          )}
        </section>
      </div>
      <aside className="analyticsRanks">
        <section>
          <h2>
            Páginas <small>Visualizações</small>
          </h2>
          {ranked
            .filter((r) => r.kind === 'page_view')
            .slice(0, 5)
            .map((r) => (
              <Rank
                key={r.dimension}
                label={r.dimension ?? 'Sem código'}
                amount={r.total}
                total={results[0].total}
              />
            ))}
          {!results[0].total && <small>Sem visualizações</small>}
        </section>
        <section>
          <h2>
            Origens <small>Sessões</small>
          </h2>
          {origins.slice(0, 5).map((r) => (
            <Rank key={r.label} label={r.label} amount={r.n} total={sessions} />
          ))}
          {!sessions && <small>{behavior ? 'Sem sessões' : 'Indisponível'}</small>}
        </section>
      </aside>
    </div>
  )
}

function Rank({ label, amount, total }: { label: string; amount: number; total: number }) {
  const share = percent(amount / total)
  return (
    <div className="eventRank">
      <div style={{ width: (amount * 100) / total + '%' }} />
      <span>{label}</span>
      <b>{number(amount)}</b>
      <small>{share}</small>
    </div>
  )
}
