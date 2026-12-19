import { test, expect } from '@playwright/test'

test('infraestrutura mede os três serviços, recalcula espaço sob demanda e se recupera de falha', async ({
  page,
}, info) => {
  let storage = 0
  let offline = false
  page.on('request', (req) => {
    if (req.url().endsWith('/storage')) storage++
  })
  await page.route('**/api/v1/health', (route) => (offline ? route.abort() : route.continue()))
  await page.goto('/#infraestrutura')
  await expect(page.locator('.serviceState.ok')).toHaveCount(3)
  await expect(page.locator('.sizeitem')).toHaveCount(9)
  await expect(page.locator('.spacetotals strong')).not.toHaveText('0 B')
  expect(storage).toBe(1)
  const refresh = page.getByRole('button', { name: 'Atualizar', exact: true })
  offline = true
  await refresh.click()
  await expect(page.locator('.serviceState.failed')).toHaveCount(1)
  await expect(page.locator('.serviceState.ok')).toHaveCount(2)
  await expect(page.locator('.service').first()).toContainText('1 de 2')
  offline = false
  await refresh.click()
  await expect(page.locator('.serviceState.ok')).toHaveCount(3)
  await expect(page.locator('.service').first()).toContainText('2 de 3')
  await expect(page.locator('button.checkcol')).toHaveCount(3)
  await page.locator('button.checkcol').nth(1).focus()
  await expect(page.locator('.checkread')).toContainText('API · Falha')
  await page.locator('button.checkcol').last().focus()
  await expect(page.locator('.checkread')).not.toContainText('Falha')
  expect(storage).toBe(1)
  for (const width of [1366, 980, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 920 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if ([1366, 375].includes(width))
      await page.screenshot({ path: info.outputPath('infra-' + width + '.png'), fullPage: true })
  }
  await page.route('**/storage', (route) => route.fulfill({ status: 503 }), { times: 1 })
  await page.getByRole('button', { name: 'Recalcular' }).click()
  await expect(page.getByRole('alert')).toContainText('Falha ao calcular')
  await expect(page.locator('.spacetotals')).toHaveCount(0)
  await page.getByRole('button', { name: 'Recalcular' }).click()
  await expect(page.locator('.sizeitem')).toHaveCount(9)
})
test('pausa verificações com a aba oculta e mantém a leitura de espaço manual', async ({ page }) => {
  await page.clock.install()
  let count = 0,
    storage = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/api/v1/health')) count++
    if (r.url().endsWith('/storage')) storage++
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Observabilidade' }).click()
  await expect(page.getByRole('heading', { name: 'Infraestrutura', exact: true })).toBeVisible()
  await expect(page.locator('button.checkcol')).toHaveCount(1)
  await page.getByLabel('Atualização automática').selectOption('30')
  await expect(page.locator('button.checkcol')).toHaveCount(2)
  const visibility = (hidden: boolean) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  await visibility(true)
  await page.clock.fastForward(61000)
  expect(count).toBe(2)
  await visibility(false)
  await expect(page.locator('button.checkcol')).toHaveCount(3)
  await page.clock.fastForward(31000)
  await expect(page.locator('button.checkcol')).toHaveCount(4)
  expect(storage).toBe(1)
  await page.getByRole('button', { name: 'Sites', exact: true }).click()
  await page.clock.fastForward(61000)
  expect(count).toBe(4)
})
