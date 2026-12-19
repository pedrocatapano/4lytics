export type Measure = 'views' | 'sessions' | 'engaged' | 'clicks'
export type Counts = {
  day: string
  kind: 'views' | 'sessions' | 'clicks' | 'other'
  dimension: string | null
  total: number
  engaged: number
}
export type Periods = {
  today: string
  days: number
  start: string
  end: string
  previousStart: string
  previousEnd: string
}
export type Comparison = Periods & { siteId: string; rows: Counts[] }

export function offset(date: string, days: number) {
  return new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10)
}
function valid(day: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) && offset(day, 0) === day
}
// As datas são inclusivas. O dia em andamento e as datas anteriores
// à janela de retenção ficam fora das duas consultas.
export function periods(
  today: string,
  days: number,
  end = offset(today, -1),
  previousEnd?: string,
): Periods | undefined {
  if (
    !Number.isInteger(days) ||
    days < 1 ||
    days > 90 ||
    !valid(end) ||
    end >= today ||
    end < offset(today, -364)
  )
    return
  const start = offset(end, 1 - days)
  previousEnd ??= offset(start, -1)
  if (!valid(previousEnd) || previousEnd >= start || previousEnd < offset(today, days - 365)) return
  return { today, days, start, end, previousStart: offset(previousEnd, 1 - days), previousEnd }
}
