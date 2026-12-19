import { test, expect } from '@playwright/test'

test('compara links, filtra por meta e preserva acesso somente de leitura', async ({ page }, info) => {
  await page.goto('/#campanhas')
  const cards = page.locator('.utmStats strong')
  await expect(cards).toHaveCount(4)
  const totals = await cards.allTextContents()
  expect(Number(totals[1])).toBeGreaterThan(0)
  expect(Number(totals[2])).toBeGreaterThan(0)
  for (const width of [1366, 1024, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 920 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if (width === 1366 || width === 375)
      await page.screenshot({ path: info.outputPath('campaigns-' + width + '.png'), fullPage: true })
  }
  const group = page.getByLabel('Agrupar tráfego por')
  await group.selectOption('campaign')
  await expect(page.locator('.utmLine strong').filter({ hasText: 'lancamento' })).toHaveCount(1)
  await group.selectOption('other')
  await expect(page.locator('.utmResults')).toContainText('Busca')
  await page.getByLabel('Meta de conversão').selectOption({ label: 'Início do período de teste' })
  await expect(cards).toHaveText(totals)
  await expect(page.getByLabel('Período de campanhas')).toHaveValue('14')
  await page.getByLabel('Período de campanhas').selectOption('7')
  await expect(page.locator('.utm .goalscope').first()).toContainText('7 dias')
  await page.getByRole('button', { name: 'Sair' }).click()
  await page.getByText('Entrar como leitor').click()
  await expect(cards).toHaveCount(4)
  await expect(page.getByText('Nova campanha')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Gerar link de/ })).toHaveCount(0)
})

test('gera link e instalação, envia só o ID autorizado e arquiva sem apagar o histórico', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/#campanhas')
  await page.getByText('Nova campanha').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Campanha · utm_campaign').fill('teste-e2e')
  await dialog.getByLabel('Origem · utm_source').fill('boletim')
  await dialog.getByText('Salvar campanha').click()
  await dialog.getByLabel('Origem autorizada').selectOption(new URL(page.url()).origin)
  const input = dialog.getByLabel('Caminho de destino')
  await input.fill('//outro.example')
  await expect(dialog.getByRole('alert')).toBeVisible()
  await input.fill('/produto')
  await expect(dialog.getByLabel('Link da campanha')).toHaveValue(/\/produto\?utm_source=/)
  await input.fill('/')
  const url = await dialog.getByLabel('Link da campanha').inputValue()
  expect(url).toBe(
    new URL(page.url()).origin + '/?utm_source=boletim&utm_medium=email&utm_campaign=teste-e2e',
  )
  await dialog.getByLabel('Fechar').click()
  await page.goto('/#sites')
  await page.reload()
  await page.locator('section.site').filter({ hasText: 'Loja de exemplo' }).getByText('Instalar SDK').click()
  await page.getByText('Gerar código').click()
  const code = page.locator('.snippet code')
  await expect(code).not.toContainText('"campaigns"')
  await page.getByText('Funis e campanhas').click()
  await page.getByLabel('Medir sessões e campanhas após autorização').check()
  await expect(code).toContainText('teste-e2e')
  await expect(code).not.toContainText('"measureGoals": true')
  const js = (await code.textContent())!
  await page.getByText('React / Next.js').click()
  await expect(code).toContainText('teste-e2e')
  await page.route('**/sdk/v1/example.js', (r) => r.fulfill({ contentType: 'text/javascript', body: js }))
  const posts: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/events')) posts.push(r.postData()!)
  })
  await page.goto(url + '&utm_term=segredo&email=pessoa')
  await page.addScriptTag({ url: '/sdk/v1/example.js', type: 'module' })
  expect(posts).toHaveLength(0)
  const accepted = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/events'))
  await page.evaluate(() =>
    (window as Window & { siteAnalytics?: { setConsent: (ok: boolean) => void } }).siteAnalytics!.setConsent(
      true,
    ),
  )
  expect((await accepted).status()).toBe(200)
  expect(posts[0]).not.toMatch(/pessoa|segredo|boletim|teste-e2e|utm_/)
  expect(JSON.parse(posts[0]).visit.campaign).toBeTruthy()
  await page.goto('/#campanhas')
  const row = page.locator('.utmLine').filter({ hasText: 'teste-e2e' })
  await expect(row.locator('span').first()).toHaveText('Sessões1')
  await row.getByRole('button').click()
  await dialog.getByText('Arquivar campanha').click()
  await dialog.getByText('Confirmar arquivamento').click()
  await expect(row).toContainText('Arquivada')
  await expect(row.locator('span').first()).toHaveText('Sessões1')
  expect(errors).toEqual([])
})
