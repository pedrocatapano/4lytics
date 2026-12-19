import { expect, test } from '@playwright/test'

test('laboratório envia só após permissão e exibe os totais confirmados pelo banco', async ({ page }) => {
  const errors: string[] = []
  const sends: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', req => {
    if (req.method() === 'POST') sends.push(req.url())
  })
  await page.goto('/')
  const toggle = page.getByRole('switch', { name: 'Permitir coleta nesta aba' })
  await expect(toggle).not.toBeChecked()
  await expect(page.locator('#view')).toBeDisabled()
  await expect(page.locator('#total')).toHaveText('0')
  expect(sends).toHaveLength(0)
  await toggle.focus()
  await page.keyboard.press('Space')
  for (const [index, button] of ['#view', '#section', '#contact', '#trial', '#view'].entries()) {
    await page.locator(button).click()
    await expect(page.locator('#total')).toHaveText(String(index + 1))
  }
  await expect(page.locator('#kinds')).toHaveText('4')
  await expect(page.locator('#records tr')).toHaveCount(4)
  await expect(page.locator('#records')).toContainText('trial_started')
  expect(sends).toHaveLength(5)
  await toggle.uncheck()
  await expect(page.locator('#section')).toBeDisabled()
  await page.reload()
  await expect(toggle).not.toBeChecked()
  await expect(page.locator('#total')).toHaveText('5')
  expect(sends).toHaveLength(5)
  expect(errors).toEqual([])
})

test('falha de leitura não é apresentada como zero e permite recuperação', async ({ page }) => {
  await page.route('**/summary', route => route.fulfill({ status: 503 }))
  await page.goto('/')
  await expect(page.locator('#state-title')).toHaveText('Falha ao consultar o banco')
  await expect(page.locator('#total')).toHaveText('—')
  await page.unroute('**/summary')
  await page.locator('#refresh').click()
  await expect(page.locator('#total')).toHaveText(/^\d+$/)
})

test('layout preserva os controles no celular e no notebook', async ({ page }, info) => {
  await page.goto('/')
  await expect(page.locator('#summary')).toHaveAttribute('aria-busy', 'false')
  await page.locator('#consent').check()
  await page.locator('#trial').click()
  await expect(page.locator('#records')).toContainText('trial_started')
  for (const width of [320, 375, 768, 1280]) {
    await page.setViewportSize({ width, height: 780 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    const region = page.getByRole('region', { name: 'Eventos por dia, tipo e dimensão' })
    expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await expect(page.locator('#trial')).toBeEnabled()
    await page.screenshot({ path: info.outputPath(width + '.png'), fullPage: true })
  }
})

test('indisponibilidade do coletor mantém a página utilizável e não simula sucesso', async ({ page }) => {
  await page.goto('/')
  const totals = page.locator('#total')
  await expect(totals).toHaveText(/^\d+$/)
  const initial = Number(await totals.textContent())
  await page.route('**/v1/sites/*/events', r => r.abort())
  await page.locator('#consent').check()
  await page.locator('#view').click()
  await expect(page.locator('#feedback')).toContainText('Sem aumento')
  await expect(totals).toHaveText(String(initial))
  await page.unroute('**/v1/sites/*/events')
  await page.locator('#view').click()
  await expect(totals).toHaveText(String(initial + 1))
})
