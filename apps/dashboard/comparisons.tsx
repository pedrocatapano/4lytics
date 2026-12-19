import { useState, useEffect, useMemo } from 'react'
import {
  ArrowRight,
  CalendarDays,
  Download,
  Eye,
  Users,
  MousePointerClick,
  Activity,
  TrendingUp,
  TrendingDown,
  Minus,
} from 'lucide-react'
import { offset, periods, type Comparison, type Measure } from '../../packages/contracts/comparison.ts'
import { api, clean, demo } from './session.ts'
import { sources } from './behavior.tsx'
import { analyze, dailyPath, difference, csv, movingMean, type Value, type Pair } from './trends.ts'

const metrics = [
  ['views', 'Visualizações', Eye, '#48dbb5', 'Página'],
  ['sessions', 'Sessões', Users, '#87a7ff', 'Origem'],
  ['engaged', 'Sessões engajadas', Activity, '#f2b668', 'Origem'],
  ['clicks', 'Cliques de contato', MousePointerClick, '#cd91f3', 'Canal'],
] as const
const fmt = (v: Value) => (v === null ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }))
const signed = (v: Value) => (v === null ? '—' : (v > 0 ? '+' : '') + fmt(v))
const day = (s: string) => s.slice(8) + '/' + s.slice(5, 7)
const date = (s: string) => day(s) + '/' + s.slice(0, 4)
const range = (start: string, end: string) => (start === end ? date(end) : date(start) + ' – ' + date(end))
const groupName = (metric: Measure, key: string | null) =>
  key === null
    ? 'Sem código'
    : metric === 'sessions' || metric === 'engaged'
      ? (sources[key as keyof typeof sources] ?? key)
      : key
const rate = (ratio: Value) =>
  ratio === null
    ? 'Sem base'
    : ratio !== 0 && Math.abs(ratio) < 0.001
      ? (ratio > 0 ? '+' : '−') + '<0,1%'
      : signed(ratio * 100) + '%'
function Change({ pair }: { pair: Pair }) {
  const Icon = pair.delta === null || pair.delta === 0 ? Minus : pair.delta > 0 ? TrendingUp : TrendingDown
  return (
    <span
      className={
        'change ' +
        (pair.delta === null || pair.ratio === null
          ? ''
          : pair.delta > 0
            ? 'gain'
            : pair.delta < 0
              ? 'loss'
              : '')
      }
    >
      {pair.ratio !== null && <Icon size={14} />}
      {pair.complete ? rate(pair.ratio) : 'Incompleto'}
    </span>
  )
}

function Calendar({
  today,
  initial,
  apply,
}: {
  today: string
  initial: Comparison
  apply: (query: string) => void
}) {
  const [start, setStart] = useState(initial.start)
  const [end, setEnd] = useState(initial.end)
  const [prev, setPrev] = useState(
    initial.previousEnd === offset(initial.start, -1) ? '' : initial.previousEnd,
  )
  const days = (Date.parse(end) - Date.parse(start)) / 86400000 + 1
  const chosen = start && end ? periods(today, days, end, prev || undefined) : undefined
  const min = offset(today, -364)
  return (
    <form
      className="compareform panel"
      onSubmit={(e) => {
        e.preventDefault()
        if (chosen)
          apply(
            new URLSearchParams({
              days: String(days),
              end,
              ...(prev ? { previousEnd: prev } : {}),
            }).toString(),
          )
      }}
    >
      <label>
        Início atual
        <input
          type="date"
          value={start}
          min={min}
          max={offset(today, -1)}
          onChange={(e) => setStart(e.target.value)}
          required
        />
      </label>
      <label>
        Fim atual
        <input
          type="date"
          value={end}
          min={start || min}
          max={offset(today, -1)}
          onChange={(e) => setEnd(e.target.value)}
          required
        />
      </label>
      <label>
        Fim anterior (opcional)
        <input
          type="date"
          min={min}
          max={start && start >= min ? offset(start, -1) : offset(today, -1)}
          value={prev}
          onChange={(e) => setPrev(e.target.value)}
        />
      </label>
      <button className="primary" disabled={!chosen}>
        Aplicar datas
      </button>
      {chosen ? (
        <p>
          Comparar com {range(chosen.previousStart, chosen.previousEnd)} · {days}{' '}
          {days === 1 ? 'dia' : 'dias'} por período. Deixe o fim anterior em branco para usar os dias
          imediatamente anteriores.
        </p>
      ) : (
        <p role="alert">
          Escolha de 1 a 90 dias completos. Os períodos devem estar entre {date(min)} e{' '}
          {date(offset(today, -1))}, sem sobreposição.
        </p>
      )}
    </form>
  )
}

