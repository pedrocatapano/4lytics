import { apiLatency } from './latency.ts'
import { useState, useEffect } from 'react'
import { Activity, Server, Database, Radio, HardDrive, RefreshCw, Clock3 } from 'lucide-react'
import { api, type Site } from './session.ts'
import type { Check, ServiceReport, StorageReport } from '../../packages/contracts/health.ts'

const services = [
  { key: 'admin', name: 'API administrativa', icon: Server, detail: 'Navegador até a API' },
  { key: 'collector', name: 'Coletor', icon: Radio, detail: 'API até o coletor' },
  { key: 'database', name: 'Banco de dados', icon: Database, detail: 'Transação de leitura' },
] as const
const labels = {
  ok: 'Disponível',
  failed: 'Falha',
  timeout: 'Tempo esgotado',
  unconfigured: 'Sem conexão configurada',
  unknown: 'Sem leitura',
}
const groups = {
  events: 'Eventos detalhados',
  daily_counts: 'Eventos por dia',
  visits: 'Sessões detalhadas',
  visit_counts: 'Sessões por dia',
  web_samples: 'Desempenho',
  goals: 'Metas cadastradas',
  goal_runs: 'Progresso dos funis',
  campaigns: 'Campanhas UTM',
  access_records: 'Registros de acesso',
}
const fmt = (n: number) => n.toLocaleString('pt-BR')
const bytes = (n: number) => {
  const step = n < 1024 ? 0 : n < 1048576 ? 1 : n < 1073741824 ? 2 : 3
  return (
    (n / 1024 ** step).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) +
    ' ' +
    ['B', 'KiB', 'MiB', 'GiB'][step]
  )
}
type Sample = { time: string; admin: Check; database: Check; collector: Check }
const time = () => new Date().toLocaleTimeString('pt-BR')
const unknown: Check = { status: 'unknown' }
const ms = (v: number) => (v < 1 ? '< 1 ms' : fmt(v) + ' ms')
const measurement = (v: Check) => (v.status === 'ok' ? ms(v.ms) : labels[v.status])
const describe = (value: Check) => labels[value.status] + (value.status === 'ok' ? ' · ' + ms(value.ms) : '')
const limit = 30

async function checkApi(signal: AbortSignal): Promise<Check> {
  const start = performance.now()
  try {
    const result = await api<{ status: string }>('health', 'GET', undefined, signal)
    return result.status === 'alive'
      ? { status: 'ok', ms: Math.max(0, Math.round(performance.now() - start)) }
      : { status: 'failed' }
  } catch {
    return { status: signal.aborted ? 'timeout' : 'failed' }
  }
}

