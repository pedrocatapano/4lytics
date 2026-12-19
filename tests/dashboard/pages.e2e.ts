import { expect, test } from '@playwright/test'

test('explora caminhos, filtra seções e simula navegação pelo SDK', async ({ page }, info) => {
  await page.goto('/#paginas')
  const cards = page.locator('.pagesreport .metric strong')
  await expect(cards).toHaveCount(4)
  const picker = page.getByLabel('Explorar página')
  await picker.selectOption('produto')
  const paths = page.locator('.pathpanel')
  await expect(paths.first()).toContainText('catalogo')
  await expect(paths.last()).toContainText('carrinho')
  await expect(page.locator('.sectionlist')).toContainText('pricing')
  await expect(page.locator('.sectionlist')).not.toContainText('destaques')
  for (const width of [1366, 1024, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 880 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if (width === 1366 || width === 375)
      await page.screenshot({ path: info.outputPath('pages-' + width + '.png'), fullPage: true })
  }
  await paths.last().getByRole('button', { name: 'carrinho' }).click()
  await expect(picker).toHaveValue('carrinho')
  await page.getByRole('button', { name: 'Limpar filtro' }).click()
  await expect(paths).toHaveCount(1)
  const total = async (i: number) => Number((await cards.nth(i).innerText()).replaceAll('.', ''))
  const initial = await total(0)
  await page.getByRole('button', { name: '7 dias' }).click()
  await expect.poll(() => total(0)).toBeLessThan(initial)
  const views = await total(0),
    sections = await total(2),
    transitions = await total(3)
  const sent = page.waitForResponse((r) => r.url().endsWith('/events') && r.request().method() === 'POST')
  await page.getByRole('button', { name: 'Simular navegação' }).click()
  const response = await sent
  expect(response.status()).toBe(200)
  const headers = await response.request().allHeaders()
  expect(headers.referer ?? '').toBe('')
  expect(headers.cookie ?? '').toBe('')
  expect(response.request().postDataJSON()).toEqual({
    events: [
      { type: 'page_view', page: 'inicio', id: expect.any(String) },
      { type: 'page_view', page: 'produto', previous: 'inicio', id: expect.any(String) },
      { type: 'section_view', section: 'pricing', page: 'produto', id: expect.any(String) },
    ],
  })
  await expect.poll(() => total(0)).toBe(views + 2)
  expect(await total(2)).toBe(sections + 1)
  expect(await total(3)).toBe(transitions + 1)
  await page.getByRole('button', { name: 'Sair' }).click()
  await page.getByText('Entrar como leitor').click()
  await expect(page.getByRole('heading', { name: 'Páginas e seções', exact: true })).toBeVisible()
  await expect(cards).toHaveCount(4)
  await expect(page.getByText('Simular navegação')).toHaveCount(0)
})

test('cadastra páginas por site, rejeita código estranho e inclui visualizações antigas', async ({
  page,
  request,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Sites', exact: true }).click()
  await page.getByText('Adicionar site').click()
  await page.getByLabel('Nome do site').fill('ZZZ Navegação')
  const origin = 'https://navegacao.example'
  await page.getByLabel('Origens autorizadas').fill(origin)
  await page.getByLabel('Coleta ativa').check()
  await page.getByLabel('Códigos de página').fill('inicio, produto')
  await page.getByLabel('Seções', { exact: true }).fill('preco')
  await page.getByText('Salvar site').click()
  const card = page.locator('section.site').filter({ hasText: 'ZZZ Navegação' })
  const id = await card.locator('code').textContent()
  await card.getByText('Ver métricas').click()
  await page.getByRole('button', { name: 'Comportamento', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Páginas e seções', exact: true })).toBeVisible()
  await expect(page.getByText('Sem páginas ou seções neste período')).toBeVisible()
  const send = (events: object[]) =>
    request.post('http://127.0.0.1:8888/v1/sites/' + id + '/events', {
      headers: { Origin: origin },
      data: { events: events.map((e) => ({ ...e, id: crypto.randomUUID() })) },
    })
  expect((await send([{ type: 'page_view', page: 'ajuda' }])).status()).toBe(400)
  expect(
    (
      await send([
        { type: 'page_view' },
        { type: 'page_view', page: 'inicio' },
        { type: 'page_view', page: 'produto', previous: 'inicio' },
        { type: 'section_view', section: 'preco', page: 'produto' },
      ])
    ).status(),
  ).toBe(200)
  await page.getByRole('button', { name: 'Atualizar' }).click()
  await expect(page.locator('.pagesreport .metric strong')).toHaveText(['3', '2', '1', '1'])
  await expect(page.locator('.pagelist')).toContainText('Sem código')
  await expect(page.locator('.sectionlist')).toContainText('preco')
  await expect(page.getByText('Simular navegação')).toHaveCount(0)
})

test('separa sessões abertas e perdas, filtra o tempo de seção e simula uma nova entrada', async ({
  page,
}, info) => {
  const requests: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('/navigation?')) requests.push(req.url())
  })
  await page.goto('/#paginas')
  await page.getByRole('button', { name: 'Por sessão' }).click()
  expect(requests[0]).not.toContain('journey=1')
  const cards = page.locator('.journey .metric strong')
  await expect(cards).toHaveCount(4)
  expect(requests.at(-1)).toContain('journey=1')
  const before = (await cards.allTextContents()).map(Number)
  await expect(page.locator('.journeyLoss')).toContainText('sem resultado')
  await expect(page.locator('.journeyTime')).toContainText('pricing')
  for (const width of [1366, 1024, 850, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 930 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if (width === 1366 || width === 375)
      await page.screenshot({ path: info.outputPath('journey-' + width + '.png'), fullPage: true })
  }
  await page.getByLabel('Ordenar páginas por').selectOption('exits')
  await page.locator('button.journeyLine').filter({ hasText: 'inicio' }).click()
  await expect(page.locator('.journeyTime')).toContainText('destaques')
  await expect(page.locator('.journeyTime')).not.toContainText('pricing')
  await page.getByText('Limpar filtro').click()
  const sent = page.waitForResponse((r) => r.url().endsWith('/events') && r.request().method() === 'POST')
  await page.getByText('Simular navegação').click()
  const res = await sent
  expect(res.status()).toBe(200)
  expect(res.request().postDataJSON().visit.journey).toMatchObject({ first: 'inicio', last: 'produto' })
  await expect(cards).toHaveText([before[0] + 1, before[1] + 1, before[2] + 1, before[3]].map(String))
  await page.getByRole('button', { name: '90 dias' }).click()
  await expect(page.locator('.journeyScope')).toContainText('30 dias')
  await expect(page).toHaveURL(/#jornada$/)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Por sessão' })).toHaveAttribute('aria-pressed', 'true')
})
test('gera integração de navegação por adesão sem ativar funis', async ({ page }) => {
  await page.goto('/#sites')
  await page.locator('section.site').filter({ hasText: 'Loja de exemplo' }).getByText('Instalar SDK').click()
  await page.getByText('Gerar código').click()
  const code = page.locator('.snippet code')
  await expect(code).not.toContainText('"measureNavigation": true')
  await page.getByLabel('Medir navegação por sessão após autorização').check()
  await expect(code).toContainText('"measureVisits": true')
  await expect(code).toContainText('"measureNavigation": true')
  await expect(code).toContainText('leaveSection')
  await expect(code).not.toContainText('"measureGoals": true')
  await page.getByText('React / Next.js').click()
  await expect(code).toContainText('"measureNavigation": true')
})
