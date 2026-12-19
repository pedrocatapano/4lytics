import { useEffect, useRef, useState } from 'react'
import {
  Timer,
  MousePointerClick,
  Users,
  Activity,
  Monitor,
  Smartphone,
  Tablet,
  FlaskConical,
} from 'lucide-react'
import { createTracker } from '../../packages/tracker-sdk/index.ts'
import { demoCollector, type Site } from './session.ts'

export const sources = {
  direct: 'Direta ou desconhecida',
  search: 'Busca',
  social: 'Redes sociais',
  linkedin: 'LinkedIn',
  github: 'GitHub',
  referral: 'Referência externa',
  internal: 'Interna',
}
export const devices = { mobile: 'Celular', tablet: 'Tablet', desktop: 'Desktop' }
export const icons = { mobile: Smartphone, tablet: Tablet, desktop: Monitor }
type Slice = {
  source: keyof typeof sources
  device: keyof typeof devices
  depth: number | null
  sessions: number
  active: number
  contacts: number
  engaged: number
}
export type BehaviorReport = { siteId: string; rows: Slice[] }
const fmt = (n: number) => n.toLocaleString('pt-BR')
const pct = (n: number, d: number) =>
  d ? (n / d).toLocaleString('pt-BR', { style: 'percent', maximumFractionDigits: 1 }) : '—'
const duration = (seconds: number) =>
  seconds < 60 ? seconds + ' s' : Math.floor(seconds / 60) + ' min ' + (seconds % 60) + ' s'
const count = (rows: Slice[], key: 'active' | 'engaged' | 'contacts' | 'sessions' = 'sessions') =>
  rows.reduce((a, r) => a + r[key], 0)

function TestSession({ site, reload }: { site: Site; reload: () => void }) {
  const tracker = useRef<ReturnType<typeof createTracker> | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => () => tracker.current?.destroy(), [])
  if (!demoCollector || !site.enabled || !site.origins.includes(location.origin)) return null
  return (
    <section className="panel testbox">
      <h2>
        <FlaskConical size={16} />
        Teste local do SDK
      </h2>
      <p>
        Ao simular, esta aba envia uma visualização, faixa de tela, categoria de origem, tempo ativo e marcos
        de rolagem ao coletor de demonstração. Desmarque para interromper.
      </p>
      <div className="row">
        <label>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => {
              const consent = e.target.checked
              setEnabled(consent)
              setStatus('')
              if (consent) {
                tracker.current = createTracker({
                  collector: demoCollector,
                  siteId: site.id,
                  measureVisits: true,
                })
                tracker.current.setConsent(true)
              } else {
                tracker.current?.destroy()
                tracker.current = null
              }
            }}
          />
          Permitir medição nesta aba
        </label>
        <button
          disabled={!enabled || busy}
          onClick={async () => {
            const current = tracker.current
            if (!current?.track({ type: 'page_view' })) {
              setStatus('O SDK recusou o evento.')
              return
            }
            setBusy(true)
            await current.flush()
            setBusy(false)
            if (tracker.current === current) {
              setStatus(
                'Tentativa concluída. Confira os totais. Repetições na mesma sessão não criam novas sessões.',
              )
              reload()
            }
          }}
        >
          Simular visualização
        </button>
      </div>
      {status && <small role="status">{status}</small>}
    </section>
  )
}

export function Bar({
  n,
  total,
  label,
  color,
}: {
  n: number
  total: number
  label: React.ReactNode
  color: string
}) {
  return (
    <div className="bar">
      <div>
        <span>{label}</span>
        <strong>{fmt(n)}</strong>
        <small>{pct(n, total)}</small>
      </div>
      <div className="track">
        <div style={{ width: (100 * n) / total + '%', background: color }} />
      </div>
    </div>
  )
}

