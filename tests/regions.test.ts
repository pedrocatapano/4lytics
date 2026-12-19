import { expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { countries } from '../apps/dashboard/countries.ts'
import type { RegionMap } from '../packages/contracts/regions.ts'
import { regionIndex } from '../services/region-index.ts'

test('cada país do mapa tem um arquivo local de regiões com códigos únicos e coordenadas válidas', () => {
  for (const { code } of countries) {
    if (!code) continue
    const data: RegionMap = JSON.parse(
      readFileSync('apps/dashboard/public/regions/' + code + '.json', 'utf8'),
    )
    expect(data.width).toBeGreaterThan(0)
    expect(data.height).toBeGreaterThan(0)
    const ids = new Set(data.shapes.map((s) => s.code))
    expect(ids.size).toBe(data.shapes.length)
    expect(ids.size).toBeGreaterThan(0)
    expect(
      data.shapes.every(
        (s) =>
          s.code.startsWith(code + '-') &&
          s.name &&
          s.x >= 0 &&
          s.x <= data.width &&
          s.y >= 0 &&
          s.y <= data.height &&
          !s.d.includes('NaN'),
      ),
      code,
    ).toBe(true)
    expect(Object.values(regionIndex[code]).every((id) => ids.has(id))).toBe(true)
  }
})