function Graph({ pair, smooth }: { pair: Pair; smooth: boolean }) {
  const [active, setActive] = useState<number>()
  const now = smooth ? movingMean(pair.current.points) : pair.current.points
  const old = smooth ? movingMean(pair.previous.points) : pair.previous.points
  const length = now.length
  const index = active !== undefined && active < length ? active : length - 1
  const peak = Math.max(1, ...now.map((v) => v ?? 0), ...old.map((v) => v ?? 0))
  const mag = 10 ** Math.max(0, Math.floor(Math.log10(peak / 4)))
  const max = 4 * mag * Math.ceil(peak / (4 * mag))
  const x = (i: number) => (length === 1 ? 50 : (100 * i) / (length - 1))
  const y = (v: number) => 100 * (1 - v / max)
  function draw(points: Value[], previous: boolean) {
    const { line, isolated } = dailyPath(points, max)
    return (
      <g className={previous ? 'priorline' : 'nowline'}>
        {!previous && line && !points.includes(null) && length > 1 && (
          <path d={line + ' L720,200 L0,200 Z'} fill="url(#trendshade)" stroke="none" />
        )}
        <path
          d={line}
          vectorEffect="non-scaling-stroke"
          strokeWidth={previous ? 2 : 2.4}
          fill="none"
          strokeDasharray={previous ? '5 5' : undefined}
          strokeLinejoin="round"
        />
        {isolated.map(({ x, y }) => (
          <circle key={x} cx={x} cy={y} r="3" />
        ))}
      </g>
    )
  }
  const labels = [...new Set(Array.from({ length: 5 }, (_, i) => Math.round((i * (length - 1)) / 4)))]
  const rows = [
    { d: pair.current.days[index], n: now[index] },
    { d: pair.previous.days[index], n: old[index] },
  ]
  const description = rows
    .map(({ d, n }) => date(d) + ' · ' + (n === null ? 'Sem dados' : fmt(n)))
    .join(' e ')
  const change = difference(now[index], old[index])
  return (
    <>
      <div className="plot trendplot">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="guide" style={{ top: i * 25 + '%' }}>
            <span>
              {((max * (4 - i)) / 4).toLocaleString('pt-BR', {
                notation: 'compact',
                maximumFractionDigits: 1,
              })}
            </span>
          </div>
        ))}
        <svg aria-hidden="true" viewBox="0 0 720 200" className="series" preserveAspectRatio="none">
          <defs>
            <linearGradient id="trendshade" x2="0" y2="1">
              <stop stopColor="#48dbb5" stopOpacity=".18" />
              <stop offset="1" stopColor="#48dbb5" stopOpacity="0" />
            </linearGradient>
          </defs>
          {draw(old, true)}
          {draw(now, false)}
        </svg>
        {labels.map((i) => (
          <span key={i} className="tick" style={{ left: x(i) + '%' }}>
            {day(pair.current.days[i])}
          </span>
        ))}
        <div className="cross" style={{ left: x(index) + '%' }}>
          {rows.map(({ n }, i) =>
            n === null ? null : (
              <i key={i} style={{ top: y(n) + '%', background: i ? '#a1acff' : 'var(--green)' }} />
            ),
          )}
        </div>
        <input
          type="range"
          min={0}
          max={length - 1}
          value={index}
          aria-label="Comparar contagens por dia"
          aria-valuetext={description}
          onChange={(e) => setActive(+e.target.value)}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            setActive(
              Math.round(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) * (length - 1)),
            )
          }}
        />
      </div>
      <div className="trendread">
        {rows.map(({ d, n }, i) => (
          <span key={d}>
            <i className={i ? 'oldmark' : 'newmark'} />
            {day(d)} <b>{fmt(n)}</b>
          </span>
        ))}
        <span>
          {change.delta === null
            ? 'Sem dados pareados'
            : change.ratio === null
              ? 'Base zero'
              : rate(change.ratio)}
        </span>
      </div>
    </>
  )
}
function download(pair: Pair, measure: Measure, key: string | null | undefined) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(
    new Blob([csv(pair, measure, key, demo && !clean)], { type: 'text/csv;charset=utf-8' }),
  )
  a.download =
    'comparativo-' + measure + '-' + pair.current.days[0] + (demo && !clean ? '-sintetico' : '') + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