export function Behavior({
  data,
  site,
  test,
  reload,
}: {
  data: BehaviorReport
  site: Site
  test: boolean
  reload: () => void
}) {
  const [source, setSource] = useState('')
  const [device, setDevice] = useState('')
  const selected = data.rows.filter(
    (r) => (!device || r.device === device) && (!source || r.source === source),
  )
  const total = count(selected)
  const scrollable = selected.filter((r) => r.depth !== null)
  const tracked = count(scrollable)
  const entries = Object.entries(sources)
    .map(([id, label]) => ({ id, label, n: count(selected.filter((r) => r.source === id)) }))
    .filter((x) => x.n)
    .sort((a, b) => b.n - a.n)
  const metrics = [
    [Users, 'Sessões estimadas', fmt(total), 'Iniciadas no período', '#48dbb5'],
    [
      Timer,
      'Tempo ativo médio',
      duration(Math.round(count(selected, 'active') / total)),
      'Por sessão estimada',
      '#879dff',
    ],
    [
      Activity,
      'Engajamento',
      pct(count(selected, 'engaged'), total),
      fmt(count(selected, 'engaged')) + ' sessões engajadas',
      '#e2aa5b',
    ],
    [
      MousePointerClick,
      'Intenção de contato',
      pct(count(selected, 'contacts'), total),
      fmt(count(selected, 'contacts')) + ' sessões com clique',
      '#cd91f3',
    ],
  ] as const
  return (
    <>
      <div className="segments">
        <h2>Perfil das sessões</h2>
        <select aria-label="Dispositivo" value={device} onChange={(e) => setDevice(e.target.value)}>
          <option value="">Todos os dispositivos</option>
          {Object.entries(devices).map(([key, value]) => (
            <option key={key} value={key}>
              {value}
            </option>
          ))}
        </select>
        <select aria-label="Origem" value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">Todas as origens</option>
          {Object.entries(sources).map(([key, value]) => (
            <option key={key} value={key}>
              {value}
            </option>
          ))}
        </select>
        {(device || source) && (
          <button
            onClick={() => {
              setDevice('')
              setSource('')
            }}
          >
            Limpar filtros
          </button>
        )}
      </div>
      {!total ? (
        <section className="panel empty">
          <Users size={28} />
          <h2>Sem sessões neste recorte</h2>
          <p>Verifique os filtros e se o SDK está autorizado a medir sessões.</p>
        </section>
      ) : (
        <>
          <div className="metrics presence">
            {metrics.map(([Icon, name, value, caption, color]) => (
              <section className="panel metric" key={name}>
                <span>
                  <Icon color={color} size={16} />
                  {name}
                </span>
                <strong>{value}</strong>
                <small>{caption}</small>
              </section>
            ))}
          </div>
          <div className="breakdown">
            <section className="panel sources">
              <h2>Origem das sessões</h2>
              <p>Primeira referência observada na aba</p>
              {entries.map(({ id, n, label }) => (
                <Bar key={id} label={label} total={total} n={n} color="#48dbb5" />
              ))}
            </section>
            <section className="panel">
              <h2>Dispositivos</h2>
              <p>Estimativa pela largura inicial da janela</p>
              {Object.entries(devices).map(([id, label], index) => {
                const Icon = icons[id as keyof typeof icons]
                return (
                  <Bar
                    key={id}
                    label={
                      <>
                        <Icon size={15} />
                        {label}
                      </>
                    }
                    n={count(selected.filter((r) => r.device === id))}
                    total={total}
                    color={['#879dff', '#cd91f3', '#48dbb5'][index]}
                  />
                )
              })}
            </section>
            <section className="panel">
              <h2>Profundidade de rolagem</h2>
              <p>{fmt(tracked)} sessões com área rolável</p>
              {!tracked ? (
                <small>Sem amostra para calcular o alcance.</small>
              ) : (
                [25, 50, 75, 90, 100].map((step) => (
                  <Bar
                    key={step}
                    label={step === 100 ? 'Fim da página' : 'Pelo menos ' + step + '%'}
                    n={count(scrollable.filter((r) => r.depth! >= step))}
                    total={tracked}
                    color="#e2aa5b"
                  />
                ))
              )}
            </section>
          </div>
          <details className="panel formulas">
            <summary>Como interpretar as métricas</summary>
            <p>
              Uma sessão começa no primeiro evento autorizado da aba. Recarregar, revogar e voltar a consentir
              ou ficar 30 minutos sem interação inicia uma nova sessão no próximo uso. Não há identificação de
              pessoas.
            </p>
            <p>
              O tempo ativo só inclui a aba em foco e visível, com até 30 segundos sem interação. A média
              divide os segundos informados pelas sessões. Uma sessão engajada acumula ao menos 10 segundos
              ativos, duas visualizações ou um clique de contato.
            </p>
            <p>
              A intenção é a parcela das sessões com clique de contato. O clique não comprova envio de
              mensagem. A rolagem mostra a parcela que atingiu cada marco, excluindo sessões sem área rolável
              medida.
            </p>
            <p>
              As categorias de tela são estimativas. A falta de referência pode indicar acesso direto ou
              restrições do navegador. As contagens podem estar incompletas por falhas de rede ou fechamento
              da página.
            </p>
          </details>
        </>
      )}
      {test && <TestSession site={site} reload={reload} />}
    </>
  )
}
