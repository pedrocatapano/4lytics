import { Hono } from 'hono'
import { z } from 'zod'
import { canonical, countryCode, regionId, type AddressVault } from '../address.ts'
import { asAdmin, type Transaction } from './api.ts'
import { accessBounds, accessSummary } from '../reports/access.ts'
import {
  pageSize,
  facetSize,
  locationLabel,
  timeScale,
  type AccessGroup,
  type AccessAnalysis,
  type AccessFilters,
} from '../../packages/contracts/access.ts'
const address = z
  .string()
  .trim()
  .min(2)
  .max(45)
  .refine((ip) => !!canonical(ip))
const pageNumber = z.int().min(0).max(100000)
const input = z.strictObject({
  ip: address.optional(),
  region: z.string().min(2).max(81).optional(),
  country: z
    .string()
    .regex(/^(?:[A-Z]{2}|--)$/)
    .optional(),
  filters: z
    .strictObject({
      state: z
        .array(z.enum(['open', 'closed']))
        .max(2)
        .optional(),
      device: z
        .array(z.enum(['desktop', 'mobile', 'tablet']))
        .max(3)
        .optional(),
      source: z
        .array(z.enum(['direct', 'search', 'social', 'linkedin', 'github', 'internal', 'referral']))
        .max(7)
        .optional(),
      address: z.array(address).max(30).optional(),
      location: z.array(z.string().min(1).max(244)).max(30).optional(),
    })
    .optional(),
  facetPages: z.strictObject({ address: pageNumber.optional(), location: pageNumber.optional() }).optional(),
  bin: z.int().min(0).max(46).optional(),
  asOf: z.int().positive().max(8640000000000000).optional(),
  days: z.union([z.literal(1), z.literal(7), z.literal(14), z.literal(30)]).default(7),
  page: pageNumber.default(0),
})
export function accessApi(tx: Transaction, vault?: AddressVault) {
  const route = new Hono<{ Variables: { user: string } }>()
  // POST evita que endereços pesquisados apareçam em URLs e logs de caminho.
  route.post('/sites/:id/access', async (c) => {
    const id = c.req.param('id')
    const filter = input.safeParse(await c.req.json().catch(() => null))
    if (!z.uuidv4().safeParse(id).success || !filter.success) return c.json({ error: 'invalid_filter' }, 400)
    const { ip, days: range, page, filters = {}, facetPages = {}, bin, asOf } = filter.data
    const { country, region } = filter.data
    if (
      region &&
      (!country ||
        country === '--' ||
        !(region === '--' || region.startsWith('~') || region.startsWith(country + '-')))
    )
      return c.json({ error: 'invalid_filter' }, 400)
    const result = await asAdmin(tx, c.get('user'), async (sql) => {
      const site = await sql(
        'SELECT retention_days FROM analytics.sites WHERE id=$1 AND id IN (SELECT analytics.owned_sites())',
        [id],
      )
      if (!site.rows.length) return null
      const days = Math.min(range, Number(site.rows[0].retention_days))
      const base = { siteId: id, days, enabled: !!vault }
      if (!vault) return { ...base, total: 0, active: 0, clicks: null, measured: 0, rows: [] }
      const countryToken = country ? await vault.countryKey(id, country) : null
      const token = ip ? await vault.lookup(id, ip) : null
      const {
        rows: [bounds],
      } = await sql(accessBounds, [id, token, days, asOf ?? null, countryToken])
      const anchor = Math.min(asOf ?? Number(bounds.anchor), Number(bounds.anchor))
      const scale = timeScale(Number(bounds.first), Number(bounds.last))
      const keys: AccessFilters = {}
      for (const [name, values] of Object.entries(filters)) {
        if (!values?.length) continue
        keys[name as AccessGroup] = await Promise.all(
          values.map((value) =>
            name === 'address'
              ? vault.lookup(id, value)
              : name === 'location'
                ? vault.locationKey(id, value)
                : value,
          ),
        )
      }
      // Compatibilidade com os lotes anteriores às chaves por localidade e país.
      const legacy: Record<string, { location: string; country: string; region: string }> = {}
      for (const record of bounds.legacy as { id: string; sealed: string }[]) {
        const net = await vault.open(id, record.id, record.sealed)
        legacy[record.id] = {
          location: await vault.locationKey(id, locationLabel(net)),
          region: await vault.regionKey(id, net.country, regionId(net)),
          country: await vault.countryKey(id, net.country),
        }
      }
      const {
        rows: [summary],
      } = await sql(accessSummary, [
        id,
        token,
        days,
        anchor,
        JSON.stringify(legacy),
        scale.origin,
        scale.step,
        JSON.stringify(keys),
        bin ?? null,
        (facetPages.address ?? 0) * facetSize,
        (facetPages.location ?? 0) * facetSize,
        facetSize,
        pageSize,
        page * pageSize,
        countryToken,
        region ? await vault.regionKey(id, country, region) : null,
      ])
      const { records, options, countries, regions, histogram, sizes, longest, ...totals } = summary
      const bins = Array.from({ length: scale.length }, () => ({ closed: 0, total: 0 }))
      for (const { bin, total, closed } of histogram as { bin: number; total: number; closed: number }[])
        bins[bin] = { closed, total }
      const facets: AccessAnalysis['facets'] = {
        state: [],
        device: [],
        source: [],
        address: [],
        location: [],
      }
      const opened = new Map<string, ReturnType<typeof vault.open>>()
      const network = (visit: string, sealed: string) => {
        let cached = opened.get(visit)
        if (!cached) {
          cached = vault.open(id, visit, sealed)
          opened.set(visit, cached)
        }
        return cached
      }
      type Option = { kind: AccessGroup; sample: string; value: string; count: number; sealed: string }
      const labels = await Promise.all(
        (options as Option[]).map(async ({ kind, value, count, sample, sealed }) => {
          if (kind === 'address' || kind === 'location') {
            const net = await network(sample, sealed)
            value = kind === 'address' ? net.ip : locationLabel(net)
          }
          return { kind, value, count }
        }),
      )
      for (const { kind, value, count } of labels) facets[kind].push({ value, count })
      // Um exemplo por país. A chave e os dados cifrados não saem da API.
      const distribution = await Promise.all(
        (countries as { id: string; sealed: string; count: number }[]).map(async (row) => ({
          code: countryCode((await network(row.id, row.sealed)).country),
          count: row.count,
        })),
      )
      const subdivisions = await Promise.all(
        (regions as { id: string; sealed: string; count: number }[]).map(async (row) => {
          const net = await network(row.id, row.sealed)
          return {
            code: regionId(net),
            name: net.region || net.regionCode || 'Região não informada',
            count: row.count,
          }
        }),
      )
      const analysis: AccessAnalysis = {
        regions: subdivisions.sort((a, b) => b.count - a.count || a.code.localeCompare(b.code)),
        countries: distribution.sort((a, b) => b.count - a.count || a.code.localeCompare(b.code)),
        asOf: anchor,
        origin: scale.origin,
        step: scale.step,
        bins,
        facets,
        longest: Number(longest),
        sizes: { state: 0, device: 0, source: 0, address: 0, location: 0, ...(sizes as object) },
      }
      const rows = await Promise.all(
        (records as { id: string; sealed: string }[]).map(async ({ sealed, ...session }) => {
          const net = await network(session.id, sealed)
          return { ...session, ...net }
        }),
      )
      return { ...base, ...totals, rows, analysis }
    })
    return result ? c.json(result) : c.json({ error: 'forbidden' }, 403)
  })
  return route
}
