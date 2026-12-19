import { offset, type Comparison, type Measure } from '../../packages/contracts/comparison.ts'

export type Value = number | null
export function difference(current: Value, previous: Value) {
  if (current === null || previous === null) return { delta: null, ratio: null }
  const delta = current - previous
  return { delta, ratio: previous === 0 ? null : delta / previous }
}

// Uma lacuna interrompe a curva. Um dia medido entre duas lacunas fica como ponto.
export function dailyPath(points: Value[], max: number) {
  const isolated: { x: number; y: number }[] = []
  const line = points
    .map((value, i) => {
      if (value === null) return ''
      const x = points.length === 1 ? 360 : (i * 720) / (points.length - 1)
      const y = 200 * (1 - value / max)
      if (points[i - 1] == null && points[i + 1] == null) isolated.push({ x, y })
      return (points[i - 1] == null ? 'M' : 'L') + x + ',' + y
    })
    .join(' ')
  return { line, isolated }
}

export function series(days: string[], coverage: Set<string>, values: Map<string, number>) {
  const points = days.map((day) => (coverage.has(day) ? (values.get(day) ?? 0) : null))
  const known = points.filter((v): v is number => v !== null)
  const total = known.length ? known.reduce((sum, n) => sum + n, 0) : null
  const complete = known.length === days.length
  const peak = known.length ? Math.max(...known) : null
  return {
    days,
    points,
    total,
    complete,
    count: known.length,
    peak,
    peakDay: peak ? days[points.indexOf(peak)] : null,
    average: complete && total !== null ? total / days.length : null,
  }
}

export function analyze(data: Comparison, measure: Measure) {
  const currentDays = Array.from({ length: data.days }, (_, i) => offset(data.start, i))
  const previousDays = Array.from({ length: data.days }, (_, i) => offset(data.previousStart, i))
  const coverage = new Set<string>()
  const overall = new Map<string, number>()
  const grouped = new Map<string | null, Map<string, number>>()
  const sessions = measure === 'engaged' || measure === 'sessions'
  for (const row of data.rows) {
    if (sessions !== (row.kind === 'sessions')) continue
    // A ausência de todo o fluxo em um dia é diferente de uma dimensão com zero ocorrências.
    coverage.add(row.day)
    if (!sessions && row.kind !== measure) continue
    const amount = measure === 'engaged' ? row.engaged : row.total
    overall.set(row.day, (overall.get(row.day) ?? 0) + amount)
    const group = grouped.get(row.dimension) ?? new Map<string, number>()
    group.set(row.day, (group.get(row.day) ?? 0) + amount)
    grouped.set(row.dimension, group)
  }
  function compare(values: Map<string, number>) {
    const current = series(currentDays, coverage, values)
    const previous = series(previousDays, coverage, values)
    const complete = current.complete && previous.complete
    return { current, previous, complete, ...difference(complete ? current.total : null, previous.total) }
  }
  const groups = Array.from(grouped, ([key, values]) => ({ key, ...compare(values) })).sort(
    (a, b) =>
      Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0) ||
      (b.current.total ?? 0) - (a.current.total ?? 0) ||
      (a.key ?? '').localeCompare(b.key ?? ''),
  )
  return { measure, ...compare(overall), groups }
}
export type Trend = ReturnType<typeof analyze>
export type Pair = Omit<Trend, 'measure' | 'groups'>
export function movingMean(points: Value[]) {
  return points.map((_, i) => {
    if (i < 6) return null
    let sum = 0
    for (const n of points.slice(i - 6, i + 1)) {
      if (n === null) return null
      sum += n
    }
    return sum / 7
  })
}
export function csv(pair: Pair, metric: Measure, dimension: string | null | undefined, demo: boolean) {
  const header =
    'ambiente,metrica,dimensao,dia_atual_utc,atual,dia_anterior_utc,anterior,diferenca,variacao_percentual'
  return [
    header,
    ...pair.current.days.map((day, i) => {
      const a = pair.current.points[i],
        b = pair.previous.points[i]
      const { delta, ratio } = difference(a, b)
      return [
        demo ? 'sintetico' : 'administrativo',
        metric,
        dimension === undefined ? '' : (dimension ?? 'sem codigo'),
        day,
        a,
        pair.previous.days[i],
        b,
        delta,
        ratio === null ? '' : (ratio * 100).toFixed(2),
      ].join(',')
    }),
  ].join('\r\n')
}
