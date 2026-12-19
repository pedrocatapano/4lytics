import type { ProtectedAddress } from '../address.ts'
import type { Batch } from '../../packages/contracts/events.ts'

export type Query = (text: string, values: (string | null)[]) => Promise<{ rows: Record<string, unknown>[] }>

export function storage(query: Query) {
  return async (site: string, origin: string, payload?: Batch, address?: ProtectedAddress) => {
    const clicks = payload?.visit?.clicks
    const withAddress = !!(payload?.visit && address)
    const visit = payload?.visit && { ...payload.visit, clicks: undefined, ended: undefined }
    const data = payload
      ? (payload.technical ?? (visit ? { ...payload, visit } : payload.events))
      : null
    const { rows } = await query(
      payload?.technical
          ? 'SELECT analytics.observe($1, $2, $3) AS inserted'
          : withAddress
            ? 'SELECT analytics.collect_access($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS inserted'
            : 'SELECT analytics.collect($1, $2, $3) AS inserted',
      [
        site,
        origin,
        data ? JSON.stringify(data) : null,
        ...(address && withAddress
          ? [
              address.lookup,
              address.sealed,
              address.locationKey,
              address.countryKey,
              address.regionKey,
              clicks == null ? null : String(clicks),
              String(payload?.visit?.ended === true),
            ]
          : []),
      ],
    )
    const result = rows[0]?.inserted
    if (result === null) return null
    if (result === -1) return 'invalid'
    if (result === -2) return 'throttled'
    if (
      typeof result !== 'number' ||
      !Number.isInteger(result) ||
      result < 0 ||
      result > (payload?.events.length ?? 0)
    )
      throw new Error('Invalid database result')
    return result
  }
}

export type Store = ReturnType<typeof storage>
