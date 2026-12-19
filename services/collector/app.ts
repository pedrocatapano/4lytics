import type { Context } from 'hono'
import type { AddressVault, Network } from '../address.ts'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { batch, siteId } from '../../packages/contracts/events.ts'
import type { Store } from './storage.ts'

export type Capture = { vault: AddressVault; peer: (ctx: Context) => Network | undefined }
export function createCollector(store: Store, capture?: Capture) {
  const app = new Hono()
  const route = '/v1/sites/:site/events'
  app.get('/health', (c) => c.json({ status: 'alive' }))
  app.use(
    route,
    bodyLimit({
      maxSize: 16 * 1024,
      onError: (c) => c.json({ error: 'body_too_large' }, 413),
    }),
  )

  app.on(['POST', 'OPTIONS'], route, async (c) => {
    c.header('Vary', 'Origin')
    c.header('Cache-Control', 'no-store')
    const origin = c.req.header('Origin')
    const site = siteId.safeParse(c.req.param('site'))
    if (!site.success || !origin || origin === 'null' || origin.length > 255)
      return c.json({ error: 'forbidden' }, 403)

    if (c.req.method === 'OPTIONS') {
      if ((await store(site.data, origin)) !== 0) return c.body(null, 403)
      c.header('Access-Control-Allow-Origin', origin)
      c.header('Access-Control-Allow-Methods', 'POST')
      c.header('Access-Control-Allow-Headers', 'Content-Type')
      c.header('Access-Control-Max-Age', '600')
      return c.body(null, 204)
    }
    if (c.req.header('Content-Type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json')
      return c.json({ error: 'json_required' }, 415)

    const parsed = batch.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: 'invalid_batch' }, 400)
    const visit = parsed.data.visit
    const net = visit && capture?.peer(c)
    const address = net && visit && capture ? await capture.vault.seal(site.data, visit.id, net) : undefined
    const inserted = address
      ? await store(site.data, origin, parsed.data, address)
      : await store(site.data, origin, parsed.data)
    if (inserted === null) return c.json({ error: 'forbidden' }, 403)
    c.header('Access-Control-Allow-Origin', origin)
    if (inserted === 'invalid') return c.json({ error: 'invalid_batch' }, 400)
    if (inserted === 'throttled') {
      c.header('Retry-After', '60')
      return c.json({ error: 'too_many_batches' }, 429)
    }
    return c.json({ inserted, duplicates: parsed.data.events.length - inserted })
  })
  app.onError((_, c) => c.json({ error: 'unavailable' }, 503))
  return app
}
