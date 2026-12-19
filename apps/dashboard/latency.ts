import type { Check } from '../../packages/contracts/health.ts'

export function apiLatency(checks: Check[]) {
  const values = checks.flatMap((c) => (c.status === 'ok' ? [c.ms] : [])).sort((a, b) => a - b)
  const n = values.length
  if (!n) return null
  const middle = Math.floor(n / 2)
  return {
    median: n % 2 === 0 ? (values[middle - 1] + values[middle]) / 2 : values[middle],
    p95: values[Math.ceil(n * 0.95) - 1],
  }
}
