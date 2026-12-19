import { createServer } from 'node:http'
import { once } from 'node:events'
import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import type { createTracker } from '../../packages/tracker-sdk/index.ts'

type DemoWindow = Window & {
  siteAnalytics?: ReturnType<typeof createTracker>
  choose: (value: boolean) => void
}

const workspace = '22222222-2222-4222-8222-222222222222'
test('assistente separa atividade, recibo, falha do coletor e permissão de teste', async ({ page }, info) => {
  await page.goto('/#sites')
  const open = page.locator('section.site').filter({ hasText: 'Loja de exemplo' }).getByText('Instalar SDK')
  await open.click()
  const modal = page.getByRole('dialog')
  const fit = async (width: number, step: string) => {
    await page.setViewportSize({ width, height: 830 })
    expect(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath('sdk-' + step + '-' + width + '.png') })
  }
  await fit(1280, 'setup')
  await modal.getByText('Gerar código').click()
  await fit(1280, 'code')
  await modal.getByText('Funis e campanhas').click()
  await modal.getByLabel('Página inicial').selectOption('inicio')
  await modal.getByText('React / Next.js').click()
  await modal.getByText('Ver código do arquivo').click()
  await fit(320, 'code')
  await modal.getByText('Verificar instalação').click()
  await expect(modal.getByText(/Último evento recebido/)).toBeVisible()
  const confirmed = modal.locator('.confirmed')
  await expect(confirmed).toHaveCount(0)
  await modal.getByLabel('Recibo da visualização').fill(crypto.randomUUID())
  await modal.getByText('Validar recibo').click()
  await expect(modal.getByText(/Recibo não encontrado/)).toBeVisible()
  await modal.getByText('Testar envio local').click()
  await expect(confirmed).toBeVisible()
  await fit(375, 'verify')
  await page.route('**/events', (route) =>
    route.fulfill({ status: 400, headers: { 'Access-Control-Allow-Origin': 'http://127.0.0.1:4274' } }),
  )
  await modal.getByText('Testar envio local').click()
  await expect(modal.getByText(/O coletor recusou o lote/).first()).toBeVisible()
  await expect(confirmed).toHaveCount(0)
  await page.route('**/installation', (route) => route.abort())
  await modal.getByRole('button', { name: 'Consultar' }).click()
  await expect(modal.getByRole('alert')).toContainText('Não foi possível verificar')
  await page.keyboard.press('Escape')
  await expect(modal).toHaveCount(0)
  await page.getByRole('button', { name: 'Sair' }).click()
  await page.getByText('Entrar como leitor').click()
  await open.click()
  await modal.getByRole('button', { name: /Verificar/ }).click()
  await expect(modal.getByText('Testar envio local')).toHaveCount(0)
})

