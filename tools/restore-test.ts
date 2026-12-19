import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { addressVault } from '../services/address.ts'
import { sandbox, site, workspace, viewer, origin } from './sandbox.ts'

// Ensaio descartável. Sem conexão de produção ou arquivos persistentes.
const owner = randomUUID()
const visit = randomUUID()
const ip = '192.0.2.17'
const addressKey = randomBytes(32).toString('hex')
const { app, db } = await sandbox({
  vault: addressVault(addressKey),
  peer: () => ({ ip }),
})
const manifest = async (connection: PGlite) => {
  const tables = await connection.query<{ name: string }>(
    "SELECT quote_ident(tablename) AS name FROM pg_tables WHERE schemaname='analytics' ORDER BY tablename",
  )
  const counts: Record<string, number> = {}
  for (const { name } of tables.rows) {
    counts[name] = (await connection.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM analytics.${name}`,
    )).rows[0].n
  }
  const policies = await connection.query(
    "SELECT * FROM pg_policies WHERE schemaname='analytics' ORDER BY tablename, policyname",
  )
  return { counts, policies: policies.rows }
}

async function backup() {
  try {
    await db.query("INSERT INTO analytics.memberships VALUES ($1,$2,'owner')", [workspace, owner])
    const response = await app.request('/v1/sites/' + site + '/events', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [{ type: 'page_view', id: randomUUID() }],
        visit: { id: visit, device: 'desktop', source: 'direct', views: 1,
          active: 10, depth: 50, contact: false, clicks: 2, ended: true },
      }),
    })
    assert.equal(response.status, 200)
    const expected = await manifest(db)
    assert.equal(expected.counts.access_records, 1)
    const file = await db.dumpDataDir('gzip', true)
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    const params = { name: 'AES-GCM', iv: crypto.getRandomValues(new Uint8Array(12)) }
    const encrypted = await crypto.subtle.encrypt(params, key, await file.arrayBuffer())
    return { expected, key, params, encrypted }
  } finally {
    await db.close()
  }
}

const { expected, key, params, encrypted } = await backup()
const corrupted = new Uint8Array(encrypted.slice(0))
corrupted[0] ^= 1
await assert.rejects(crypto.subtle.decrypt(params, key, corrupted), { name: 'OperationError' })
const restored = new PGlite({
  loadDataDir: new Blob([await crypto.subtle.decrypt(params, key, encrypted)]),
})
try {
  assert.deepEqual(await manifest(restored), expected)
  const read = (user: string) => restored.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE analytics_admin')
    await tx.query("SELECT set_config('analytics.user_id', $1, true)", [user])
    return (await tx.query<{ sealed: string; clicks: number }>(`
      SELECT a.sealed, a.clicks FROM analytics.access_records a
      JOIN analytics.visits v ON v.site_id=a.site_id AND v.id=a.visit_id
      WHERE a.site_id=$1 AND a.visit_id=$2 AND v.ended_at IS NOT NULL`, [site, visit])).rows
  })
  assert.deepEqual(await read(viewer), [])
  assert.deepEqual(await read(randomUUID()), [])
  const rows = await read(owner)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].clicks, 2)
  const recovered = await addressVault(addressKey).open(site, visit, rows[0].sealed)
  assert.equal(recovered.ip, ip)
  await assert.rejects(addressVault(randomBytes(32).toString('hex')).open(site, visit, rows[0].sealed))
  console.log('Restauração isolada OK', Object.keys(expected.counts).length, 'tabelas,',
    expected.policies.length, 'políticas, vínculo, permissões e IP sintético.')
} finally {
  await restored.close()
}
