// Prévia em memória já iniciada antes da atualização. Só é válida com o período completo na resposta.
import {
  accessGroups,
  facetSize,
  timeScale,
  locationLabel,
  type AccessReport,
  type AccessQuery,
  type AccessAnalysis,
  type AccessGroup,
  type Access,
} from '../../packages/contracts/access.ts'
const fields: Record<AccessGroup, (r: Access) => string> = {
  state: (r) => (r.closed ? 'closed' : 'open'),
  device: (r) => r.device,
  source: (r) => r.source,
  address: (r) => r.ip,
  location: locationLabel,
}
export function singlePage(report: AccessReport, query: AccessQuery): AccessReport {
  const times = report.rows.map((r) => Date.parse(r.started))
  const { origin, step, length } = timeScale(
    times.length ? Math.min(...times) : 0,
    times.length ? Math.max(...times) : 0,
  )
  const analysis: AccessAnalysis = {
    asOf: Date.now(),
    origin,
    step,
    longest: 0,
    bins: Array.from({ length }, () => ({ total: 0, closed: 0 })),
    facets: { address: [], location: [], device: [], source: [], state: [] },
    sizes: { address: 0, location: 0, device: 0, source: 0, state: 0 },
  }
  const matches = (r: Access, except?: AccessGroup) =>
    accessGroups.every(
      (k) => k === except || !query.filters?.[k]?.length || query.filters[k].includes(fields[k](r)),
    )
  const bucket = (r: Access) => Math.floor((Date.parse(r.started) - origin) / step)
  const inRange = (r: Access) => query.bin === undefined || query.bin === bucket(r)
  for (const k of accessGroups) {
    const counts = new Map<string, number>()
    for (const r of report.rows) {
      const key = fields[k](r)
      counts.set(key, (counts.get(key) ?? 0) + Number(inRange(r) && matches(r, k)))
    }
    const skip = (k === 'address' || k === 'location' ? (query.facetPages?.[k] ?? 0) : 0) * facetSize
    analysis.sizes[k] = counts.size
    analysis.facets[k] = Array.from(counts, ([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count)
      .slice(skip, skip + facetSize)
  }
  const rows = report.rows
    .filter((r) => matches(r))
    .filter((r) => {
      const bin = analysis.bins[bucket(r)]
      bin.total++
      if (r.closed) bin.closed++
      return inRange(r)
    })
  analysis.longest = Math.max(0, ...rows.map((r) => r.active))
  const measured = rows.filter((r) => r.clicks !== null).length
  return {
    ...report,
    analysis,
    rows,
    total: rows.length,
    active: rows.reduce((n, r) => n + r.active, 0),
    measured,
    clicks: measured ? rows.reduce((n, r) => n + (r.clicks ?? 0), 0) : null,
  }
}
