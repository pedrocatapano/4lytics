import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  Clock3,
  MousePointerClick,
  PanelsTopLeft,
  FlaskConical,
  TriangleAlert,
  Timer,
  ChartNoAxesColumn,
} from 'lucide-react'
import { createTracker } from '../../packages/tracker-sdk/index.ts'
import { demoCollector } from './session.ts'

const indicators = [
  { key: 'lcp', label: 'LCP', name: 'Carregamento', goal: 2500, icon: Clock3 },
  { key: 'inp', label: 'INP', name: 'Interatividade', goal: 200, icon: MousePointerClick },
  { key: 'cls', label: 'CLS', name: 'Estabilidade visual', goal: 100, icon: PanelsTopLeft },
] as const
export type Vital = (typeof indicators)[number]['key']
type Timing = Vital | 'fcp' | 'load' | 'ttfb'
type Row = Record<Timing, number | null> &
  Record<`${Timing}N`, number> & {
    samples: number
    affected: number
    scripts: number
    rejections: number
    failures: number
    tasks: number | null
    taskSamples: number
    resources: number | null
    resourceMs: number | null
  }
export type PerformanceReport = {
  siteId: string
  device: string
  retention: number
  total: Row
  daily: (Row & { day: string })[]
}
const fmt = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 })
const display = (key: Timing, value: number | null) =>
  value === null
    ? '—'
    : key === 'cls'
      ? fmt(value / 1000)
      : value >= 1000
        ? fmt(value / 1000) + ' s'
        : fmt(value) + ' ms'
const dateLabel = (date: string) => date.slice(8) + '/' + date.slice(5, 7)

