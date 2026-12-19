import { readdir, readFile } from 'node:fs/promises'

export const site = '11111111-1111-4111-8111-111111111111'
export const workspace = '22222222-2222-4222-8222-222222222222'
export const viewer = '33333333-3333-4333-8333-333333333333'
export const origin = 'http://127.0.0.1:4173'

// Somente para instâncias novas e descartáveis. A migração de ambientes
// persistentes deve manter histórico próprio de versões já aplicadas.
export async function initializeFixture(exec: (sql: string) => Promise<unknown>) {
  const dir = new URL('../database/migrations/', import.meta.url)
  for (const file of (await readdir(dir)).filter(name => /^\d+_.*\.sql$/.test(name)).sort()) {
    await exec(await readFile(new URL(file, dir), 'utf8'))
  }
  await exec(`
    INSERT INTO analytics.workspaces VALUES ('${workspace}', 'Laboratório');
    INSERT INTO analytics.memberships VALUES ('${workspace}', '${viewer}', 'viewer');
    INSERT INTO analytics.sites(id, enabled, workspace_id, name)
      VALUES ('${site}', true, '${workspace}', 'Site de teste');
    INSERT INTO analytics.origins VALUES ('${site}', '${origin}');
    INSERT INTO analytics.catalog(site_id, kind, dimension) VALUES
      ('${site}', 'section_view', 'pricing'),
      ('${site}', 'contact_clicked', 'email'),
      ('${site}', 'contact_clicked', 'whatsapp'),
      ('${site}', 'custom', 'trial_started');`)
}
