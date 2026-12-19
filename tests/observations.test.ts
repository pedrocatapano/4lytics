import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { sourceGroup, scrollBand } from '../packages/tracker-sdk/behavior.ts'
import { createTracker } from '../packages/tracker-sdk/index.ts'

const env = { siteId: '11111111-1111-4111-8111-111111111111', collector: 'https://collector.example' }
const request = vi.fn<typeof fetch>()
let win: EventTarget & { innerWidth: number; innerHeight: number; scrollY: number }
let doc: EventTarget & { hidden: boolean }
let tracker: ReturnType<typeof createTracker>
const sent = (i: number) => JSON.parse(String(request.mock.calls.at(i)?.[1]?.body))
beforeEach(() => {
  vi.useFakeTimers()
  win = Object.assign(new EventTarget(), { innerWidth: 420, innerHeight: 600, scrollY: 0 })
  doc = Object.assign(new EventTarget(), {
    hidden: false,
    hasFocus: () => true,
    scrollingElement: { scrollHeight: 1600 },
    referrer: 'https://www.linkedin.com/secret?q=private',
  })
  vi.stubGlobal('window', win)
  vi.stubGlobal('document', doc)
  vi.stubGlobal('location', { hostname: 'app.example' })
  vi.stubGlobal('fetch', request.mockReset().mockResolvedValue(new Response(null, { status: 200 })))
  tracker = createTracker({ ...env, measureVisits: true })
})
afterEach(() => {
  tracker.destroy()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test.each(['visibilitychange', 'pagehide'])(
  'envia uma única vez ao sair antes de dois segundos via %s',
  async (event) => {
    const basic = createTracker(env)
    basic.setConsent(true)
    basic.track({ type: 'page_view' })
    await vi.advanceTimersByTimeAsync(450)
    expect(request).not.toHaveBeenCalled()
    if (event === 'visibilitychange') {
      doc.hidden = true
      doc.dispatchEvent(new Event(event))
    } else win.dispatchEvent(new Event(event))
    await vi.advanceTimersByTimeAsync(0)
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0][1]?.keepalive).toBe(true)
    expect(sent(0)).toEqual({ events: [{ id: basic.delivery?.receipt, type: 'page_view' }] })
    win.dispatchEvent(new Event('pagehide'))
    await vi.advanceTimersByTimeAsync(2500)
    expect(request).toHaveBeenCalledTimes(1)
    basic.destroy()
  },
)

test('sair após revogar não envia a fila e uma nova autorização não reenvia a anterior', async () => {
  const basic = createTracker(env)
  basic.setConsent(true)
  basic.track({ type: 'page_view', page: 'antes' })
  basic.setConsent(false)
  win.dispatchEvent(new Event('pagehide'))
  await vi.advanceTimersByTimeAsync(3000)
  expect(request).not.toHaveBeenCalled()
  basic.setConsent(true)
  basic.track({ type: 'page_view', page: 'depois' })
  win.dispatchEvent(new Event('pagehide'))
  await vi.advanceTimersByTimeAsync(0)
  expect(request).toHaveBeenCalledTimes(1)
  expect(sent(0).events).toEqual([{ id: basic.delivery?.receipt, type: 'page_view', page: 'depois' }])
  basic.destroy()
})

test('sem adesão explícita do integrador, o corpo permanece compatível', async () => {
  const legacy = createTracker(env)
  legacy.setConsent(true)
  legacy.track({ type: 'page_view' })
  await legacy.flush()
  expect(sent(0)).not.toHaveProperty('visit')
  legacy.destroy()
})

test('sem consentimento não coleta, com consentimento envia só categorias permitidas', async () => {
  expect(tracker.track({ type: 'page_view' })).toBe(false)
  win.dispatchEvent(new Event('scroll'))
  await vi.advanceTimersByTimeAsync(31000)
  expect(request).not.toHaveBeenCalled()
  tracker.setConsent(true)
  tracker.track({ type: 'page_view' })
  await tracker.flush()
  expect(sent(0).visit).toEqual({
    id: expect.any(String),
    device: 'mobile',
    source: 'linkedin',
    depth: 0,
    views: 1,
    active: 0,
    contact: false,
  })
  expect(String(request.mock.calls[0][1]?.body)).not.toContain('secret')
  win.scrollY = 860
  win.dispatchEvent(new Event('scroll'))
  await vi.advanceTimersByTimeAsync(35000)
  expect(sent(-1)).toMatchObject({ events: [], visit: { active: 30, depth: 75, id: sent(0).visit.id } })
  const size = request.mock.calls.length
  tracker.setConsent(false)
  win.dispatchEvent(new Event('keydown'))
  await vi.advanceTimersByTimeAsync(35000)
  expect(request).toHaveBeenCalledTimes(size)
})

