import { useEffect, useState, useRef } from 'react'
import { Target, Plus, X, FlaskConical, Archive, CheckCircle2, Flag, Users, Percent } from 'lucide-react'
import { api, demo, demoCollector, type Site } from './session.ts'
import { sources, devices } from './behavior.tsx'
import { createTracker } from '../../packages/tracker-sdk/index.ts'

type Goal = { id: string; name: string; steps: string[]; archived: boolean }
type Group = {
  goal: string
  stage: number
  total: number
  confirmed: number
  closed: number
  source: keyof typeof sources
  device: keyof typeof devices
}
type Report = { siteId: string; days: number; goals: Goal[]; groups: Group[] }
const fmt = (n: number) => n.toLocaleString('pt-BR')
const percent = (n: number, d: number) =>
  d ? (n / d).toLocaleString('pt-BR', { style: 'percent', maximumFractionDigits: 1 }) : '—'
const labels: Record<string, string> = {
  page_view: 'Página',
  section_view: 'Seção',
  contact_clicked: 'Contato',
  custom: 'Evento',
}
const label = (token: string) => {
  const [kind, code] = token.split(':')
  return labels[kind] + ' · ' + code
}
const sum = (rows: Group[], field: 'total' | 'confirmed' | 'closed' = 'total') =>
  rows.reduce((n, r) => n + r[field], 0)
const tokens = (site: Site) => site.catalog.map((c) => c.kind + ':' + c.dimension)

function Creator({ site, close, saved }: { site: Site; close: () => void; saved: (id: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  const [steps, setSteps] = useState(['', ''])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const catalog = tokens(site)
  const valid = catalog.length >= 2 && catalog.some((k) => k.startsWith('custom:'))
  return (
    <dialog
      ref={ref}
      aria-labelledby="goalHeading"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          const name = String(new FormData(e.currentTarget).get('name') ?? '').trim()
          if (!name || new Set(steps).size !== steps.length || steps.includes(''))
            return setError('Defina um nome e etapas diferentes.')
          setBusy(true)
          try {
            const res = await api<{ id: string }>('sites/' + site.id + '/goals', 'POST', { name, steps })
            saved(res.id)
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Falha ao cadastrar.')
            setBusy(false)
          }
        }}
      >
        <div className="row">
          <h2 id="goalHeading">Nova meta</h2>
          <button className="icon" aria-label="Fechar" type="button" disabled={busy} onClick={close}>
            <X size={16} />
          </button>
        </div>
        {!valid ? (
          <p>
            Em Sites, cadastre ao menos dois códigos diferentes, incluindo um evento personalizado para o
            resultado final.
          </p>
        ) : (
          <>
            <label>
              Nome da meta
              <input name="name" maxLength={80} required placeholder="Ex. Cadastro de demonstração" />
            </label>
            <p>
              Escolha de 2 a 5 etapas distintas. A última deve ser um evento personalizado. Para alterar o
              funil depois, arquive a meta e crie outra.
            </p>
            {steps.map((token, i) => (
              <label key={i}>
                {i === steps.length - 1 ? 'Resultado final' : 'Etapa ' + (i + 1)}
                <select
                  required
                  value={token}
                  onChange={(e) => setSteps(steps.map((s, n) => (i === n ? e.target.value : s)))}
                >
                  <option value="">Selecionar código</option>
                  {catalog
                    .filter((c) => i !== steps.length - 1 || c.startsWith('custom:'))
                    .map((c) => (
                      <option key={c} value={c} disabled={steps.includes(c) && c !== token}>
                        {label(c)}
                      </option>
                    ))}
                </select>
              </label>
            ))}
            <div className="goaltools">
              <button
                type="button"
                disabled={steps.length >= Math.min(5, catalog.length)}
                onClick={() => setSteps([...steps.slice(0, -1), '', steps.at(-1)!])}
              >
                Adicionar etapa
              </button>
              {steps.length > 2 && (
                <button type="button" onClick={() => setSteps([...steps.slice(0, -2), steps.at(-1)!])}>
                  Remover etapa
                </button>
              )}
            </div>
            {error && <p role="alert">{error}</p>}
            <div className="goaltools">
              <button className="primary" disabled={busy}>
                Salvar meta
              </button>
            </div>
          </>
        )}
      </form>
    </dialog>
  )
}

