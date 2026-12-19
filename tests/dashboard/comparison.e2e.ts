import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { offset, type Comparison } from '../../packages/contracts/comparison.ts'

test('compara duas séries completas, explora origem, alterna média e exporta o recorte', async ({
  page,
}, info) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/#comparativos')
  const cards = page.locator('.comparisoncards .metric')
  await expect(cards).toHaveCount(4)
  await expect(page.locator('.trendplot .series g')).toHaveCount(2)
  await expect(page.locator('.comparewarning')).toHaveCount(0)
  for (const width of [1366, 1024, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if (width === 1366 || width === 375)
      await page.screenshot({ path: info.outputPath('trend-' + width + '.png'), fullPage: true })
  }
  await cards.nth(1).click()
  await expect(page.getByText('Sessões por origem')).toBeVisible()
  await page.locator('button.comparerow').filter({ hasText: 'Busca' }).click()
  await expect(page.locator('.trendpanel h2')).toContainText('Busca')
  await page.getByText('Média móvel de 7 dias').click()
  await expect(page.locator('.meaninfo')).toBeVisible()
  const slider = page.locator('.comparisons').getByRole('slider')
  await slider.focus()
  await slider.press('ArrowLeft')
  await expect(slider).toHaveValue('12')
  const pending = page.waitForEvent('download')
  await page.locator('.comparisons').getByText('Exportar CSV').click()
  const text = await readFile(await (await pending).path(), 'utf8')
  expect(text.split('\r\n')).toHaveLength(15)
  expect(text).toContain('sintetico,sessions,search,')
  await page.getByText('Limpar filtro').click()
  await page.locator('.comparisons').getByRole('button', { name: '90 dias' }).click()
  await expect(slider).toHaveAttribute('max', '89')
  await expect(page.locator('.comparewarning')).toHaveCount(0)
  await page.locator('.comparisons').getByRole('button', { name: '7 dias', exact: true }).click()
  await expect(slider).toHaveAttribute('max', '6')
  await expect(page.getByText('Média móvel de 7 dias')).toHaveCount(0)
  expect(errors).toEqual([])
})
test('valida intervalos personalizados, lida com falhas de leitura e isola sites', async ({
  page,
  baseURL,
}) => {
  const initial = page.waitForResponse((r) => r.url().includes('/comparison?'))
  await page.goto('/#comparativos')
  const { today } = (await (await initial).json()) as Comparison
  await page.getByText('Personalizar').click()
  const start = page.getByLabel('Início atual'),
    end = page.getByLabel('Fim atual'),
    prev = page.getByLabel('Fim anterior (opcional)')
  const apply = page.getByText('Aplicar datas')
  await end.fill(today)
  await expect(apply).toBeDisabled()
  await end.fill(offset(today, -10))
  await start.fill(offset(today, -10))
  await prev.fill(offset(today, -9))
  await expect(apply).toBeDisabled()
  await prev.fill(offset(today, -20))
  await apply.click()
  await expect(page.locator('.comparisons').getByRole('slider')).toHaveAttribute('max', '0')
  await expect(page.locator('.comparelegend')).toContainText('1 dia · UTC')
  await page.route('**/comparison?*', (r) => r.abort(), { times: 1 })
  await page.locator('.comparisons').getByText('30 dias').click()
  await expect(page.getByRole('alert')).toContainText('Não foi possível')
  await expect(page.locator('.comparisoncards')).toHaveCount(0)
  await page.getByText('Tentar novamente').click()
  await expect(page.locator('.comparisons').getByRole('slider')).toHaveAttribute('max', '29')
  const create = await page.request.post('/api/v1/sites', {
    headers: { Origin: baseURL! },
    data: {
      workspace: '22222222-2222-4222-8222-222222222222',
      name: 'ZZ Comparação',
      enabled: true,
      retentionDays: 7,
      origins: [baseURL],
      catalog: [],
    },
  })
  expect(create.status()).toBe(201)
  const { id } = await create.json()
  await page.getByRole('button', { name: 'Atualizar', exact: true }).click()
  await page.getByLabel('Site selecionado').selectOption(id)
  await expect(page.getByText('Sem registros nos dois períodos')).toBeVisible()
  await expect(page.locator('.comparisoncards')).toHaveCount(0)
})

test('não transforma lacunas em quedas e separa base zero de falha', async ({ page }) => {
  await page.route('**/comparison?*', async (route) => {
    const response = await route.fetch()
    const report = (await response.json()) as Comparison
    report.rows = report.rows.filter(
      (row) =>
        row.kind === 'views' ||
        (row.kind === 'clicks' && row.day >= report.start) ||
        (row.kind === 'sessions' && row.day !== report.previousStart),
    )
    await route.fulfill({ response, json: report })
  })
  await page.goto('/#comparativos')
  const cards = page.locator('.comparisoncards .metric')
  await cards.nth(1).click()
  await expect(page.locator('.comparewarning')).toContainText('13 de 14')
  await expect(page.locator('.trendstats b').first()).toHaveText('—')
  await cards.last().click()
  await expect(cards.last()).toContainText('Sem base')
  await expect(page.locator('.trendstats b').first()).toHaveText(/^\+/)
  await expect(page.locator('.comparewarning')).toHaveCount(0)
})
