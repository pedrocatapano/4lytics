import { test, expect } from 'vitest'
import { analyze, difference, movingMean, csv } from '../apps/dashboard/trends.ts'
import { periods, type Comparison } from '../packages/contracts/comparison.ts'

const data: Comparison = {
  ...periods('2025-01-03', 2)!,
  siteId: 'test',
  rows: [
    { day: '2024-12-30', kind: 'views', dimension: 'home', total: 5, engaged: 0 },
    { day: '2024-12-31', kind: 'other', dimension: null, total: 2, engaged: 0 },
    { day: '2025-01-01', kind: 'views', dimension: 'home', total: 3, engaged: 0 },
    { day: '2025-01-01', kind: 'views', dimension: 'loja', total: 6, engaged: 0 },
    { day: '2025-01-02', kind: 'clicks', dimension: 'email', total: 1, engaged: 0 },
    { day: '2025-01-01', kind: 'sessions', dimension: 'search', total: 50, engaged: 20 },
    { day: '2025-01-02', kind: 'sessions', dimension: 'direct', total: 5, engaged: 0 },
  ],
}
test('compara totais pelos dias UTC e separa queda, aumento e base zero por página', () => {
  const result = analyze(data, 'views')
  expect(result).toMatchObject({
    delta: 4,
    ratio: 0.8,
    previous: { points: [5, 0] },
    current: { total: 9, points: [9, 0], peak: 9, peakDay: '2025-01-01', average: 4.5 },
  })
  expect(result.groups).toMatchObject([
    { key: 'loja', ratio: null, delta: 6 },
    { key: 'home', ratio: -0.4, delta: -2 },
  ])
  expect(analyze(data, 'clicks')).toMatchObject({ ratio: null, delta: 1 })
  expect(difference(0, 10)).toEqual({ ratio: -1, delta: -10 })
  expect(difference(0, 0)).toEqual({ ratio: null, delta: 0 })
  expect(difference(3, 3)).toEqual({ ratio: 0, delta: 0 })
  expect(difference(null, 10)).toEqual({ ratio: null, delta: null })
})
test('lacunas de sessão independem dos eventos e não criam altas ou quedas artificiais', () => {
  expect(analyze(data, 'engaged')).toMatchObject({
    complete: false,
    delta: null,
    ratio: null,
    current: { points: [20, 0] },
    previous: { points: [null, null], total: null },
  })
  const partial = analyze({ ...data, rows: data.rows.slice(1) }, 'views')
  expect(partial).toMatchObject({ previous: { count: 1, total: 0, average: null }, delta: null, ratio: null })
  expect(movingMean([1, 2, 3, 4, 5, 6, 7, 8, null])).toEqual([null, null, null, null, null, null, 4, 5, null])
})
test('exporta somente o recorte ativo e distingue valores ausentes de zeros', () => {
  const table = csv(analyze(data, 'views').groups[1], 'views', 'home', true).split('\r\n')
  expect(table[1]).toBe('sintetico,views,home,2025-01-01,3,2024-12-30,5,-2,-40.00')
  expect(table[2]).toBe('sintetico,views,home,2025-01-02,0,2024-12-31,0,0,')
  expect(csv(analyze(data, 'sessions'), 'sessions', undefined, false)).toContain(
    'administrativo,sessions,,2025-01-01,50,2024-12-30,,,',
  )
})