function Summary({ goal, rows }: { goal: Goal; rows: Group[] }) {
  const [by, setBy] = useState<'source' | 'device'>('source')
  const entries = sum(rows)
  const done = sum(rows.filter((r) => r.stage === goal.steps.length))
  const confirmed = sum(rows, 'confirmed')
  const pending = done - confirmed
  const cards = [
    [Users, 'Entradas', fmt(entries), 'Sessões com a primeira etapa', '#87a7ff'],
    [Flag, 'Resultados informados', fmt(done), fmt(pending) + ' sem confirmação', '#eeb15e'],
    [CheckCircle2, 'Conversões confirmadas', fmt(confirmed), 'Validadas pelo proprietário', '#48dbb5'],
    [Percent, 'Taxa de conversão', percent(confirmed, entries), 'Confirmadas por entrada', '#ce9afe'],
  ] as const
  const labels = by === 'source' ? sources : devices
  return (
    <>
      <div className="metrics presence goalmetrics">
        {cards.map(([Icon, title, value, subtitle, color]) => (
          <section className="panel metric" key={title}>
            <span>
              <Icon size={16} color={color} />
              {title}
            </span>
            <strong>{value}</strong>
            <small>{subtitle}</small>
          </section>
        ))}
      </div>
      {!entries ? (
        <section className="panel empty">
          <Target size={28} />
          <h2>Sem entradas neste período</h2>
          <p>Ative sessões e funis na integração e envie a primeira etapa após o consentimento.</p>
        </section>
      ) : (
        <div className="goalgrid">
          <section className="panel goalbox">
            <h2>Progresso do funil</h2>
            <p>Participação nas sessões que entraram</p>
            {goal.steps.map((token, i) => {
              const reached = sum(rows.filter((r) => r.stage > i))
              const stopped = rows.filter((r) => r.stage === i + 1)
              const closed = sum(stopped, 'closed')
              return (
                <div key={token} className="goalstep">
                  <div>
                    <span>
                      {i + 1}. {label(token)}
                    </span>
                    <b>{fmt(reached)}</b>
                    <small>{percent(reached, entries)}</small>
                  </div>
                  <div className="track">
                    <div style={{ width: (100 * reached) / entries + '%' }} />
                  </div>
                  {i < goal.steps.length - 1 ? (
                    <small>
                      {fmt(closed)} sem avanço em 24 h · {fmt(sum(stopped) - closed)} em aberto
                    </small>
                  ) : (
                    <small>{fmt(pending)} aguardando confirmação</small>
                  )}
                </div>
              )
            })}
            <div className="goalstep verified">
              <div>
                <span>Confirmação do proprietário</span>
                <b>{fmt(confirmed)}</b>
                <small>{percent(confirmed, entries)}</small>
              </div>
              <div className="track">
                <div style={{ width: (100 * confirmed) / entries + '%' }} />
              </div>
            </div>
          </section>
          <section className="panel goalbox">
            <div className="goaltools">
              <h2>Conversões</h2>
              <select
                aria-label="Agrupar conversões por"
                value={by}
                onChange={(e) => setBy(e.target.value as typeof by)}
              >
                <option value="source">Origem</option>
                <option value="device">Dispositivo</option>
              </select>
            </div>
            <div className="goalline">
              <span>{by === 'source' ? 'Origem' : 'Dispositivo'}</span>
              <span>Entradas</span>
              <span>Confirm.</span>
              <span>Taxa</span>
            </div>
            {Object.entries(labels).map(([key, name]) => {
              const group = rows.filter((r) => r[by] === key)
              if (!group.length) return null
              const n = sum(group),
                c = sum(group, 'confirmed')
              return (
                <div key={key} className="goalline">
                  <span>{name}</span>
                  <b>{fmt(n)}</b>
                  <b>{fmt(c)}</b>
                  <span>{percent(c, n)}</span>
                </div>
              )
            })}
          </section>
        </div>
      )}
    </>
  )
}

