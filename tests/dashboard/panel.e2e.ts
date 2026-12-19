import { expect, test } from '@playwright/test'

test('dados sintéticos, filtros, gráfico, exportação e responsividade', async ({ page }, info) => {
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.goto('/')
  await expect(page.getByText('Dados sintéticos')).toBeVisible()
  await expect(page.locator('.metric')).toHaveCount(4)
  for (const width of [1366, 375, 768]) {
    await page.setViewportSize({ width, height: 880 })
    expect(await page.locator('.scroll').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.screenshot({ path: info.outputPath(width + '.png'), fullPage: true })
  }
  await page.getByRole('button', { name: '7 dias' }).click()
  await expect(page.getByRole('slider')).toHaveAttribute('max', '6')
  await page.locator('.metric').last().click()
  await expect(page.getByText('Cliques de contato por dia')).toBeVisible()
  await page.getByRole('button', { name: 'Eventos', exact: true }).click()
  await expect(page.getByRole('slider')).toBeVisible()
  await expect(page.locator('.metric').last()).toHaveAttribute('aria-pressed', 'true')
  await page.getByLabel('Tipo de evento').selectOption('custom')
  await expect(page.locator('tbody tr')).toHaveCount(7)
  const file = page.waitForEvent('download')
  await page.getByText('Exportar CSV').click()
  expect((await file).suggestedFilename()).toBe('eventos-sinteticos-utc.csv')
  expect(errors).toEqual([])
})

test('proprietário configura, coleta de teste alimenta o painel e leitor não edita', async ({
  page,
  request,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Sites', exact: true }).click()
  await page.getByText('Adicionar site').click()
  await page.getByLabel('Nome do site').fill('Minha loja')
  await page.getByLabel('Origens autorizadas').fill('https://minha-loja.example')
  await page.getByLabel('Coleta ativa').check()
  await page.getByLabel('Eventos personalizados').fill('payment_confirmed')
  await page.getByText('Salvar site').click()
  const card = page.locator('section.site').filter({ hasText: 'Minha loja' })
  await expect(card).toBeVisible()
  const id = await card.locator('code').textContent()
  const send = () =>
    request.post('http://127.0.0.1:8888/v1/sites/' + id + '/events', {
      headers: { Origin: 'https://minha-loja.example' },
      data: { events: [{ id: crypto.randomUUID(), type: 'custom', name: 'payment_confirmed' }] },
    })
  await card.getByText('Ver métricas').click()
  await expect(page.getByText('Sem eventos no período')).toBeVisible()
  expect((await send()).status()).toBe(200)
  await page.getByRole('button', { name: 'Atualizar' }).click()
  await expect(page.getByText('payment_confirmed')).toBeVisible()
  await expect(page.locator('.deskStats')).toContainText('Dados em 1 de 14 dias')
  await expect(page.locator('.deskStats')).not.toContainText('Média diária')
  const daily = page.getByRole('slider', { name: 'Consultar contagem diária' })
  await daily.press('Home')
  await expect(daily).toHaveAttribute('aria-valuetext', /Sem dados/)
  await daily.press('End')
  await expect(daily).toHaveAttribute('aria-valuetext', /· 0$/)
  await page.locator('.seriesMenu .metric').filter({ hasText: 'Personalizados' }).click()
  await expect(daily).toHaveAttribute('aria-valuetext', /· 1$/)
  await expect(page.locator('.chart .series circle')).toHaveCount(1)
  await page.getByRole('button', { name: 'Sites', exact: true }).click()
  await card.getByText('Editar').click()
  await page.getByLabel('Coleta ativa').uncheck()
  await page.getByText('Salvar site').click()
  await expect(card.getByText('Pausado')).toBeVisible()
  expect((await send()).status()).toBe(403)
  await page.getByRole('button', { name: 'Sair' }).click()
  await page.getByText('Entrar como leitor').click()
  await page.getByRole('button', { name: 'Sites', exact: true }).click()
  await expect(card).toBeVisible()
  await expect(page.getByText('Editar')).toHaveCount(0)
  await expect(page.getByText('Adicionar site')).toHaveCount(0)
})

test('modo autenticado exibe login sem permitir perfis de teste nem consultas anônimas', async ({ page }) => {
  const unexpected: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('/api/v1/') || req.url().includes('/api/session')) unexpected.push(req.url())
  })
  await page.route('**/api/config', (route) =>
    route.fulfill({
      json: { mode: 'supabase', url: 'https://auth.example', key: 'sb_publishable_test' },
    }),
  )
  await page.goto('/')
  await expect(page.getByLabel('Código do autenticador')).toBeVisible()
  await expect(page.getByText('Entrar como proprietário')).toHaveCount(0)
  await expect(page.locator('.metric')).toHaveCount(0)
  expect(unexpected).toEqual([])
})

test('sessão encerrada impede consulta de dados e exige nova entrada', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.metric')).toHaveCount(4)
  await page.evaluate(() => fetch('/api/session', { method: 'DELETE' }).then((r) => r.status))
  await page.getByRole('button', { name: 'Atualizar' }).click()
  await expect(page.getByText('Entrar como leitor')).toBeVisible()
  await expect(page.locator('.metric')).toHaveCount(0)
  await page.reload()
  await expect(page.getByText('Entrar como leitor')).toBeVisible()
})
