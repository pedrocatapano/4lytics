import { journeyMeter } from './journey.ts'
import type { Journey } from '../contracts/journey.ts'
import { publicCampaign, maxActive, type Campaign } from '../contracts/campaigns.ts'
import type { TrackerEvent } from './index.ts'

const inactivity = 30 * 60_000
const idle = 30_000
const maxAge = 24 * 60 * 60_000

export function sourceGroup(referrer: string, ownHost: string) {
  if (!referrer) return 'direct'
  try {
    const host = new URL(referrer).hostname
    if (host === ownHost) return 'internal'
    const matches = (...domains: string[]) => domains.some((d) => host === d || host.endsWith('.' + d))
    if (matches('linkedin.com', 'lnkd.in')) return 'linkedin'
    if (matches('github.com')) return 'github'
    if (matches('google.com', 'google.com.br', 'google.it', 'bing.com', 'duckduckgo.com', 'search.yahoo.com'))
      return 'search'
    if (matches('instagram.com', 'facebook.com', 'x.com', 'twitter.com', 't.co', 'reddit.com', 'tiktok.com'))
      return 'social'
    return 'referral'
  } catch {
    return 'direct'
  }
}

export function scrollBand(top: number, viewport: number, height: number) {
  const distance = height - viewport
  if (distance <= 0 || viewport <= 0) return null
  const percent = (100 * Math.max(0, top)) / distance
  return [100, 90, 75, 50, 25, 0].find((bound) => percent >= bound) ?? 0
}

// Consulta local somente após adesão, consentimento e primeiro evento.
function matchCampaign(catalog?: readonly Campaign[]) {
  if (!catalog?.length || catalog.length > maxActive) return
  try {
    const query = new URLSearchParams(location.search)
    const get = (name: string) => {
      const values = query.getAll('utm_' + name)
      return values.length === 1 ? values[0] : undefined
    }
    const campaign = get('campaign'),
      source = get('source'),
      medium = get('medium')
    const matches = catalog.filter(
      (c) => c.campaign === campaign && c.source === source && c.medium === medium,
    )
    if (matches.length === 1) return publicCampaign(matches[0]).id
  } catch {
    // Configuração inválida não deve interromper a visita.
  }
}

export type Visit = {
  journey?: Journey
  clicks?: number
  ended?: true
  campaign?: string
  id: string
  device: 'mobile' | 'tablet' | 'desktop'
  source: ReturnType<typeof sourceGroup>
  views: number
  active: number
  contact: boolean
  depth: number | null
}

// Nenhum listener até haver consentimento e ao menos um evento explícito.
export function observeVisit(
  publish: (snapshot: Visit) => void,
  flush: () => void,
  campaigns?: readonly Campaign[],
  measureNavigation = false,
) {
  const controller = new AbortController()
  const options = { passive: true, signal: controller.signal }
  let started = Date.now()
  let last = started
  let sampled = started
  let elapsed = 0
  let foreground = !document.hidden && document.hasFocus()
  let changed = ''
  let timer: ReturnType<typeof setTimeout> | undefined

  function newVisit(first: boolean): Visit {
    return {
      id: crypto.randomUUID(),
      campaign: first ? matchCampaign(campaigns) : undefined,
      device: window.innerWidth < 768 ? 'mobile' : window.innerWidth < 1024 ? 'tablet' : 'desktop',
      source: first ? sourceGroup(document.referrer, location.hostname) : 'internal',
      views: 0,
      ...(measureNavigation ? { clicks: 0 } : {}),
      active: 0,
      contact: false,
      depth: null,
    }
  }
  let meter = measureNavigation ? journeyMeter() : undefined
  let current = newVisit(true)
  function sample(now: number) {
    if (foreground) {
      const delta = Math.max(0, Math.min(now, last + idle, started + maxAge) - sampled)
      meter?.sample(delta)
      elapsed += delta
      current.active = Math.min(86400, Math.floor(elapsed / 1000))
    }
    sampled = now
  }
  function measureDepth() {
    const band = scrollBand(window.scrollY, window.innerHeight, document.scrollingElement?.scrollHeight ?? 0)
    if (band !== null) current.depth = Math.max(current.depth ?? 0, band)
  }
  function snapshot() {
    sample(Date.now())
    if (foreground) measureDepth()
    if (meter && current.views) current.journey = meter.snapshot()
    const key = JSON.stringify(current)
    if (key === changed) return false
    changed = key
    publish({ ...current })
    return true
  }
  function finishInterval() {
    timer = undefined
    if (snapshot()) flush()
    if (foreground && Date.now() - last < idle) schedule()
  }
  function schedule() {
    if (timer === undefined && foreground) timer = setTimeout(finishInterval, idle)
  }
  function interaction() {
    if (!foreground) return
    const now = Date.now()
    sample(now)
    if (now - last >= inactivity || now - started >= maxAge) {
      if (snapshot()) flush()
      current = newVisit(false)
      if (meter) meter = journeyMeter()
      started = now
      elapsed = 0
    }
    last = now
    schedule()
  }
  function visibility() {
    const now = Date.now()
    sample(now)
    foreground = !document.hidden && document.hasFocus()
    if (!foreground) {
      clearTimeout(timer)
      timer = undefined
      snapshot()
      flush()
    } else interaction()
  }
  let lastScroll = -Infinity
  function onScroll() {
    if (foreground && Date.now() - lastScroll >= 200) {
      lastScroll = Date.now()
      interaction()
      measureDepth()
    }
  }
  for (const name of ['pointerdown', 'keydown', 'touchstart', 'wheel'])
    window.addEventListener(name, interaction, options)
  // Contar apenas ativações confiáveis. Não ler texto, alvo ou coordenadas.
  if (measureNavigation)
    window.addEventListener(
      'click',
      (event) => {
        if (!foreground || !event.isTrusted) return
        interaction()
        current.clicks = Math.min(999999, (current.clicks ?? 0) + 1)
        snapshot()
      },
      { ...options, capture: true },
    )
  window.addEventListener('scroll', onScroll, options)
  document.addEventListener('visibilitychange', visibility, options)
  window.addEventListener('blur', visibility, options)
  window.addEventListener('focus', visibility, options)
  window.addEventListener('pageshow', visibility, options)
  window.addEventListener(
    'pagehide',
    (event) => {
      if (measureNavigation && !event.persisted) current.ended = true
      snapshot()
      foreground = false
      clearTimeout(timer)
      timer = undefined
      flush()
    },
    options,
  )
  return {
    record(event: TrackerEvent) {
      interaction()
      if (event.type === 'page_view') current.views = Math.min(99999, current.views + 1)
      if (event.type === 'contact_clicked') current.contact = true
      meter?.record(event, current.views)
      snapshot()
      return { ...current }
    },
    snapshot,
    end() {
      if (measureNavigation) current.ended = true
      snapshot()
      foreground = false
      controller.abort()
      clearTimeout(timer)
    },
    leaveSection(code: string) {
      if (!meter) return
      sample(Date.now())
      meter.leave(code)
    },
    stop() {
      controller.abort()
      clearTimeout(timer)
    },
  }
}