async function simulate(site: Site, goal: Goal) {
  const tracker = createTracker({
    siteId: site.id,
    collector: demoCollector,
    measureVisits: true,
    measureGoals: true,
  })
  try {
    tracker.setConsent(true)
    for (const token of goal.steps.slice(0, -1)) {
      const [kind, code] = token.split(':')
      const accepted =
        kind === 'page_view'
          ? tracker.track({ type: 'page_view', page: code })
          : kind === 'section_view'
            ? tracker.track({ type: 'section_view', section: code })
            : kind === 'contact_clicked'
              ? tracker.track({ type: 'contact_clicked', channel: code })
              : tracker.track({ type: 'custom', name: code })
      if (!accepted) throw Error()
    }
    const id = tracker.reportOutcome(goal.steps.at(-1)!.split(':')[1])
    await tracker.flush()
    if (!id) throw Error()
    return id
  } finally {
    tracker.destroy()
  }
}

function Actions({
  goal,
  site,
  reload,
  canSend,
}: {
  goal: Goal
  site: Site
  reload: () => void
  canSend: boolean
}) {
  const [receipt, setReceipt] = useState('')
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, notify] = useState('')
  const [archive, ask] = useState(false)
  async function act(action: 'confirm' | 'archive' | 'simulate') {
    setBusy(true)
    notify('')
    try {
      if (action === 'simulate') {
        setChecked(false)
        const id = await simulate(site, goal)
        setReceipt(id)
        notify('Tentativa de envio concluída. Confira o resultado informado antes de confirmar o teste.')
      } else {
        await api(
          'sites/' + site.id + '/goals/' + goal.id + '/' + action,
          'POST',
          action === 'confirm' ? { receipt: receipt.trim() } : {},
        )
        notify(
          action === 'confirm'
            ? 'Conversão confirmada. O mesmo recibo conta uma única vez.'
            : 'Meta arquivada.',
        )
        setReceipt('')
        setChecked(false)
        ask(false)
      }
      reload()
    } catch (err) {
      notify(
        err instanceof Error && err.message ? err.message : 'Não foi possível concluir. Tente novamente.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="panel goalbox goalactions">
      <div className="goaltools">
        <h2>Confirmar resultado</h2>
        {!goal.archived && !archive && (
          <button className="light" disabled={busy} onClick={() => ask(true)}>
            <Archive size={14} />
            Arquivar meta
          </button>
        )}
      </div>
      {archive && !goal.archived && (
        <div className="goaltools">
          <p>O arquivamento interrompe o funil e preserva os registros até a retenção expirar.</p>
          <button disabled={busy} onClick={() => ask(false)}>
            Cancelar
          </button>
          <button disabled={busy} onClick={() => act('archive')}>
            Confirmar arquivamento
          </button>
        </div>
      )}
      <p>
        Confira o resultado no sistema de origem antes de validar o recibo retornado por{' '}
        <code>reportOutcome</code>. Um clique ou uma etapa final informada pelo navegador, por si só, não
        comprova a conversão.
      </p>
      {canSend && (
        <div className="goaltools">
          <button disabled={busy} onClick={() => act('simulate')}>
            <FlaskConical size={15} />
            Simular funil
          </button>
          <small>Registra uma sessão sintética com todas as etapas e preenche o recibo.</small>
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy && checked && receipt.trim()) void act('confirm')
        }}
      >
        <label>
          Recibo do resultado
          <input
            value={receipt}
            disabled={busy}
            onChange={(e) => {
              setReceipt(e.target.value)
              setChecked(false)
              notify('')
            }}
            placeholder="UUID do evento final"
            required
            maxLength={36}
            autoComplete="off"
            pattern="[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-4[a-fA-F0-9]{3}-[8-9aAbB][a-fA-F0-9]{3}-[a-fA-F0-9]{12}"
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={checked}
            disabled={busy}
            onChange={(e) => setChecked(e.target.checked)}
          />
          Verifiquei a conclusão {demo ? 'do teste' : 'no sistema de origem'}
        </label>
        <button className="primary" disabled={busy || !checked || !receipt.trim()}>
          Confirmar conversão
        </button>
      </form>
      {message && <p role="status">{message}</p>}
    </section>
  )
}