function Results({ data }: { data: Comparison }) {
  const results = useMemo(() => metrics.map(([key]) => analyze(data, key)), [data])
  const [focus, select] = useState(0)
  const [segment, pick] = useState<string | null>()
  const [smooth, setSmooth] = useState(false)
  const [expanded, expand] = useState(false)
  const [metric, name, , , group] = metrics[focus]
  const result = results[focus]
  const selected = result.groups.find((g) => g.key === segment)
  const pair = selected ?? result
  const { current, previous } = pair
  const title = selected ? groupName(metric, selected.key) : 'Todas'
  const coverage = metric === 'sessions' || metric === 'engaged' ? 'sessões' : 'eventos'
  const canSmooth = data.days > 7 && pair.complete
  const usingMean = canSmooth && smooth
  return (
    <>
      <div className="comparelegend">
        <span>
          <i className="newmark" />
          Atual <b>{range(data.start, data.end)}</b>
        </span>
        <span>
          <i className="oldmark" />
          Anterior <b>{range(data.previousStart, data.previousEnd)}</b>
        </span>
        <span>{data.days === 1 ? '1 dia' : data.days + ' dias'} · UTC</span>
      </div>
      {!data.rows.length ? (
        <section className="panel empty">
          <CalendarDays size={30} />
          <h2>Sem registros nos dois períodos</h2>
          <p>Escolha outras datas ou confira a integração em Sites.</p>
        </section>
      ) : (
        <>
          <div className="metrics presence comparisoncards">
            {metrics.map(([key, label, Icon, color], i) => {
              const item = results[i]
              return (
                <button
                  className="panel metric"
                  key={key}
                  aria-pressed={i === focus}
                  onClick={() => {
                    select(i)
                    pick(undefined)
                    expand(false)
                  }}
                >
                  <span>
                    <Icon size={16} color={color} />
                    {label}
                  </span>
                  <div>
                    <strong>{fmt(item.current.total)}</strong>
                    <Change pair={item} />
                  </div>
                  <small>Anterior · {fmt(item.previous.total)}</small>
                </button>
              )
            })}
          </div>
          <section className="panel chart trendpanel">
            <div className="row">
              <h2>
                {name} por dia{selected ? ' · ' + title : ''}
              </h2>
              {selected && (
                <button className="light" onClick={() => pick(undefined)}>
                  Limpar filtro
                </button>
              )}
              {canSmooth && (
                <button className="light smooth" aria-pressed={usingMean} onClick={() => setSmooth(!smooth)}>
                  Média móvel de 7 dias
                </button>
              )}
              <button className="light" onClick={() => download(pair, metric, selected?.key)}>
                <Download size={14} />
                Exportar CSV
              </button>
            </div>
            {!pair.complete && (
              <p className="comparewarning" role="status">
                Histórico incompleto. Dias com {coverage} no período atual e anterior, respectivamente,{' '}
                {current.count} de {data.days} e {previous.count} de {data.days}. Os totais incluem apenas os
                dias registrados. A variação do período fica indisponível.
              </p>
            )}
            {current.count + previous.count === 0 ? (
              <p className="nodata">Sem registros de {coverage} nos dois períodos.</p>
            ) : (
              <>
                <Graph pair={pair} smooth={usingMean} />
                {usingMean && (
                  <p className="meaninfo">
                    Cada ponto usa o dia indicado e os seis anteriores no mesmo período. O CSV contém os
                    valores diários originais.
                  </p>
                )}
              </>
            )}
            <div className="trendstats">
              <div>
                <small>Diferença no período</small>
                <b>{signed(pair.delta)}</b>
              </div>
              <div>
                <small>Média diária atual</small>
                <b>{fmt(current.average)}</b>
              </div>
              <div>
                <small>Média diária anterior</small>
                <b>{fmt(previous.average)}</b>
              </div>
              <div>
                <small>Pico diário atual</small>
                <b>
                  {fmt(current.peak)}
                  {current.peakDay ? ' · ' + day(current.peakDay) : ''}
                </b>
              </div>
            </div>
          </section>
          {result.groups.length > 0 && (
            <section className="panel comparelist">
              <h2>
                {name} por {group.toLocaleLowerCase('pt-BR')}
              </h2>
              <p>
                Selecione uma linha para explorar a evolução no gráfico. A ordem destaca as maiores diferenças
                em volume.
              </p>
              <div className="comparerow comparehead">
                <span>{group}</span>
                <span>Atual</span>
                <span>Anterior</span>
                <span>Diferença</span>
                <span>Variação</span>
              </div>
              {result.groups.slice(0, expanded ? undefined : 8).map((g) => (
                <button
                  className="comparerow"
                  key={g.key ?? '-'}
                  aria-pressed={g.key === segment}
                  onClick={() => pick(g.key === segment ? undefined : g.key)}
                >
                  <span>
                    {groupName(metric, g.key)}
                    <ArrowRight size={13} />
                  </span>
                  <b>{fmt(g.current.total)}</b>
                  <span>{fmt(g.previous.total)}</span>
                  <span>{signed(g.delta)}</span>
                  <Change pair={g} />
                </button>
              ))}
              {result.groups.length > 8 && (
                <button className="morepages" aria-expanded={expanded} onClick={() => expand(!expanded)}>
                  {expanded ? 'Mostrar menos' : 'Mostrar todos (' + result.groups.length + ')'}
                </button>
              )}
            </section>
          )}
          <details className="panel formulas">
            <summary>Como interpretar a comparação</summary>
            <p>
              Os cartões mostram os totais do site. A seleção de uma linha filtra apenas o gráfico, as
              estatísticas logo abaixo dele e o CSV. Cada dia é comparado com o dia de mesma posição no outro
              período.
            </p>
            <p>
              A diferença é o total atual menos o anterior. A variação percentual divide a diferença pelo
              total anterior. Com base zero, mostramos apenas a diferença absoluta.
            </p>
            <p>
              Um dia sem eventos ou sem sessões fica em branco no respectivo grupo. Um dia com eventos e
              nenhum clique registra zero cliques. As sessões são opcionais e usam a data de início. Uma
              sessão é engajada com 10 segundos ativos, duas visualizações ou um clique de contato.
            </p>
            <p>
              As datas usam dias encerrados em UTC. As linhas mostram totais recebidos e podem refletir pausas
              ou mudanças na coleta. Cliques de contato medem intenção. A retenção permite consultar até 364
              dias completos anteriores a hoje.
            </p>
          </details>
        </>
      )}
    </>
  )
}

