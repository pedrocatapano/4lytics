import { expect, test } from '@playwright/test'

test('desempenho por dispositivo e período, inclusive em tela pequena', async ({ page }, info) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Observabilidade', exact: true }).click()
  await expect(page.locator('.perfbar')).toHaveCount(14)
  const samples = page.locator('.samplecount')
  const initial = await samples.innerText()
  for (const width of [1366, 980, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if ([1366, 375].includes(width))
      await page.screenshot({ path: info.outputPath('performance-' + width + '.png'), fullPage: true })
  }
  await page.getByRole('button', { name: /INP · Interatividade/ }).click()
  await expect(page.locator('.perftrend h2')).toContainText('INP por dia')
  await page.getByLabel('Faixa de tela', { exact: true }).selectOption('mobile')
  await expect(samples).not.toHaveText(initial)
  await page.getByRole('button', { name: 'Hoje', exact: true }).click()
  await expect(page.locator('.perfbar')).toHaveCount(1)
  await page.getByRole('button', { name: '30 dias', exact: true }).click()
  await expect(page.locator('.perfbar')).toHaveCount(30)
  await expect(page.locator('.perftrend h2')).toContainText('INP por dia')
  await page.getByRole('button', { name: 'Visão geral' }).click()
  await expect(page.getByRole('slider')).toHaveAttribute('max', '13')
})

test('SDK mede a navegação com permissão e agrupa falhas sem divulgar texto', async ({ page }) => {
  const posts: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/events')) posts.push(r.postData() ?? '')
  })
  await page.goto('/#desempenho')
  const check = page.getByLabel('Permitir medição técnica')
  const send = page.getByRole('button', { name: 'Enviar leitura' })
  const count = page.locator('.samplecount')
  const initial = Number((await count.innerText()).split(' ')[0].replaceAll('.', ''))
  await expect(send).toBeDisabled()
  expect(posts).toHaveLength(0)
  await check.check()
  await expect(send).toBeEnabled()
  const errors = () =>
    page.evaluate(() => {
      window.dispatchEvent(
        new ErrorEvent('error', { message: 'privado-123', filename: 'https://example.org/privado-123' }),
      )
      window.dispatchEvent(
        new PromiseRejectionEvent('unhandledrejection', {
          reason: 'privado-123',
          promise: Promise.resolve(),
        }),
      )
      const img = document.createElement('img')
      document.body.appendChild(img)
      img.dispatchEvent(new Event('error'))
      img.remove()
    })
  await errors()
  await send.click()
  await expect(count).toContainText((initial + 1).toLocaleString('pt-BR') + ' documentos')
  await errors()
  await send.click()
  await expect.poll(() => JSON.parse(posts.at(-1)!).technical.scripts).toBe(2)
  const last = JSON.parse(posts.at(-1)!)
  expect(last.events).toEqual([])
  expect(last.technical).toMatchObject({
    id: JSON.parse(posts[0]).technical.id,
    scripts: 2,
    rejections: 2,
    failures: 2,
  })
  expect(last.technical.fcp).toBeGreaterThan(0)
  expect(last.technical.ttfb).toBeGreaterThanOrEqual(0)
  expect(last.technical.load).toBeGreaterThan(0)
  expect(last.technical.resources).toBeGreaterThan(0)
  expect(posts.join('')).not.toMatch(/privado|https?:|stack|message|filename|reason/)
  await expect(count).toContainText((initial + 1).toLocaleString('pt-BR') + ' documentos')
  await check.uncheck()
  await expect(send).toBeDisabled()
  const before = posts.length
  await errors()
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await page.getByRole('button', { name: 'Hoje', exact: true }).click()
  await expect(page.locator('.perfbar')).toHaveCount(1)
  expect(posts).toHaveLength(before)
})