test('desconta aba oculta, pausa após 30s parado e troca ID após 30 minutos', async () => {
  tracker.setConsent(true)
  tracker.track({ type: 'page_view' })
  await vi.advanceTimersByTimeAsync(5000)
  doc.hidden = true
  doc.dispatchEvent(new Event('visibilitychange'))
  await vi.advanceTimersByTimeAsync(120000)
  expect(sent(-1).visit.active).toBe(5)
  doc.hidden = false
  doc.dispatchEvent(new Event('visibilitychange'))
  await vi.advanceTimersByTimeAsync(90000)
  tracker.track({ type: 'contact_clicked', channel: 'email' })
  await tracker.flush()
  expect(sent(-1).visit).toMatchObject({ active: 35, contact: true, id: sent(0).visit.id })
  await vi.advanceTimersByTimeAsync(1800000)
  tracker.track({ type: 'page_view' })
  await tracker.flush()
  expect(sent(-1).visit.id).not.toBe(sent(0).visit.id)
  expect(sent(-1).visit).toMatchObject({ active: 0, views: 1, source: 'internal', contact: false })
})

test('origem aproximada usa limites de domínio e profundidade usa somente faixas', () => {
  expect(sourceGroup('https://github.com.evil.test/page', 'example.com')).toBe('referral')
  expect(sourceGroup('https://google.com.br?q=text', 'example.com')).toBe('search')
  expect(sourceGroup('', 'app.example')).toBe('direct')
  expect(scrollBand(0, 600, 600)).toBeNull()
  expect(scrollBand(10000, 600, 1600)).toBe(100)
})

test('funis exigem opção explícita, consentimento e uma sessão válida', async () => {
  tracker.setConsent(true)
  expect(tracker.reportOutcome('trial_started')).toBe(false)
  tracker.track({ type: 'page_view' })
  await tracker.flush()
  expect(sent(0)).not.toHaveProperty('goals')
  tracker.destroy()
  tracker = createTracker({ ...env, measureGoals: true, measureVisits: true })
  expect(tracker.reportOutcome('trial_started')).toBe(false)
  tracker.setConsent(true)
  expect(tracker.reportOutcome('texto livre')).toBe(false)
  const receipt = tracker.reportOutcome('trial_started')
  expect(receipt).toEqual(expect.any(String))
  await tracker.flush()
  expect(sent(1)).toMatchObject({
    goals: true,
    events: [{ type: 'custom', name: 'trial_started', id: receipt }],
  })
  expect(sent(1).events[0]).not.toHaveProperty('scope')
  tracker.setConsent(false)
  expect(tracker.reportOutcome('trial_started')).toBe(false)
})

test('lotes de funil não misturam sessões se a fila atravessar 30 minutos de inatividade', async () => {
  tracker.destroy()
  tracker = createTracker({ ...env, measureVisits: true, measureGoals: true })
  tracker.setConsent(true)
  tracker.track({ type: 'section_view', section: 'pricing' })
  vi.setSystemTime(Date.now() + 31 * 60_000)
  const receipt = tracker.reportOutcome('trial_started')
  await tracker.flush()
  expect(request).toHaveBeenCalledTimes(2)
  expect(sent(0).visit.id).not.toBe(sent(1).visit.id)
  expect(sent(0)).toMatchObject({ goals: true, events: [{ section: 'pricing' }] })
  expect(sent(1)).toMatchObject({ goals: true, events: [{ id: receipt }] })
})

const tag = {
  id: '44444444-4444-4444-8444-444444444444',
  campaign: 'boas_vindas',
  source: 'news',
  medium: 'email',
} as const
const query = '?utm_campaign=boas_vindas&utm_source=news&utm_medium=email'
test('UTM opt-in lê somente após consentimento, envia apenas o ID da primeira visita e não o herda ao renovar', async () => {
  const read = vi.fn(() => query + '&utm_term=segredo&email=pessoa')
  vi.stubGlobal('location', {
    hostname: 'app.example',
    get search() {
      return read()
    },
  })
  tracker.setConsent(true)
  tracker.track({ type: 'page_view' })
  await tracker.flush()
  tracker.destroy()
  tracker = createTracker({ ...env, measureVisits: true, campaigns: [tag] })
  tracker.track({ type: 'page_view' })
  tracker.setConsent(true)
  expect(read).not.toHaveBeenCalled()
  tracker.track({ type: 'page_view' })
  await tracker.flush()
  expect(sent(1).visit.campaign).toBe(tag.id)
  expect(String(request.mock.calls[1][1]?.body)).not.toMatch(/utm|segredo|pessoa|news|boas_vindas|email/)
  read.mockReturnValue('')
  tracker.track({ type: 'page_view' })
  await tracker.flush()
  expect(sent(-1).visit.campaign).toBe(tag.id)
  await vi.advanceTimersByTimeAsync(1800000)
  tracker.track({ type: 'page_view' })
  await tracker.flush()
  expect(sent(-1).visit).not.toHaveProperty('campaign')
  expect(read).toHaveBeenCalledTimes(1)
})
test('ignora parâmetros incompletos, ambíguos ou não autorizados', async () => {
  for (const search of [
    query + '&utm_source=news',
    query.replace('email', 'social'),
    query.split('&')[0],
    query.replace('news', 'news%40example.org'),
  ]) {
    vi.stubGlobal('location', { hostname: 'app.example', search })
    tracker.destroy()
    tracker = createTracker({ ...env, measureVisits: true, campaigns: [tag] })
    tracker.setConsent(true)
    tracker.track({ type: 'page_view' })
    await tracker.flush()
    expect(sent(-1).visit).not.toHaveProperty('campaign')
  }
})