function Trend({
  daily,
  indicator,
  days,
}: {
  daily: PerformanceReport['daily']
  indicator: (typeof indicators)[number]
  days: number
}) {
  const { key, goal, label } = indicator
  const [hover, setHover] = useState<number>()
  const end = new Date()
  const series = Array.from({ length: days }, (_, i) => {
    const date = new Date(end.getTime() - (days - 1 - i) * 86400000).toISOString().slice(0, 10)
    const row = daily.find((item) => item.day === date)
    return { date, value: row?.[key] ?? null, n: row?.[`${key}N`] ?? 0 }
  })
  const max = Math.max(goal, ...series.map((s) => s.value ?? 0)) * 1.18
  const point = series[hover ?? days - 1] ?? series[days - 1]
  const step = Math.max(1, Math.ceil(days / 5))
  return (
    <section className="panel perftrend">
      <h2>
        <ChartNoAxesColumn size={17} />
        {label} por dia <small>p75</small>
      </h2>
      <p aria-live="polite">
        {dateLabel(point.date)} ·{' '}
        {point.n ? display(key, point.value) + ' · ' + fmt(point.n) + ' medições' : 'Sem medição'}
      </p>
      <div className="perfplot" onMouseLeave={() => setHover(undefined)}>
        <div className="perfgoal" style={{ bottom: (100 * goal) / max + '%' }} />
        {series.map(({ value, date, n }, i) => (
          <button
            type="button"
            key={date}
            className="perfbar"
            aria-label={dateLabel(date) + ' · ' + display(key, value) + ' · ' + fmt(n) + ' medições'}
            onFocus={() => setHover(i)}
            onMouseEnter={() => setHover(i)}
            onClick={() => setHover(i)}
          >
            {value !== null && (
              <span
                style={{
                  height: Math.max(1, (100 * value) / max) + '%',
                  backgroundColor: value > goal ? '#f5b45f' : '#49d4b3',
                }}
              />
            )}
            {(i === days - 1 || (i % step === 0 && days - 1 - i >= step)) && <small>{dateLabel(date)}</small>}
          </button>
        ))}
      </div>
      <div className="perflegend">
        <span>Até a meta</span>
        <span>Acima da meta</span>
        <span>Meta de {display(key, goal)}</span>
      </div>
    </section>
  )
}
export function PerformancePanel({
  report,
  days,
  setDevice,
  selected,
  select,
}: {
  report: PerformanceReport
  days: number
  selected: Vital
  select: (v: Vital) => void
  setDevice: (v: string) => void
}) {
  const { total: t, retention, device, daily } = report

  const indicator = indicators.find((i) => i.key === selected)!
  const effective = Math.min(retention, days)
  const failures = [
    ['JavaScript', t.scripts],
    ['Promessas rejeitadas', t.rejections],
    ['Falhas de recursos', t.failures],
  ] as const
  const breakdown = [
    ['fcp', 'Primeiro conteúdo (FCP)'],
    ['ttfb', 'Primeiro byte (TTFB)'],
    ['load', 'Carregamento completo'],
  ] as const
  return (
    <div className="perfreport">
      <div className="desk perfDesk">
        <aside className="vitalMenu">
          <label>
            Dispositivo
            <select aria-label="Faixa de tela" value={device} onChange={(e) => setDevice(e.target.value)}>
              <option value="all">Todos os dispositivos</option>
              <option value="mobile">Celular</option>
              <option value="tablet">Tablet</option>
              <option value="desktop">Computador</option>
            </select>
          </label>
          {t.samples > 0 && (
            <>
              <h2>Web Vitals</h2>{' '}
              <div className="vitals">
                {indicators.map(({ key, label, name, goal, icon: Icon }) => {
                  const value = t[key]
                  return (
                    <button
                      className="panel metric"
                      key={key}
                      aria-pressed={selected === key}
                      onClick={() => select(key)}
                    >
                      <span>
                        <Icon size={16} />
                        {label} · {name}
                      </span>
                      <strong>{display(key, value)}</strong>
                      <small>{fmt(t[`${key}N`])} medições · p75</small>
                      {value !== null && (
                        <em className={value > goal ? 'over' : ''}>
                          {value > goal ? 'Acima da meta' : 'Na meta'}
                        </em>
                      )}
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </aside>
        <div className="perfCenter">
          <div className="deskStats">
            {' '}
            <small className="samplecount">
              {fmt(t.samples)} {t.samples === 1 ? 'documento medido' : 'documentos medidos'}
              {days > retention ? ' · Retenção limitada a ' + retention + ' dia(s)' : ''}
            </small>
            {t.samples > 0 && (
              <span>
                {indicator.label} · p75 <strong>{display(selected, t[selected])}</strong>
              </span>
            )}
          </div>
          {t.samples === 0 ? (
            <section className="panel empty">
              <h2>Sem medições de desempenho</h2>
              <p>Confira o período, o dispositivo e a ativação da extensão no site.</p>
            </section>
          ) : (
            <>
              <Trend key={selected} daily={daily} indicator={indicator} days={effective} />
              <section className="panel perftiming">
                <h2>
                  <Timer size={17} />
                  Tempos de carregamento
                </h2>
                {breakdown.map(([key, label]) => (
                  <div className="perfrow" key={key}>
                    <span>
                      {label}
                      <small>p75 · {fmt(t[`${key}N`])} medições</small>
                    </span>
                    <b>{display(key, t[key])}</b>
                  </div>
                ))}
              </section>
            </>
          )}
        </div>
        {t.samples > 0 && (
          <aside className="perfDetail">
            <section className="panel perferrors">
              <h2>
                <TriangleAlert size={17} />
                Erros no navegador
              </h2>
              <strong>
                {((t.affected * 100) / t.samples).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%
              </strong>
              <p>
                {fmt(t.affected)} de {fmt(t.samples)} documentos com erro
              </p>
              {failures.map(([name, count]) => (
                <div className="perfrow" key={name}>
                  <span>{name}</span>
                  <b>{fmt(count)}</b>
                </div>
              ))}
            </section>
            <section className="panel resourceTiming">
              <h2>
                <Activity size={16} />
                Atividade do navegador
              </h2>
              <div className="perfrow">
                <span>
                  Recursos observados<small>Entradas de tempo registradas</small>
                </span>
                <b>{t.resources === null ? '—' : fmt(t.resources)}</b>
              </div>
              <div className="perfrow">
                <span>
                  Tempo médio por recurso<small>Inclui recursos em paralelo</small>
                </span>
                <b>
                  {t.resources && t.resourceMs !== null
                    ? display('load', Math.round(t.resourceMs / t.resources))
                    : '—'}
                </b>
              </div>
              <div className="perfrow">
                <span>
                  Tarefas longas<small>{fmt(t.taskSamples)} documentos com suporte</small>
                </span>
                <b>{t.tasks === null ? '—' : fmt(t.tasks)}</b>
              </div>
            </section>
          </aside>
        )}
      </div>
      {t.samples > 0 && (
        <>
          <details className="panel formulas">
            <summary>Como interpretar as métricas</summary>
            <p>
              O p75 é o valor que pelo menos 75% das medições não ultrapassaram. Cada indicador usa todos os
              valores disponíveis no período. Selecione um indicador para explorar a série diária. Dias sem
              medição ficam em branco.
            </p>
            <p>
              O LCP mede quando o maior conteúdo aparece. O INP estima o atraso entre interação e próxima
              pintura e pode faltar sem interação. O CLS mede mudanças de layout, sem unidade de tempo. As
              metas de referência são 2,5 s, 200 ms e 0,1. Uma amostra pequena pode variar muito.
            </p>
            <p>
              Cada documento medido conta uma vez, mesmo com vários erros. As categorias mostram ocorrências.
              O navegador pode bloquear ou omitir medições. A faixa de tela inicial estima o dispositivo.
            </p>
          </details>
        </>
      )}
    </div>
  )
}

export function TestPerformance({ siteId, refresh }: { siteId: string; refresh: () => void }) {
  const tracker = useRef<ReturnType<typeof createTracker> | undefined>(undefined)
  const pending = useRef(false)
  const [state, setState] = useState<'ready' | 'busy' | 'running' | 'stopped' | 'error'>('ready')
  const [sent, setSent] = useState(false)
  useEffect(
    () => () => {
      pending.current = false
      tracker.current?.destroy()
      tracker.current = undefined
    },
    [],
  )
  async function begin() {
    setState('busy')
    pending.current = true
    try {
      const { observePerformance } = await import('../../packages/tracker-sdk/performance.ts')
      if (!pending.current) return
      const monitor = createTracker({ collector: demoCollector, siteId, monitor: observePerformance })
      tracker.current = monitor
      monitor.setConsent(true)
      setState(monitor.monitoring ? 'running' : 'stopped')
    } catch {
      if (pending.current) setState('error')
    }
  }
  function stop() {
    pending.current = false
    tracker.current?.destroy()
    tracker.current = undefined
    setState('stopped')
  }
  return (
    <section className="panel testbox">
      <h2>
        <FlaskConical size={16} />
        Teste local de desempenho
      </h2>
      <p>
        Ao permitir, esta aba envia tempos de navegação, faixa de tela e contagens de falhas ao coletor local.
        O teste mede o próprio painel e acrescenta um documento à demonstração.
      </p>
      <div className="row">
        <label>
          <input
            type="checkbox"
            checked={state === 'running' || state === 'busy'}
            disabled={state === 'stopped'}
            onChange={(e) => (e.target.checked ? void begin() : stop())}
          />
          Permitir medição técnica
        </label>
        <button
          disabled={state !== 'running'}
          onClick={async () => {
            const client = tracker.current
            if (!client) return
            await client.flushPerformance()
            if (tracker.current === client) {
              setSent(true)
              refresh()
            }
          }}
        >
          Enviar leitura
        </button>
      </div>
      {state === 'stopped' ? (
        <small>Teste encerrado. Recarregue para iniciar outra medição.</small>
      ) : state === 'error' ? (
        <small role="alert">Extensão indisponível. Tente novamente.</small>
      ) : (
        sent && <small role="status">Tentativa concluída. Confira o total de documentos.</small>
      )}
    </section>
  )
}
