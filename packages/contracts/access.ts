import type { RegionCount } from './regions.ts'
import type { Journey } from './journey.ts'
export type Access = {
  id: string
  ip: string
  city?: string | null
  region?: string | null
  country?: string | null
  started: string
  last: string
  ended: string | null
  closed: boolean
  device: 'mobile' | 'desktop' | 'tablet'
  source: 'direct' | 'search' | 'social' | 'linkedin' | 'github' | 'internal' | 'referral'
  active: number
  views: number
  clicks: number | null
  contact: boolean
  depth: number | null
  journey: Journey | null
  campaign: string | null
}
export const pageSize = 25
export const facetSize = 15
export const accessGroups = ['state', 'device', 'source', 'address', 'location'] as const
export type AccessGroup = (typeof accessGroups)[number]
export type AccessFilters = Partial<Record<AccessGroup, string[]>>
export type AccessQuery = {
  ip: string
  days: number
  page: number
  filters?: AccessFilters
  country?: string
  region?: string
  bin?: number
  asOf?: number
  facetPages?: Partial<Record<'address' | 'location', number>>
}
export type CountryCount = { code: string; count: number }
export type AccessAnalysis = {
  countries?: CountryCount[]
  regions?: RegionCount[]
  asOf: number
  origin: number
  step: number
  bins: { total: number; closed: number }[]
  facets: Record<AccessGroup, { value: string; count: number }[]>
  sizes: Record<AccessGroup, number>
  longest: number
}
export function locationLabel(r: Pick<Access, 'city' | 'region' | 'country' | 'ip'>) {
  return (
    [r.city, r.region, r.country].filter(Boolean).join(', ') ||
    (['127.0.0.1', '::1'].includes(r.ip) ? 'Conexão local' : 'Indisponível')
  )
}
export function timeScale(first: number, last: number) {
  const step =
    ([1, 5, 10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200, 86400].find(
      (s) => last - first <= s * 1000 * 42,
    ) ?? 86400) * 1000
  const origin = Math.floor(first / step) * step - step
  return { origin, step, length: Math.floor((last - origin) / step) + 2 }
}
export type AccessReport = {
  siteId: string
  enabled: boolean
  days: number
  total: number
  active: number
  clicks: number | null
  measured: number
  analysis?: AccessAnalysis
  rows: Access[]
}
