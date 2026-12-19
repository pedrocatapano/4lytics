import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { expect, test } from 'vitest'
import { site, origin } from '../tools/fixture.ts'

test('migração de 001 preserva registros legados e isola o espaço sem conceder acesso', async () => {
  const db = new PGlite()
  const migrate = async (file: string) =>
    db.exec(await readFile(new URL('../database/migrations/' + file, import.meta.url), 'utf8'))
  try {
    await migrate('001_collection.sql')
    await db.query('INSERT INTO analytics.sites VALUES ($1,true)', [site])
    await db.query('INSERT INTO analytics.origins VALUES ($1,$2)', [site, origin])
    const id = crypto.randomUUID()
    await db.query(`INSERT INTO analytics.events(site_id, id, kind, dimension, received_at)
      VALUES ($1,$2,'section_view','about',now()-interval '40 days')`, [site, id])
    await migrate('002_tenancy.sql')
    await migrate('003_retention.sql')
    expect((await db.query('SELECT site_id, id, dimension FROM analytics.events')).rows)
      .toEqual([{ site_id: site, id, dimension: 'about' }])
    expect((await db.query('SELECT * FROM analytics.memberships')).rows).toEqual([])
    const retry = () => db.transaction(async tx => {
      await tx.exec('SET LOCAL ROLE analytics_collector')
      return (await tx.query('SELECT analytics.collect($1,$2,$3) AS n',
        [site, origin, JSON.stringify([{ id, type: 'section_view', section: 'about' }])])).rows
    })
    expect(await retry()).toEqual([{ n: 0 }])
    await db.exec('SELECT analytics.compact()')
    expect((await db.query('SELECT total::int FROM analytics.daily_counts')).rows).toEqual([{ total: 1 }])
    // O agregado não preserva identificadores para deduplicação perpétua.
    expect(await retry()).toEqual([{ n: 1 }])
    await db.query('DELETE FROM analytics.workspaces WHERE id=$1', [site])
    for (const table of ['sites', 'events', 'origins', 'daily_counts', 'catalog', 'ingest_budget']) {
      expect((await db.query('SELECT * FROM analytics.' + table)).rows).toEqual([])
    }
  } finally {
    await db.close()
  }
}, 30000)
