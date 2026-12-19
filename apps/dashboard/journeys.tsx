import { useState } from 'react'
import { Clock3, DoorOpen, Footprints, LogOut } from 'lucide-react'
import type { JourneyReport } from '../../packages/contracts/journey.ts'
import './journeys.css'

const fmt = (n: number) => n.toLocaleString('pt-BR')
const pct = (n: number, d: number) =>
  d ? (n / d).toLocaleString('pt-BR', { style: 'percent', maximumFractionDigits: 1 }) : '—'
function mean(seconds: number, sessions: number) {
  if (!sessions) return '—'
  const value = Math.round(seconds / sessions)
  return value < 60 ? value + ' s' : Math.floor(value / 60) + ' min ' + (value % 60) + ' s'
}
export function Journeys({ data }: { data: JourneyReport }) {
  const [filter, setFilter] = useState('')
  const [order, sort] = useState<'entries' | 'exits' | 'sessions' | 'single'>('entries')
  const selected = data.pages.some((p) => p.page === filter) ? filter : ''
  const pages = [...data.pages].sort((a, b) => b[order] - a[order])
  const focus = pages.filter((p) => !selected || p.page === selected)
  const sections = data.sections
    .filter((s) => !selected || s.page === selected)
    .sort((a, b) => b.seconds / b.sessions - a.seconds / a.sessions)
  const max = Math.max(1, ...sections.map((s) => s.seconds / s.sessions))
  const losses = focus
    .filter((p) => p.attempts > 0)
    .sort((a, b) => b.lost - a.lost || b.attempts - a.attempts)
  const cards = [
    [Footprints, 'Sessões medidas', fmt(data.measured), fmt(data.total) + ' com visualizações', '#89a6ff'],
    [
      DoorOpen,
      'Entradas identificadas',
      fmt(data.measured - data.unnamed),
      fmt(data.unnamed) + ' sem código',
      '#48dbb5',
    ],
    [Clock3, 'Em aberto', fmt(data.measured - data.closed), 'Ainda sem saída estimada', '#ce9afe'],
    [
      LogOut,
      'Saídas identificadas',
      fmt(data.closed - data.unknownExits),
      fmt(data.unknownExits) + ' sem código',
      '#eeb15e',
    ],
  ] as const
  return (
    <div className="journey">
      <p className="journeyScope">
        Início da sessão · {data.days === 1 ? 'Hoje' : data.days + ' dias até hoje'} em UTC · Limite da
        retenção do site
      </p>
      <div className="metrics presence goalmetrics">
        {cards.map(([Icon, name, value, note, color]) => (
          <section key={name} className="panel metric">
            <span>
              <Icon size={16} color={color} />
              {name}
            </span>
            <strong>{value}</strong>
            <small>{note}</small>
          </section>
        ))}
      </div>
      {data.limited > 0 && (
        <p className="goalwarn">
          {fmt(data.limited)} sessões excederam o limite de códigos. Os tempos podem estar incompletos.
        </p>
      )}
      {!pages.length ? (
        <section className="panel empty">
          <h2>Sem páginas identificadas por sessão</h2>
          <p>
            Em Sites, ative a medição de navegação no instalador e informe códigos de página após a
            autorização.
          </p>
        </section>
      ) : (
        <>
          <section className="panel goalbox journeyRank">
            <div className="goaltools">
              <h2>Entrada e saída por página</h2>
              <select
                aria-label="Ordenar páginas por"
                value={order}
                onChange={(e) => sort(e.target.value as typeof order)}
              >
                <option value="entries">Mais entradas</option>
                <option value="exits">Mais saídas</option>
                <option value="sessions">Mais sessões</option>
                <option value="single">Mais visitas de uma tela</option>
              </select>
            </div>
            <p>
              Saídas usam a última página observada no encerramento ou após 30 minutos sem progresso ou 24
              horas de sessão.
            </p>
            <div className="journeyLine journeyHead">
              <span>Página</span>
              <span>Sessões</span>
              <span>Entradas</span>
              <span>Saídas</span>
              <span>Taxa de saída</span>
              <span>Uma tela</span>
              <span>Tempo médio</span>
            </div>
            {pages.map((p) => (
              <button
                key={p.page}
                className="journeyLine"
                aria-pressed={selected === p.page}
                onClick={() => setFilter(selected === p.page ? '' : p.page)}
              >
                <strong>{p.page}</strong>
                <span>
                  <small>Sessões</small>
                  {fmt(p.sessions)}
                </span>
                <span>
                  <small>Entradas</small>
                  {fmt(p.entries)}
                </span>
                <span>
                  <small>Saídas</small>
                  {fmt(p.exits)}
                </span>
                <span>
                  <small>Taxa de saída</small>
                  {pct(p.exits, p.closed)}
                </span>
                <span title={fmt(p.single) + ' de ' + fmt(p.landed) + ' entradas encerradas'}>
                  <small>Uma tela</small>
                  {pct(p.single, p.landed)}
                </span>
                <span>
                  <small>Tempo médio</small>
                  {mean(p.seconds, p.sessions)}
                </span>
              </button>
            ))}
          </section>
          <div className="pagefilter">
            <label>
              Detalhar página
              <select value={selected} onChange={(e) => setFilter(e.target.value)}>
                <option value="">Todas as páginas</option>
                {pages.map((p) => (
                  <option key={p.page}>{p.page}</option>
                ))}
              </select>
            </label>
            {selected ? (
              <button className="light" onClick={() => setFilter('')}>
                Limpar filtro
              </button>
            ) : (
              <small>Escolha uma linha para filtrar as seções e os funis abaixo.</small>
            )}
          </div>
          <div className="goalgrid">
            <section className="panel goalbox journeyTime">
              <h2>Tempo ativo por seção</h2>
              <p>Média por sessão em que a seção foi informada</p>
              {!sections.length && <small>Nenhuma seção medida neste recorte.</small>}
              {sections.map((s) => (
                <div key={s.page + ':' + s.section} className="journeyItem">
                  <div>
                    <strong>{s.section}</strong>
                    <b>{mean(s.seconds, s.sessions)}</b>
                  </div>
                  <div className="track">
                    <div style={{ width: (100 * s.seconds) / s.sessions / max + '%' }} />
                  </div>
                  <small>
                    {s.page} · {fmt(s.sessions)} {s.sessions === 1 ? 'sessão' : 'sessões'}
                  </small>
                </div>
              ))}
            </section>
            <section className="panel goalbox journeyLoss">
              <h2>Possível abandono de funil</h2>
              <p>Última página das sessões que iniciaram uma meta e já completaram a janela de 24 h</p>
              {!losses.length && <small>Sem funis com janela encerrada neste recorte.</small>}
              {losses.map((p) => (
                <div key={p.page} className="journeyItem">
                  <div>
                    <strong>{p.page}</strong>
                    <b>{pct(p.lost, p.attempts)}</b>
                  </div>
                  <div className="track">
                    <div style={{ width: (100 * p.lost) / p.attempts + '%' }} />
                  </div>
                  <small>
                    {fmt(p.lost)} de {fmt(p.attempts)} sem resultado · {fmt(p.pending)} com confirmação
                    pendente
                  </small>
                </div>
              ))}
            </section>
          </div>
        </>
      )}
      <details className="panel formulas">
        <summary>Como interpretar sessões e perdas</summary>
        <p>
          A cobertura inclui apenas sessões com visualizações e a medição de navegação habilitada. Entradas
          usam a primeira visualização. Uma recarga completa pode abrir uma nova sessão. A última página
          observada não comprova que o visitante fechou o site.
        </p>
        <p>
          A taxa de saída divide as saídas pelas sessões encerradas que passaram pela página. Uma tela é a
          proporção de entradas encerradas com exatamente uma visualização. Um traço indica falta de base.
        </p>
        <p>
          O tempo médio soma os segundos ativos por código e divide pelas sessões que o informaram. O SDK
          considera a última seção indicada, com foco e até 30 segundos após a última interação.
        </p>
        <p>
          A taxa de possível abandono considera sessões com funil iniciado, sem resultado informado em nenhuma
          meta. Cada sessão conta uma vez. Resultados sem confirmação ficam separados. O local da última
          visualização não determina a causa da perda.
        </p>
      </details>
    </div>
  )
}
