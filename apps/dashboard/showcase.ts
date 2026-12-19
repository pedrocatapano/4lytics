import { PGlite } from '@electric-sql/pglite'
import { adminApi } from '../../services/admin/api.ts'
import { addressVault } from '../../services/address.ts'
import { seedDemo } from '../../tools/examples.ts'
import type { Role } from './session.ts'

export async function start() {
  const { sql, site, viewer, workspace } = await fetchFixture()
  const db = new PGlite()
  for (const statement of sql) await db.exec(statement)
  const owner = crypto.randomUUID()
  const vault = addressVault(crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', ''))
  await db.query("INSERT INTO analytics.memberships VALUES ($1,$2,'owner')", [workspace, owner])
  await db.exec(`
    UPDATE analytics.workspaces SET name='Equipe de teste';
    UPDATE analytics.sites SET name='Loja de exemplo';
    UPDATE analytics.origins SET origin='https://loja.example';
  `)
  await seedDemo(db, site, vault, false, true)

  let user: string | null = owner
  const api = adminApi(
    async () => user,
    run => db.transaction(tx => run((text, values) => tx.query(text, values))),
    undefined,
    vault,
  )
  return {
    switchUser(role: Role | null) {
      user = role === 'owner' ? owner : role === 'viewer' ? viewer : null
    },
    async request(path: string, init: RequestInit) {
      return api.request(path.replace(/^\/api\/v1/, ''), init)
    },
  }
}

async function fetchFixture(): Promise<{ sql: string[]; site: string; viewer: string; workspace: string }> {
  const response = await fetch(import.meta.env.BASE_URL + 'showcase.json')
  if (!response.ok) throw Error('Falha ao carregar a base de demonstração')
  return response.json()
}