export function Goals({ site, owner, revision }: { site: Site; owner: boolean; revision: number }) {
  const [days, setDays] = useState(14)
  const [selected, select] = useState('')
  const [creating, create] = useState(false)
  const [data, setData] = useState<Report>()
  const [counter, tick] = useState(0)
  const [error, fail] = useState(false)
  const reload = () => tick((n) => n + 1)
  useEffect(() => {
    let live = true
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10000)
    fail(false)
    api<Report>('sites/' + site.id + '/goals?days=' + days, 'GET', undefined, controller.signal)
      .then((res) => {
        if (res.siteId !== site.id) throw Error()
        if (live) setData(res)
      })
      .catch(() => {
        if (live) {
          fail(true)
          setData(undefined)
        }
      })
      .finally(() => clearTimeout(timer))
    return () => {
      live = false
      clearTimeout(timer)
      controller.abort()
    }
  }, [site.id, days, counter, revision])
  const goal = data?.goals.find((g) => g.id === selected) ?? data?.goals[0]
  const missing = goal?.steps.filter((k) => !tokens(site).includes(k)) ?? []
  const canSend =
    demo &&
    owner &&
    !!demoCollector &&
    site.origins.includes(location.origin) &&
    site.enabled &&
    missing.length === 0 &&
    !goal?.archived
  return (
    <div className="goalpage">
      <div className="goaltools">
        {data && goal && (
          <select
            className="goalpicker"
            aria-label="Meta selecionada"
            value={goal.id}
            onChange={(e) => select(e.target.value)}
          >
            {data.goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
                {g.archived ? ' · Arquivada' : ''}
              </option>
            ))}
          </select>
        )}
        <div className="periods">
          {[1, 7, 14, 30].map((n) => (
            <button
              key={n}
              aria-pressed={days === n}
              onClick={() => {
                if (n !== days) {
                  setData(undefined)
                  setDays(n)
                }
              }}
            >
              {n === 1 ? 'Hoje' : n + ' dias'}
            </button>
          ))}
        </div>
        {owner && (
          <button className="primary" onClick={() => create(true)}>
            <Plus size={15} />
            Nova meta
          </button>
        )}
      </div>
      {creating && (
        <Creator
          site={site}
          close={() => create(false)}
          saved={(id) => {
            select(id)
            create(false)
            reload()
          }}
        />
      )}
      {error ? (
        <p role="alert">
          Não foi possível carregar as metas. <button onClick={reload}>Tentar novamente</button>
        </p>
      ) : !data ? (
        <p role="status">Consultando metas…</p>
      ) : !goal ? (
        <section className="panel empty">
          <Target size={32} />
          <h2>Nenhuma meta cadastrada</h2>
          <p>
            {owner
              ? 'Crie uma meta com os códigos cadastrados em Sites.'
              : 'O proprietário pode configurar as metas deste site.'}
          </p>
        </section>
      ) : (
        <>
          <p className="goalscope">
            {data.days} {data.days === 1 ? 'dia' : 'dias'} em UTC, incluindo hoje · Por início de sessão
            {data.days < days ? ' · Limitado pela retenção' : ''}
          </p>
          {goal.archived ? (
            <p className="goalwarn">Meta arquivada. A coleta de progresso está encerrada.</p>
          ) : missing.length > 0 ? (
            <p className="goalwarn">Códigos desativados em Sites · {missing.map(label).join(', ')}</p>
          ) : null}
          <Summary goal={goal} rows={data.groups.filter((r) => r.goal === goal.id)} />
          {owner && <Actions key={goal.id} goal={goal} site={site} reload={reload} canSend={canSend} />}
          <details className="panel formulas">
            <summary>Etapas e critérios de contagem</summary>
            <ol>
              {goal.steps.map((s) => (
                <li key={s}>{label(s)}</li>
              ))}
            </ol>
            <p>
              Ative a medição de sessões e funis em Sites → Instalar SDK. A coleta começa após consentimento.
              O funil conta apenas eventos novos recebidos em ordem na mesma sessão, com limite de 24 horas
              desde o início dela.
            </p>
            <p>
              Cada sessão entra uma vez. A taxa divide sessões confirmadas pelas entradas. A etapa final gera
              um resultado informado. A confirmação depende da verificação pelo proprietário.
            </p>
            <p>
              Sem avanço em 24 horas indica possível abandono. Sessões ainda dentro da janela permanecem em
              aberto. Perdas de envio também afetam a sequência. O histórico do funil expira junto com o
              detalhe da sessão.
            </p>
          </details>
        </>
      )}
    </div>
  )
}
