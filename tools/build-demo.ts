import { build } from 'vite'
import { resolve } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { initializeFixture, site, viewer, workspace } from './fixture.ts'

const sql: string[] = []
await initializeFixture(async statement => { sql.push(statement) })

await build({
  root: 'apps/dashboard',
  mode: 'showcase',
  base: '/4lytics/',
  resolve: { alias: { 'node:net': resolve('tools/browser-ip.ts') } },
  build: { outDir: resolve('dist/showcase'), emptyOutDir: true, target: 'es2022' },
})
await writeFile('dist/showcase/showcase.json', JSON.stringify({ sql, site, viewer, workspace }))
await writeFile('dist/showcase/.nojekyll', '')
