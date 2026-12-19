import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createTracker, type TrackerEvent } from '../packages/tracker-sdk/index.ts'

const options = { collector: 'http://127.0.0.1:8787', siteId: '11111111-1111-4111-8111-111111111111' }
const request = vi.fn<typeof fetch>()
const view = { type: 'page_view' } as const
const body = (index: number) => JSON.parse(String(request.mock.calls[index][1]?.body))
let tracker: ReturnType<typeof createTracker>

beforeEach(() => {
  vi.useFakeTimers()
  request.mockReset().mockResolvedValue(new Response(null, { status: 200 }))
  vi.stubGlobal('fetch', request)
  tracker = createTracker(options)
})

afterEach(() => {
  tracker.destroy()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('exige opt-in explícito e descarta a fila ao revogar', async () => {
  expect(tracker.track(view)).toBe(false)
  tracker.setConsent('true' as unknown as boolean)
  expect(tracker.track(view)).toBe(false)
  tracker.setConsent(true)
  expect(tracker.track(view)).toBe(true)
  tracker.setConsent(false)
  tracker.setConsent(true)
  await tracker.flush()
  await vi.advanceTimersByTimeAsync(2000)
  expect(request).not.toHaveBeenCalled()
  tracker.destroy()
  tracker.setConsent(true)
  expect(tracker.track(view)).toBe(false)
})

test('usa o contrato v1 sem credenciais ou referrer e copia somente valores permitidos', async () => {
  tracker.setConsent(true)
  const event = { type: 'custom' as const, name: 'trial_started' }
  tracker.track(view)
  tracker.track({ type: 'contact_clicked', channel: 'email' })
  tracker.track({ type: 'section_view', section: 'pricing' })
  tracker.track(event)
  event.name = 'changed'
  await vi.advanceTimersByTimeAsync(1999)
  expect(request).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(request).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledWith(options.collector + '/v1/sites/' + options.siteId + '/events',
    expect.objectContaining({
      method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer',
      redirect: 'error', headers: { 'Content-Type': 'application/json' },
    }))
  const id = expect.stringMatching(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
  expect(body(0)).toEqual({ events: [
    { type: 'page_view', id },
    { type: 'contact_clicked', channel: 'email', id },
    { type: 'section_view', section: 'pricing', id },
    { type: 'custom', name: 'trial_started', id },
  ] })
})

test('rejeita propriedades inesperadas, conteúdo livre, configuração insegura e falta de UUID', async () => {
  tracker.setConsent(true)
  for (const input of [null, {}, { type: 'page_view', url: 'https://example.test' },
    { type: 'section_view', section: 'a'.repeat(49) }, { type: 'custom', name: 'texto livre' },
    { type: 'contact_clicked', channel: 'x@example.test' }, { type: 'custom', name: ['valid'] },
    { type: 'custom', name: 'valid', id: 'forged' }]) {
    expect(tracker.track(input as TrackerEvent)).toBe(false)
  }
  for (const collector of ['invalid', 'http://example.test', 'https://user:key@example.test',
    'https://example.test?token=x', 'https://example.test/path', 'http://localhost.example.test']) {
    const invalid = createTracker({ ...options, collector })
    invalid.setConsent(true)
    expect(invalid.track(view)).toBe(false)
  }
  vi.stubGlobal('crypto', undefined)
  expect(tracker.track(view)).toBe(false)
  await tracker.flush()
  expect(request).not.toHaveBeenCalled()
})

test('agrupa até 20 itens e limita o fluxo a 60 por minuto', async () => {
  tracker.setConsent(true)
  for (let i = 0; i < 60; i++) expect(tracker.track(view)).toBe(true)
  expect(tracker.track(view)).toBe(false)
  await Promise.all([tracker.flush(), tracker.flush()])
  expect(request).toHaveBeenCalledTimes(3)
  const ids = new Set<string>()
  for (const i of [0, 1, 2]) {
    expect(body(i).events).toHaveLength(20)
    for (const event of body(i).events) ids.add(event.id)
  }
  expect(ids.size).toBe(60)
  expect(tracker.track(view)).toBe(false)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(tracker.track(view)).toBe(true)
})

test('repete o mesmo corpo uma única vez em falha de rede ou 5xx', async () => {
  request.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(new Response(null, { status: 503 }))
  tracker.setConsent(true)
  tracker.track(view)
  const flushed = tracker.flush()
  await vi.advanceTimersByTimeAsync(499)
  expect(request).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  await flushed
  await vi.advanceTimersByTimeAsync(20_000)
  expect(request).toHaveBeenCalledTimes(2)
  expect(body(1)).toEqual(body(0))
})

test('descarta um erro 4xx visível sem repetição', async () => {
  request.mockResolvedValueOnce(new Response(null, { status: 400 }))
  tracker.setConsent(true)
  tracker.track(view)
  await tracker.flush()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(request).toHaveBeenCalledTimes(1)
})

test('revogar durante a espera impede reenvio mesmo com novo consentimento', async () => {
  request.mockRejectedValueOnce(new Error('offline'))
  tracker.setConsent(true)
  tracker.track(view)
  const pending = tracker.flush()
  await vi.advanceTimersByTimeAsync(100)
  tracker.setConsent(false)
  tracker.setConsent(true)
  tracker.track({ type: 'custom', name: 'new_event' })
  await tracker.flush()
  await pending
  await vi.advanceTimersByTimeAsync(500)
  expect(request).toHaveBeenCalledTimes(2)
  expect(body(1).events).toEqual([{ type: 'custom', name: 'new_event', id: expect.any(String) }])
})

function hangUntilAborted() {
  request.mockImplementationOnce((_, init) => new Promise((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
  }))
}

test('aborta lote em trânsito e ignora o restante ao revogar', async () => {
  hangUntilAborted()
  tracker.setConsent(true)
  for (let i = 0; i < 21; i++) tracker.track(view)
  const pending = tracker.flush()
  await vi.advanceTimersByTimeAsync(0)
  tracker.setConsent(false)
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true)
  await pending
  expect(request).toHaveBeenCalledTimes(1)
})

test('interrompe uma requisição lenta e preserva o ID na repetição', async () => {
  hangUntilAborted()
  tracker.setConsent(true)
  tracker.track(view)
  const pending = tracker.flush()
  await vi.advanceTimersByTimeAsync(5500)
  await pending
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true)
  expect(body(0)).toEqual(body(1))
})