test('mede a seção ativa sem sobreposição, respeita pausa, troca de página, saída explícita e revogação', async () => {
  tracker.destroy()
  tracker = createTracker({ ...env, measureVisits: true, measureNavigation: true })
  expect(tracker.track({ type: 'page_view', page: 'inicio' })).toBe(false)
  tracker.setConsent(true)
  tracker.track({ type: 'page_view', page: 'inicio' })
  await vi.advanceTimersByTimeAsync(2000)
  tracker.track({ type: 'section_view', section: 'oferta' })
  await vi.advanceTimersByTimeAsync(3000)
  tracker.track({ type: 'section_view', section: 'faq' })
  tracker.leaveSection('oferta')
  await vi.advanceTimersByTimeAsync(4000)
  tracker.leaveSection('faq')
  await vi.advanceTimersByTimeAsync(1000)
  tracker.track({ type: 'page_view', page: 'produto' })
  tracker.track({ type: 'section_view', section: 'preco' })
  await vi.advanceTimersByTimeAsync(5000)
  doc.hidden = true
  doc.dispatchEvent(new Event('visibilitychange'))
  await vi.advanceTimersByTimeAsync(45000)
  await tracker.flush()
  expect(sent(-1).visit.journey).toMatchObject({
    first: 'inicio',
    last: 'produto',
    pages: [
      { page: 'inicio', seconds: 10 },
      { page: 'produto', seconds: 5 },
    ],
    sections: [
      { page: 'inicio', section: 'faq', seconds: 4 },
      { page: 'inicio', section: 'oferta', seconds: 3 },
      { page: 'produto', section: 'preco', seconds: 5 },
    ],
  })
  expect(sent(0)).not.toHaveProperty('goals')
  tracker.setConsent(false)
  tracker.setConsent(true)
  tracker.track({ type: 'page_view' })
  await tracker.flush()
  expect(sent(-1).visit.journey).toMatchObject({ first: null, last: null, pages: [], sections: [] })
})
test('inatividade limita o tempo e a sessão renovada não herda contexto nem seção', async () => {
  tracker.destroy()
  tracker = createTracker({ ...env, measureVisits: true, measureNavigation: true })
  tracker.setConsent(true)
  tracker.track({ type: 'page_view', page: 'inicio' })
  tracker.track({ type: 'section_view', section: 'oferta' })
  await vi.advanceTimersByTimeAsync(1800000)
  expect(sent(-1).visit.journey.sections[0].seconds).toBe(30)
  tracker.track({ type: 'page_view', page: 'fim' })
  await tracker.flush()
  expect(sent(-1).visit.journey).toMatchObject({
    first: 'fim',
    last: 'fim',
    pages: [{ page: 'fim', seconds: 0 }],
    sections: [],
  })
})
test('limita pares de página e seção sem enviar texto livre nem ultrapassar o teto de lote', async () => {
  tracker.destroy()
  tracker = createTracker({ ...env, measureVisits: true, measureNavigation: true })
  tracker.setConsent(true)
  tracker.track({ type: 'page_view', page: 'p'.repeat(48) })
  for (let i = 0; i < 25; i++) tracker.track({ type: 'section_view', section: 'z'.repeat(46) + String(i) })
  await tracker.flush()
  expect(sent(-1).visit.journey.sections).toHaveLength(24)
  expect(sent(-1).visit.journey.limited).toBe(true)
  for (const [, init] of request.mock.calls) expect(String(init?.body).length).toBeLessThan(16384)
})

test('saída explícita fecha a medição, uma suspensão no cache do navegador não encerra a sessão', async () => {
  tracker.destroy()
  tracker = createTracker({ ...env, measureVisits: true, measureNavigation: true })
  tracker.setConsent(true)
  tracker.track({ type: 'page_view', page: 'inicio' })
  win.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }))
  await tracker.flush()
  expect(sent(-1).visit.ended).toBeUndefined()
  win.dispatchEvent(new Event('pageshow'))
  win.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false }))
  await tracker.flush()
  expect(sent(-1).visit.ended).toBe(true)
})
