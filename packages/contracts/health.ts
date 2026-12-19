export type Check =
  { status: 'ok'; ms: number } | { status: 'failed' | 'timeout' | 'unconfigured' | 'unknown' }
export type ServiceReport = {
  siteId: string
  database: Check
  collector: Check
}
export type StorageReport = {
  siteId: string
  retention: number
  limit: number
  groups: {
    category:
      | 'events'
      | 'daily_counts'
      | 'visits'
      | 'visit_counts'
      | 'web_samples'
      | 'goals'
      | 'goal_runs'
      | 'campaigns'
      | 'access_records'
    rows: number
    bytes: number
    expired: number
    events: number
    partial: boolean
  }[]
}