export function Comparisons({ siteId, revision }: { siteId: string; revision: number }) {
  const [query, setQuery] = useState('days=14')
  const [custom, customize] = useState(false)
  const [report, show] = useState<Comparison>()
  const [failed, fail] = useState(false)
  const [trying, retry] = useState(0)
  useEffect(() => {
    let cancelled = false
    const request = new AbortController()
    const timer = setTimeout(() => request.abort(), 12000)
    fail(false)
    show(undefined)
    api<Comparison>('sites/' + siteId + '/comparison?' + query, 'GET', undefined, request.signal)
      .then((data) => {
        if (data.siteId !== siteId) throw Error()
        if (!cancelled) show(data)
      })
      .catch(() => {
        if (!cancelled) fail(true)
      })
      .finally(() => clearTimeout(timer))
    return () => {
      cancelled = true
      clearTimeout(timer)
      request.abort()
    }
  }, [query, revision, trying, siteId])
  function apply(next: string) {
    customize(false)
    if (query !== next) {
      show(undefined)
      setQuery(next)
    } else if (failed) retry((n) => n + 1)
  }
  return (
    <div className="comparisons">
      <div className="comparebar">
        <div className="periods" aria-label="Dias completos" role="group">
          {[7, 14, 30, 90].map((n) => (
            <button key={n} onClick={() => apply('days=' + n)} aria-pressed={query === 'days=' + n}>
              {n} dias
            </button>
          ))}
        </div>
        <button
          className="light calendarbtn"
          aria-expanded={custom}
          disabled={!report}
          onClick={() => customize(!custom)}
        >
          <CalendarDays size={15} />
          {query.includes('&end=') ? 'Editar datas' : 'Personalizar'}
        </button>
        <small>Somente dias encerrados em UTC</small>
      </div>
      {custom && report && <Calendar initial={report} today={report.today} apply={apply} />}
      {failed ? (
        <p role="alert">
          Não foi possível consultar a comparação.{' '}
          <button onClick={() => retry((n) => n + 1)}>Tentar novamente</button>
        </p>
      ) : report ? (
        <Results key={query} data={report} />
      ) : (
        <p role="status">Consultando os dois períodos…</p>
      )}
    </div>
  )
}
