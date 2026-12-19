export type RegionCount = { code: string; name: string; count: number }
export type RegionShape = { code: string; name: string; d: string; x: number; y: number }
export type RegionMap = { width: number; height: number; shapes: RegionShape[] }

export const normalizeRegion = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
