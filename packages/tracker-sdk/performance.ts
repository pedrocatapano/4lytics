import { onLCP, onCLS, onINP, onTTFB, onFCP, type Metric } from 'web-vitals'
import type { Technical } from '../contracts/events.ts'

// A biblioteca mantém observadores pela vida do documento. Após revogar,
// a ponte é desligada e nenhuma segunda instância lê o histórico anterior.
let used = false
let report: ((metric: Metric) => void) | undefined
function forward(metric: Metric) {
  report?.(metric)
}
export function observePerformance(endpoint: string, publish: (value: Technical) => void) {
  if (used || typeof window === 'undefined') return
  const controller = new AbortController()
  const { signal } = controller
  const observers: PerformanceObserver[] = []
  const sample: Technical = {
    id: crypto.randomUUID(),
    revision: 0,
    device: window.innerWidth < 768 ? 'mobile' : window.innerWidth < 1024 ? 'tablet' : 'desktop',
    lcp: null,
    cls: null,
    inp: null,
    ttfb: null,
    fcp: null,
    load: null,
    scripts: 0,
    rejections: 0,
    failures: 0,
    tasks: null,
    resources: null,
    resourceMs: null,
  }
  used = true
  let dirty = true
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastSent = -Infinity
  function flush() {
    clearTimeout(timer)
    timer = undefined
    if (signal.aborted || !dirty || sample.revision === 65535) return
    dirty = false
    lastSent = Date.now()
    sample.revision++
    publish({ ...sample })
  }
  function changed() {
    dirty = true
    if (!signal.aborted && timer === undefined)
      timer = setTimeout(flush, Math.max(3000, lastSent + 30000 - Date.now()))
  }
  function stop() {
    report = undefined
    controller.abort()
    clearTimeout(timer)
    for (const observer of observers) observer.disconnect()
  }
  function watch(type: 'resource' | 'longtask') {
    try {
      if (!PerformanceObserver.supportedEntryTypes?.includes(type)) return
      const obs = new PerformanceObserver((list) => {
        if (signal.aborted) return
        for (const entry of list.getEntries()) {
          if (type === 'resource') {
            if (
              entry.name === endpoint ||
              !Number.isFinite(entry.duration) ||
              entry.duration < 0 ||
              sample.resources === 65535
            )
              continue
            sample.resources = (sample.resources ?? 0) + 1
            sample.resourceMs = Math.min(1000000000, (sample.resourceMs ?? 0) + Math.round(entry.duration))
          } else sample.tasks = Math.min(65535, (sample.tasks ?? 0) + 1)
          changed()
        }
      })
      obs.observe({ type, buffered: true })
      observers.push(obs)
      if (type === 'resource') sample.resourceMs = sample.resources = 0
      else sample.tasks = 0
    } catch {
      /* API ausente ou restrita. */
    }
  }
  const bounded = (value: number) =>
    Number.isFinite(value) && value >= 0 && value <= 3600000 ? Math.round(value) : null
  function loadTime() {
    if (signal.aborted) return
    try {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
      if (nav && nav.loadEventEnd > 0) {
        sample.load = bounded(nav.loadEventEnd)
        changed()
      }
    } catch {
      /* Navegação não disponível. */
    }
  }
  function count(key: 'scripts' | 'failures' | 'rejections') {
    sample[key] = Math.min(65535, sample[key] + 1)
    changed()
  }
  try {
    window.addEventListener(
      'error',
      (e: Event) => {
        if (e instanceof ErrorEvent) count('scripts')
        else if (
          e.target instanceof Element &&
          ['IMG', 'SCRIPT', 'LINK', 'VIDEO', 'AUDIO', 'SOURCE', 'IFRAME'].includes(e.target.tagName)
        )
          count('failures')
      },
      { signal, capture: true },
    )
    window.addEventListener('unhandledrejection', () => count('rejections'), { signal })
    if (document.readyState === 'complete') setTimeout(loadTime, 0)
    else window.addEventListener('load', () => setTimeout(loadTime, 0), { once: true, signal })
    watch('resource')
    watch('longtask')
    report = (metric) => {
      if (signal.aborted || metric.navigationType === 'back-forward-cache') return
      const key = metric.name.toLowerCase() as 'lcp' | 'cls' | 'inp' | 'fcp' | 'ttfb'
      sample[key] = bounded(metric.value * (key === 'cls' ? 1000 : 1))
      changed()
    }
    for (const register of [onLCP, onINP, onCLS, onFCP, onTTFB]) {
      try {
        register(forward, { reportAllChanges: true })
      } catch {
        /* Métrica indisponível. */
      }
    }
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) queueMicrotask(flush)
      },
      { signal },
    )
    window.addEventListener(
      'pagehide',
      () => {
        flush()
        stop()
      },
      { signal },
    )
    changed()
    return { stop, flush }
  } catch {
    stop()
    return
  }
}
