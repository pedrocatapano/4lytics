import { PGlite } from '@electric-sql/pglite'
import { storage } from '../services/collector/storage.ts'
import { createCollector, type Capture } from '../services/collector/app.ts'
import { initializeFixture } from './fixture.ts'
export { origin, site, viewer, workspace } from './fixture.ts'

export async function sandbox(capture?: Capture) {
  const db = new PGlite()
  await initializeFixture((sql) => db.exec(sql))
  const app = createCollector(
    storage((sql, params) =>
      db.transaction(async (tx) => {
        await tx.exec('SET LOCAL ROLE analytics_collector')
        return tx.query(sql, params)
      }),
    ),
    capture,
  )
  return { db, app }
}
