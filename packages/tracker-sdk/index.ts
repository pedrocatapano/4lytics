import type { Campaign } from '../contracts/campaigns.ts'
import type { Technical } from '../contracts/events.ts'
import type { observePerformance } from './performance.ts'
import { observeVisit, type Visit } from './behavior.ts'
/** A aplicação escolhe os eventos. O SDK não lê o conteúdo da página. */
export type TrackerEvent =
  | { type: 'page_view'; page?: string }
  | { type: 'section_view'; section: string }
  | { type: 'contact_clicked'; channel: string }
  | { type: 'custom'; name: string }

export type Delivery = {
  receipt: string
  status: 'queued' | 'accepted' | 'rejected' | 'limited' | 'unknown'
}

type Session = {
  lifecycle?: AbortController
  ending?: boolean
  delivery?: Delivery
  observer?: ReturnType<typeof observeVisit>
  monitor?: ReturnType<typeof observePerformance>
  technical?: Technical
  visit?: Visit
  currentPage?: { code: string; at: number }
  queue: (TrackerEvent & { id: string; page?: string; previous?: string; scope?: Visit })[]
  timestamps: number[]
  timer?: ReturnType<typeof setTimeout>
  request?: AbortController
  resume?: () => void
  sending?: Promise<void>
}

const batchSize = 20
const eventLimit = 60
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const identifier = (value: string) => typeof value === 'string' && /^[a-z][a-z0-9_]{0,47}$/.test(value)

function destination(collector: string, siteId: string) {
  try {
    if (typeof siteId !== 'string' || !uuid.test(siteId)) return
    const url = new URL(collector)
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return
    return url.origin + '/v1/sites/' + siteId + '/events'
  } catch {
    return
  }
}

// Reconstruir a partir de primitivas impede o envio de campos extras e de
// alterações no objeto original que ocorram enquanto ele aguarda na fila.
function sanitize(input: TrackerEvent): TrackerEvent | undefined {
  const keys = Object.keys(input)
  const { type } = input
  if (!keys.includes('type')) return
  if (type === 'page_view' && keys.length === 1) return { type }
  if (keys.length !== 2) return
  if (type === 'page_view' && keys.includes('page')) {
    const { page } = input
    if (page && identifier(page)) return { type, page }
  }
  if (type === 'section_view' && keys.includes('section')) {
    const { section } = input
    if (identifier(section)) return { type, section }
  }
  if (type === 'contact_clicked' && keys.includes('channel')) {
    const { channel } = input
    if (identifier(channel)) return { type, channel }
  }
  if (type === 'custom' && keys.includes('name')) {
    const { name } = input
    if (identifier(name)) return { type, name }
  }
}

