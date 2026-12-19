import { expect, test, vi } from 'vitest'
import { createTracker } from '../packages/tracker-sdk/index.ts'
import { site, origin } from '../tools/fixture.ts'
test.each([
  [200, 'accepted'],
  [400, 'rejected'],
  [429, 'limited'],
  [503, 'unknown'],
] as const)(
  'recibo preserva a primeira visualização com resposta %i e some ao revogar',
  async (code, status) => {
    const tracker = createTracker({ siteId: site, collector: origin })
    const send = vi.fn(async (_: unknown, _config: RequestInit) => new Response(null, { status: code }))
    vi.stubGlobal('fetch', send)
    try {
      expect(tracker.delivery).toBeUndefined()
      tracker.setConsent(true)
      tracker.track({ type: 'custom', name: 'trial_started' })
      expect(tracker.delivery).toBeUndefined()
      tracker.track({ type: 'page_view' })
      tracker.track({ type: 'page_view' })
      const first = tracker.delivery!
      expect(first.status).toBe('queued')
      first.receipt = 'alterado'
      await tracker.flush()
      const events = JSON.parse(String(send.mock.calls[0][1].body)).events
      expect(tracker.delivery).toEqual({ receipt: events[1].id, status })
      expect(send).toHaveBeenCalledTimes(code === 503 ? 2 : 1)
      tracker.setConsent(false)
      expect(tracker.delivery).toBeUndefined()
      tracker.setConsent(true)
      expect(tracker.delivery).toBeUndefined()
    } finally {
      tracker.destroy()
      vi.unstubAllGlobals()
    }
  },
)
