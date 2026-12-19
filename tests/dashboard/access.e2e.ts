import { test, expect } from '@playwright/test'
test('une IP integral, tempo e cliques de uma visita autorizada. Protege o histórico do proprietário', async ({
  page,
  context,
}, info) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const obsoleteRequests: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/live?')) obsoleteRequests.push(r.url())
  })
  await page.goto('/#tempo-real')
  const menu = page.getByRole('navigation', { name: 'Menu principal' })
  await expect(menu.getByRole('button')).toHaveCount(5)
  await expect(page.getByRole('heading', { name: 'Visão geral' })).toBeVisible()
  await expect(page.getByText(/Tempo real/i)).toHaveCount(0)
  await page.goto('/#acessos')
  await expect(page.locator('.acLog')).toBeVisible()
  await menu.getByRole('button', { name: 'Visão geral' }).click()
  await expect(page.locator('.acLog')).toHaveCount(0)
  await page.goBack()
  await expect(page.locator('.acLog')).toBeVisible()
  await page.goForward()
  await expect(page.getByRole('heading', { name: 'Visão geral' })).toBeVisible()
  await menu.getByRole('button', { name: 'Sessões e IPs' }).click()
  await expect(page).toHaveURL(/#acessos$/)
  await expect(page.locator('.acLog')).toBeVisible()
  const before = await page.locator('button.acRow').count()
  const visitor = await context.newPage()
  visitor.on('pageerror', (e) => errors.push(e.message))
  const posts: string[] = []
  visitor.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/events')) posts.push(r.postData()!)
  })
  await visitor.goto('/visita')
  expect(posts).toHaveLength(0)
  await visitor.getByText('Autorizar esta visita').click()
  await expect(visitor.getByRole('status')).toContainText('Visita registrada')
  await visitor.getByText('Projetos', { exact: true }).click()
  await expect(visitor.getByText(/Esta seção/)).toBeVisible()
  await visitor.getByText('Encerrar medição').click()
  await expect(visitor.getByRole('status')).toContainText('Medição encerrada')
  expect(posts.join()).not.toContain('127.0.0.1')
  expect(JSON.parse(posts.at(-1)!).visit.clicks).toBe(2)
  await visitor.close()
  await page.bringToFront()
  await page.getByRole('button', { name: 'Atualizar', exact: true }).click()
  const rows = page.locator('button.acRow')
  await expect(rows).toHaveCount(before + 1)
  await expect(rows.first().locator('code')).toHaveText('127.0.0.1')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.locator('.acFacets label').filter({ hasText: 'Encerrada' }).click()
  await expect(rows.first()).toBeVisible()
  await page.getByText('Redefinir', { exact: true }).click()
  await page
    .locator('.acBin')
    .filter({ has: page.locator('span') })
    .first()
    .click()
  await expect(page.getByText('Nenhuma sessão corresponde aos filtros.')).toBeVisible()
  await page.getByText('Limpar filtros', { exact: true }).click()
  const input = page.getByRole('textbox', { name: 'Endereço IP' })
  await input.fill('invalido')
  await page.getByText('Buscar', { exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('IPv4')
  await input.fill('192.0.2.34')
  await page.getByText('Buscar', { exact: true }).click()
  await expect(page.getByText('Nenhum acesso deste IP')).toBeVisible()
  await page.getByRole('button', { name: 'Limpar', exact: true }).click()
  await expect(rows.first()).toBeVisible()
  for (const width of [1366, 1024, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if (width === 1366 || width === 375)
      await page.screenshot({ path: info.outputPath('ac-' + width + '.png'), fullPage: true })
  }
  await rows.first().click()
  const detail = page.getByRole('dialog')
  await expect(detail.locator('code')).toHaveText('127.0.0.1')
  await expect(detail.locator('dl div').filter({ hasText: 'Cliques' }).locator('dd')).toHaveText('2')
  await expect(detail).toContainText('destaques')
  await expect(detail).toContainText('Encerrada')
  await expect(detail.locator('dl div').filter({ hasText: 'Fim da medição' }).locator('dd')).toHaveText(
    /\d{2}:\d{2}:\d{2}/,
  )
  await page.screenshot({ path: info.outputPath('ac-detail.png'), fullPage: true })
  await detail.getByText('Histórico deste IP').click()
  await expect(detail).not.toBeVisible()
  await expect(page.locator('.acFilter')).toContainText('127.0.0.1')
  await expect(rows.first()).toBeVisible()
  expect(page.url()).not.toContain('ip=')
  await page.getByRole('button', { name: 'Sair' }).click()
  await page.getByText('Entrar como leitor').click()
  await expect(page.getByRole('alert')).toContainText('Somente o proprietário')
  await expect(rows).toHaveCount(0)
  await expect(menu.getByRole('button', { name: 'Sessões e IPs' })).toHaveCount(0)
  await expect(menu.getByRole('button')).toHaveCount(4)
  await menu.getByRole('button', { name: 'Visão geral' }).click()
  await expect(page.locator('.eventCenter')).toBeVisible()
  await expect(page.getByText(/Tempo real/i)).toHaveCount(0)
  expect(obsoleteRequests).toEqual([])
  expect(errors).toEqual([])
})

test('mantém o gráfico na paginação e encontra uma visita fora das 25 linhas', async ({
  page,
  baseURL,
  request,
}) => {
  await page.goto('/#acessos')
  await expect(page.locator('.acLog')).toBeVisible()
  const created = await page.request.post('/api/v1/sites', {
    headers: { Origin: baseURL! },
    data: {
      workspace: '22222222-2222-4222-8222-222222222222',
      name: 'ZZ Sessões',
      enabled: true,
      retentionDays: 7,
      origins: [baseURL],
      catalog: [],
    },
  })
  expect(created.status()).toBe(201)
  const { id } = await created.json()
  for (let i = 0; i < 28; i++) {
    const sent = await request.post('http://127.0.0.1:8888/v1/sites/' + id + '/events', {
      headers: { Origin: baseURL! },
      data: {
        events: [],
        visit: {
          id: crypto.randomUUID(),
          device: i === 0 ? 'tablet' : 'desktop',
          source: i === 0 ? 'github' : 'direct',
          views: 1,
          active: 5,
          depth: 25,
          contact: false,
          clicks: i === 0 ? 7 : 1,
        },
      },
    })
    expect(sent.status()).toBe(200)
  }
  await page.reload()
  await page.getByLabel('Site selecionado').selectOption(id)
  const totals = page.locator('.acTotals')
  const rows = page.locator('button.acRow')
  await expect(totals).toContainText('28 sessões')
  await expect(totals).toContainText('34 cliques')
  await expect(rows).toHaveCount(25)
  const bins = () =>
    page.locator('.acBin').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('aria-label')))
  const all = await bins()
  await page.getByRole('button', { name: 'Próxima página', exact: true }).click()
  await expect(rows).toHaveCount(3)
  expect(await bins()).toEqual(all)
  await expect(totals).toContainText('34 cliques')
  await page.getByRole('button', { name: 'Página anterior', exact: true }).click()
  await expect(rows).toHaveCount(25)
  await page.locator('.acFacets label').filter({ hasText: 'Tablet' }).click()
  await expect(rows).toHaveCount(1)
  await expect(totals).toContainText('7 cliques')
  await expect(page.locator('.acDetail')).toContainText('GitHub')
  await expect(page.getByRole('button', { name: 'Próxima página', exact: true })).toBeDisabled()
  await page.locator('.acFacets label').filter({ hasText: 'Desktop' }).click()
  await expect(totals).toContainText('28 sessões')
  await page.locator('.acFacets label').filter({ hasText: 'GitHub' }).click()
  await expect(totals).toContainText('1 sessão')
  await page.getByText('Redefinir', { exact: true }).click()
  await expect(rows).toHaveCount(25)
  expect(await bins()).toEqual(all)
})