function Storage({ site }: { site: Site }) {
  const [revision, reload] = useState(0)
  const [report, setReport] = useState<StorageReport>()
  const [when, setWhen] = useState('')
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(true)
  useEffect(() => {
    let disposed = false
    const controller = new AbortController()
    let started = false
    let timer: ReturnType<typeof setTimeout>
    function read() {
      if (started || document.hidden || disposed) return
      started = true
      setBusy(true)
      setFailed(false)
      timer = setTimeout(() => controller.abort(), 12000)
      api<StorageReport>('sites/' + site.id + '/storage', 'GET', undefined, controller.signal)
        .then((result) => {
          if (disposed) return
          if (result.siteId !== site.id || !Array.isArray(result.groups)) throw Error()
          setReport(result)
          setWhen(time())
        })
        .catch(() => {
          if (!disposed) {
            setFailed(true)
            setReport(undefined)
          }
        })
        .finally(() => {
          clearTimeout(timer)
          if (!disposed) setBusy(false)
        })
    }
    read()
    document.addEventListener('visibilitychange', read)
    return () => {
      disposed = true
      clearTimeout(timer)
      controller.abort()
      document.removeEventListener('visibilitychange', read)
    }
  }, [site.id, revision])
  const rows = report?.groups ?? []
  const sum = (key: 'bytes' | 'rows' | 'events' | 'expired') => rows.reduce((n, row) => n + row[key], 0)
  const total = sum('bytes')
  const partial = rows.some((r) => r.partial)
  const prefix = partial ? '≥ ' : ''
  return (
    <section className="panel spaceuse">
      <div className="row">
        <h2>
          <HardDrive size={17} />
          Armazenamento do site
        </h2>
        <button onClick={() => reload((v) => v + 1)} disabled={busy}>
          <RefreshCw size={13} />
          Recalcular
        </button>
      </div>
      {failed ? (
        <p role="alert">Falha ao calcular o armazenamento. Tente recalcular.</p>
      ) : busy ? (
        <p role="status">Calculando tamanho das linhas…</p>
      ) : (
        report && (
          <>
            <div className="spacegrid">
              <div className="spacetotals">
                <small>Tamanho estimado das linhas</small>
                <strong>
                  {prefix}
                  {bytes(total)}
                </strong>
                <p>
                  {prefix}
                  {fmt(sum('rows'))} registros · {prefix}
                  {fmt(sum('events'))} eventos
                </p>
                <div className="retention">
                  <Clock3 size={15} />
                  Retenção dos detalhes · {report.retention} {report.retention === 1 ? 'dia' : 'dias'}
                </div>
                <small className={sum('expired') ? 'warn' : ''}>
                  {prefix}
                  {fmt(sum('expired'))} detalhes aguardando descarte
                </small>
              </div>
              <div>
                {rows.map((row) => (
                  <div className="sizeitem" key={row.category}>
                    <div>
                      <span>{groups[row.category]}</span>
                      <b>
                        {row.partial ? '≥ ' : ''}
                        {bytes(row.bytes)}
                      </b>
                    </div>
                    <div className="track">
                      <div style={{ width: (total ? (100 * row.bytes) / total : 0) + '%' }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
            {partial && (
              <p className="warn">
                Leitura parcial. Limite de {fmt(report.limit)} linhas por tabela. Os valores são mínimos.
              </p>
            )}
            <small>
              Calculado às {when} · Atualização manual · Exclui índices, espaço livre e dados administrativos.
            </small>
          </>
        )
      )}
    </section>
  )
}

export function Infrastructure({
  site,
  interval,
  checkNow,
}: {
  site: Site
  interval: number
  checkNow: number
}) {
  const [history, setHistory] = useState<Sample[]>([])
  const [busy, setBusy] = useState(false)
  const [focus, setFocus] = useState<Sample>()
  useEffect(() => {
    let disposed = false
    let active = false
    let pending = document.hidden
    let controller: AbortController | undefined
    async function read() {
      if (disposed || active || document.hidden) return
      active = true
      setBusy(true)
      controller = new AbortController()
      const request = controller
      const timeout = setTimeout(() => request.abort(), 10000)
      try {
        const [admin, report] = await Promise.all([
          checkApi(request.signal),
          api<ServiceReport>('sites/' + site.id + '/health', 'GET', undefined, request.signal).catch(
            () => null,
          ),
        ])
        if (disposed) return
        const valid = report?.siteId === site.id
        const next: Sample = {
          time: time(),
          admin,
          collector: valid ? report.collector : unknown,
          database: valid ? report.database : unknown,
        }
        setHistory((old) => [...old.slice(1 - limit), next])
        setFocus(undefined)
      } finally {
        clearTimeout(timeout)
        active = false
        if (!disposed) setBusy(false)
      }
    }
    const visible = () => {
      if (!document.hidden && (interval || pending)) {
        pending = false
        void read()
      }
    }
    void read()
    const timer = interval ? window.setInterval(read, interval * 1000) : undefined
    document.addEventListener('visibilitychange', visible)
    return () => {
      disposed = true
      controller?.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [site.id, interval, checkNow])
  const latest = history.at(-1)
  const shown = focus ?? latest
  const latency = apiLatency(history.map((s) => s.admin))

  return (
    <div className="infrastructure">
      <div className="infronow" role="status">
        <span className={busy ? 'checking' : ''} />
        {busy
          ? 'Verificando serviços…'
          : latest
            ? 'Última verificação às ' + latest.time
            : 'Aguardando verificação'}
      </div>
      <div className="services">
        {services.map(({ key, name, icon: Icon, detail }) => {
          const current = latest?.[key] ?? unknown
          const samples = history
            .map((s) => s[key])
            .filter((c) => c.status !== 'unconfigured' && c.status !== 'unknown')
          const successes = samples.filter((c) => c.status === 'ok').length
          return (
            <section className="panel service" key={key}>
              <h2>
                <Icon size={16} />
                {name}
              </h2>
              <div className={'serviceState ' + current.status}>
                <span />
                {labels[current.status]}
              </div>
              <strong>{current.status === 'ok' ? ms(current.ms) : '—'}</strong>
              <small>{detail}</small>
              <p>
                {samples.length
                  ? 'Sucesso em ' + successes + ' de ' + samples.length
                  : 'Sem verificações concluídas'}
              </p>
            </section>
          )
        })}
      </div>
      <section className="panel checks">
        <div className="row">
          <h2>
            <Activity size={17} />
            Histórico desta tela
          </h2>
          <small>
            {history.length} de {limit} leituras
          </small>
        </div>
        <p>
          Latência da API · Mediana <b>{latency ? ms(latency.median) : '—'}</b> · p95{' '}
          <b>{latency ? ms(latency.p95) : '—'}</b>
        </p>
        <div className="checkgrid" onMouseLeave={() => setFocus(undefined)}>
          <div className="checknames">
            {services.map((s) => (
              <span key={s.key}>
                {s.key === 'admin' ? 'API' : s.key === 'database' ? 'Banco' : 'Coletor'}
              </span>
            ))}
          </div>
          {Array.from({ length: limit }, (_, i) => {
            const sample = history[i]
            return sample ? (
              <button
                className="checkcol"
                key={i}
                onClick={() => setFocus(sample)}
                onMouseEnter={() => setFocus(sample)}
                onFocus={() => setFocus(sample)}
                onBlur={() => setFocus(undefined)}
                aria-label={
                  sample.time +
                  ' · ' +
                  services.map((s) => s.name + ' ' + describe(sample[s.key])).join(' · ')
                }
                aria-pressed={shown === sample}
              >
                {services.map((s) => (
                  <span key={s.key} className={sample[s.key].status} />
                ))}
              </button>
            ) : (
              <div className="checkcol" key={i} aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
            )
          })}
        </div>
        <div className="checkread">
          {shown && (
            <>
              <b>{shown.time}</b>
              {services.map((s) => (
                <span key={s.key}>
                  {s.key === 'admin' ? 'API' : s.key === 'database' ? 'Banco' : 'Coletor'} ·{' '}
                  {measurement(shown[s.key])}
                </span>
              ))}
            </>
          )}
        </div>
        <small>
          As leituras ficam nesta tela enquanto ela estiver aberta. A atualização automática pausa com a aba
          oculta.
        </small>
      </section>
      <Storage site={site} />
      <details className="panel formulas">
        <summary>O que as verificações medem?</summary>
        <p>
          A API responde a uma chamada autenticada. A latência inclui o caminho entre este navegador e a API.
          A mediana e o percentil 95 usam as respostas bem-sucedidas. O histórico guarda as últimas 30
          verificações locais e não representa disponibilidade contínua.
        </p>
        <p>
          O banco é verificado com uma transação de leitura autorizada para o site. O coletor precisa
          responder ao servidor com o estado esperado. Esse teste não grava eventos nem verifica o site
          monitorado. A coleta pode estar pausada mesmo com o serviço disponível.
        </p>
        <p>
          Sem leitura indica que a verificação não pôde ser confirmada. A estimativa de armazenamento soma as
          linhas de eventos, sessões, amostras técnicas e totais diários do site. Os eventos agregados contam
          pelo volume que representam. O tamanho em disco e a cota do provedor podem ser diferentes.
        </p>
      </details>
    </div>
  )
}