export function createTracker(options: {
  collector: string
  siteId: string
  measureVisits?: boolean
  measureGoals?: boolean
  measureNavigation?: boolean
  campaigns?: readonly Campaign[]
  monitor?: typeof observePerformance
}) {
  const url = destination(options.collector, options.siteId)
  let active: Session | undefined
  let destroyed = false

  function setConsent(granted: boolean) {
    if (granted === true && url && !destroyed) {
      if (active) return
      const session: Session = { queue: [], timestamps: [] }
      active = session
      if (typeof document !== 'undefined' && typeof window !== 'undefined') {
        // O observador de sessões consolida a atividade antes do envio. Sem ele,
        // o lote básico também precisa sair se a página fechar antes do timer.
        session.lifecycle = new AbortController()
        const { signal } = session.lifecycle
        const sendPending = () => {
          if (active === session && !session.observer) void flush()
        }
        document.addEventListener(
          'visibilitychange',
          () => {
            if (document.hidden) sendPending()
          },
          { signal },
        )
        window.addEventListener('pagehide', sendPending, { signal })
      }
      try {
        session.monitor = options.monitor?.(url, (value) => {
          if (active !== session) return
          session.technical = value
          void flush()
        })
      } catch {
        /* Falhas de medição não interrompem o rastreador. */
      }
      return
    }
    const previous = active
    active = undefined
    if (!previous) return
    previous.lifecycle?.abort()
    previous.monitor?.stop()
    previous.technical = undefined
    previous.observer?.stop()
    previous.visit = undefined
    previous.queue.length = 0
    previous.timestamps.length = 0
    clearTimeout(previous.timer)
    previous.resume?.()
    previous.request?.abort()
  }

  async function send(session: Session, body: string): Promise<Delivery['status']> {
    for (let attempt = 0; attempt < 2 && active === session && url; attempt++) {
      const request = new AbortController()
      session.request = request
      const timeout = setTimeout(() => request.abort(), 5000)
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          redirect: 'error',
          cache: 'no-store',
          keepalive: true,
          signal: request.signal,
        })
        if (response.status === 200) return 'accepted'
        if (response.status === 429) return 'limited'
        if (response.status >= 400 && response.status < 500) return 'rejected'
        if (response.status < 500) return 'unknown'
      } catch {
        // Uma falha de transporte pode ter ocorrido depois da gravação.
      } finally {
        clearTimeout(timeout)
        session.request = undefined
      }
      if (attempt === 0 && active === session) {
        await new Promise<void>((resolve) => {
          session.resume = resolve
          session.timer = setTimeout(resolve, 500)
        })
        session.resume = undefined
      }
    }
    return 'unknown'
  }

  function schedule(session: Session, full: boolean) {
    if (full) void flush()
    else if (!session.sending && !session.timer) session.timer = setTimeout(flush, 2000)
  }

  function flush(): Promise<void> {
    const session = active
    if (!session) return Promise.resolve()
    session.observer?.snapshot()
    if (session.sending) return session.sending
    if (!session.queue.length && !session.visit && !session.technical)
      return Promise.resolve()
    clearTimeout(session.timer)
    session.timer = undefined
    session.sending = Promise.resolve().then(async () => {
      try {
        while (
          active === session &&
          (session.queue.length || session.visit || session.technical)
        ) {
          if (session.technical) {
            const technical = session.technical
            session.technical = undefined
            await send(session, JSON.stringify({ events: [], technical }))
            continue
          }
          // Uma fila pode atravessar a renovação de sessão durante um reenvio.
          // Cada lote de funil carrega apenas eventos da mesma visita.
          const firstScope = session.queue[0]?.scope
          const boundary = session.queue.findIndex((e) => e.scope?.id !== firstScope?.id)
          const chunk = session.queue.splice(0, boundary < 0 ? batchSize : Math.min(boundary, batchSize))
          const scope = chunk.at(-1)?.scope
          const events = chunk.map(({ scope, ...event }) => event)
          let visit = scope
          if (!scope || session.visit?.id === scope.id) {
            visit = session.visit ?? scope
            session.visit = undefined
          }
          const status = await send(
            session,
            JSON.stringify({
              events,
              visit,
              goals: scope && options.measureGoals === true ? true : undefined,
            }),
          )
          const first = session.delivery
          if (first && events.some((e) => e.id === first.receipt)) first.status = status
        }
      } catch {
        // Falhas de APIs do navegador nunca devem interromper o site.
        session.queue.length = 0
        if (session.delivery?.status === 'queued') session.delivery.status = 'unknown'
      } finally {
        session.sending = undefined
      }
    })
    return session.sending
  }

  function enqueue(input: TrackerEvent, requireScope = false): string | false {
    const session = active
    if (!session || session.ending || session.queue.length >= eventLimit) return false
    try {
      const now = Date.now()
      const times = session.timestamps
      if (times.length === eventLimit && now - times[0] < 60_000) return false
      const event = sanitize(input)
      if (!event || active !== session) return false
      const id = crypto.randomUUID()
      if (times.length === eventLimit) times.shift()
      times.push(now)
      let scope: Visit | undefined
      if (options.measureVisits === true && typeof window !== 'undefined') {
        try {
          session.observer ??= observeVisit(
            (visit) => {
              session.visit = visit
            },
            () => void flush(),
            options.campaigns,
            options.measureNavigation === true,
          )
          const snapshot = session.observer.record(event)
          if (options.measureGoals === true || options.measureNavigation === true) scope = snapshot
        } catch {
          session.observer?.stop()
          session.observer = undefined
        }
      }
      if (requireScope && !scope) return false
      // A sequência só existe na memória desta instância e dentro
      // do período de consentimento. Não inferir códigos a partir da URL.
      const current = session.currentPage
      if (current && (now < current.at || now - current.at >= 30 * 60_000)) session.currentPage = undefined
      const prior = session.currentPage?.code
      if (event.type === 'page_view') {
        // Reutiliza o UUID do primeiro page_view, sem outro envio ou armazenamento persistente.
        session.delivery ??= { receipt: id, status: 'queued' }
        session.currentPage = event.page ? { code: event.page, at: now } : undefined
        const link = prior && event.page && prior !== event.page ? { previous: prior } : {}
        session.queue.push({ ...event, id, ...link, scope })
      } else {
        if (session.currentPage) session.currentPage.at = now
        const context = prior && event.type === 'section_view' ? { page: prior } : {}
        session.queue.push({ ...event, id, ...context, scope })
      }
      schedule(session, session.queue.length >= batchSize)
      return id
    } catch {
      return false
    }
  }

  function destroy() {
    destroyed = true
    setConsent(false)
  }

  return {
    setConsent,
    track(input: TrackerEvent) {
      return Boolean(enqueue(input))
    },
    async finish() {
      const session = active
      if (!session) return
      session.ending = true
      session.observer?.end()
      await flush()
      if (active === session) destroy()
    },
    leaveSection(code: string) {
      if (identifier(code)) active?.observer?.leaveSection(code)
    },
    reportOutcome(name: string) {
      if (options.measureVisits !== true || options.measureGoals !== true) return false
      return enqueue({ type: 'custom', name }, true)
    },
    flush,
    destroy,
    flushPerformance() {
      active?.monitor?.flush()
      return flush()
    },
    get delivery(): Delivery | undefined {
      return active?.delivery && { ...active.delivery }
    },
    get monitoring() {
      return !!active?.monitor
    },
  }
}