for (const mode of ['HTML', 'React'] as const) {
  test(
    'instala o arquivo baixado em outro site com consentimento e valida recibo em ' + mode,
    async ({ page, baseURL, context }) => {
      await page.goto('/#sites')
      await expect(page.locator('section.site').filter({ hasText: 'Loja de exemplo' })).toBeVisible()
      const server = createServer()
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      try {
        const address = server.address()
        if (!address || typeof address === 'string') throw Error()
        const client = 'http://127.0.0.1:' + address.port
        const name = 'ZZ SDK ' + mode
        const res = await page.request.post('/api/v1/sites', {
          headers: { Origin: baseURL! },
          data: {
            workspace,
            name,
            enabled: true,
            retentionDays: 7,
            origins: [client],
            catalog: [{ kind: 'page_view', dimension: 'inicio' }],
          },
        })
        expect(res.status()).toBe(201)
        const { id } = await res.json()
        await page.reload()
        await page.locator('section.site').filter({ hasText: name }).getByText('Instalar SDK').click()
        const modal = page.getByRole('dialog')
        await modal.getByText('Gerar código').click()
        if (mode === 'React') await modal.getByText('React / Next.js').click()
        await modal.getByLabel('Página inicial').selectOption('inicio')
        async function getFile() {
          const filename = mode === 'HTML' ? 'analytics.js' : 'Analytics.jsx'
          const downloading = page.waitForEvent('download')
          await modal.getByRole('button', { name: 'Baixar ' + filename }).click()
          const download = await downloading
          expect(download.suggestedFilename()).toBe(filename)
          const source = await readFile(await download.path(), 'utf8')
          expect(source).toBe(await modal.locator('pre code').textContent())
          expect(source).toContain(id)
          expect(source).not.toMatch(/sb_publishable|Bearer|supabase|secret|\.\/tracker\.js/i)
          return source
        }
        const source = await getFile()
        await modal.getByText('Verificar instalação').click()
        await expect(modal.getByText('Nenhum evento recebido nas últimas 24 horas.')).toBeVisible()
        await expect(modal.getByText('Testar envio local')).toHaveCount(0)
        const external = await context.newPage()
        const events: string[] = []
        external.on('request', (req) => {
          if (req.method() === 'POST') events.push(req.url())
        })
        async function compile(source: string) {
          return mode === 'HTML'
            ? source + '\nwindow.choose = window.siteAnalytics.setConsent'
            : (
                await build({
                  stdin: {
                    contents:
                      source +
                      `
   import { createRoot } from 'react-dom/client'
   import { createElement } from 'react'
   const root=createRoot(document.body)
   window.choose=granted=>root.render([
     createElement(Analytics,{granted,key:'analytics'}),
     createElement('button',{key:'project'},'Projeto')
   ])
   `,
                    resolveDir: process.cwd(),
                  },
                  bundle: true,
                  write: false,
                  format: 'esm',
                })
              ).outputFiles[0].text
        }
        let harness = await compile(source)
        server.on('request', (req, res) => {
          if (req.url === '/')
            res
              .writeHead(200, { 'Content-Type': 'text/html' })
              .end(
                '<body>' +
                  (mode === 'HTML' ? '<button>Projeto</button>' : '') +
                  '<script type="module" src="/analytics.js"></script></body>',
              )
          else if (req.url === '/analytics.js')
            res
              .writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' })
              .end(harness)
          else if (req.url === '/favicon.ico') res.writeHead(204).end()
          else res.writeHead(404).end()
        })
        const errors: string[] = []
        external.on('console', (msg) => {
          if (msg.type() === 'error') errors.push(msg.text())
        })
        external.on('pageerror', (err) => errors.push(err.message))
        await external.goto(client)
        const choose = (value: boolean) =>
          external.evaluate((value) => (window as unknown as DemoWindow).choose(value), value)
        const delivery = () =>
          external.evaluate(() => (window as unknown as DemoWindow).siteAnalytics?.delivery)
        await choose(false)
        expect(await delivery()).toBeUndefined()
        expect(events).toHaveLength(0)
        const sent = external.waitForRequest((req) => req.method() === 'POST')
        await choose(true)
        expect((await sent).postDataJSON()).toEqual({
          events: [{ type: 'page_view', page: 'inicio', id: expect.any(String) }],
        })
        await expect.poll(async () => (await delivery())?.status).toBe('accepted')
        const receipt = (await delivery())!.receipt
        await choose(true)
        await choose(false)
        await expect.poll(delivery).toBeUndefined()
        expect(events).toEqual(['http://127.0.0.1:8888/v1/sites/' + id + '/events'])
        expect(errors).toEqual([])
        // Sai antes do lote de 2 s e verifica outra gravação pelo UUID no banco.
        await choose(true)
        await expect.poll(async () => (await delivery())?.status).toBe('queued')
        const quickReceipt = (await delivery())!.receipt
        expect(quickReceipt).not.toBe(receipt)
        await external.goto('about:blank')
        await expect
          .poll(async () => {
            const response = await page.request.post('/api/v1/sites/' + id + '/installation', {
              headers: { Origin: baseURL! },
              data: { receipt: quickReceipt },
            })
            return (await response.json()).matched
          })
          .toBe(true)
        await modal.getByLabel('Recibo da visualização').fill(receipt)
        await modal.getByText('Validar recibo').click()
        await expect(modal.locator('.confirmed')).toBeVisible()
        await expect(modal.getByText(/Último evento recebido/)).toBeVisible()

        const access = async () => {
          const res = await page.request.post('/api/v1/sites/' + id + '/access', {
            headers: { Origin: baseURL! },
            data: { days: 7, page: 0 },
          })
          expect(res.status()).toBe(200)
          return await res.json()
        }
        expect((await access()).total).toBe(0)
        await modal.getByRole('button', { name: /Integrar/ }).click()
        await modal.getByLabel('Medir navegação por sessão após autorização').check()
        harness = await compile(await getFile())
        await external.goto(client)
        await external.bringToFront()
        await choose(true)
        await expect.poll(async () => (await delivery())?.status).toBe('queued')
        await external.getByRole('button', { name: 'Projeto' }).click()
        await external.getByRole('button', { name: 'Projeto' }).click()
        await expect
          .poll(access)
          .toMatchObject({ total: 1, rows: [{ ip: '127.0.0.1', clicks: 2, views: 1 }] })
        await choose(false)
        await expect.poll(delivery).toBeUndefined()
        expect(errors).toEqual([])
        await external.close()
      } finally {
        server.close()
        server.closeAllConnections()
      }
    },
  )
}
