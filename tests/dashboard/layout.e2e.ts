import { test, expect } from '@playwright/test'
test('exploradores mantêm controles, análise e detalhes acessíveis em telas largas e estreitas', async ({
  page,
}, info) => {
  for (const [hash, center, details] of [
    ['', '.eventCenter', '.analyticsRanks'],
    ['desempenho', '.perfCenter', '.perfDetail'],
    ['sites', '.siteList', '.siteDetails'],
  ]) {
    await page.goto('/#' + hash)
    const content = page.locator(center)
    const aside = page.locator(details)
    await expect(content).toBeVisible()
    await expect(aside).toBeVisible()
    for (const width of [1366, 1024, 768, 375, 320]) {
      await page.setViewportSize({ width, height: 900 })
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        hash + ' ' + width,
      ).toBeLessThanOrEqual(width)
      const box = await content.boundingBox()
      const detail = await aside.boundingBox()
      if (width > 960) expect(detail!.x).toBeGreaterThanOrEqual(box!.x + box!.width - 1)
      else expect(detail!.y).toBeGreaterThanOrEqual(box!.y + box!.height - 1)
      if (width === 1366 || width === 375)
        await page.screenshot({
          path: info.outputPath('layout-' + (hash || 'overview') + '-' + width + '.png'),
        })
    }
  }
})
test('a dimensão escolhida na tabela controla a série e a busca de sites pode ser limpa', async ({
  page,
}) => {
  await page.goto('/')
  await page.setViewportSize({ width: 375, height: 650 })
  const dimension = page.locator('.eventDimension').last()
  const count = await page.locator('.listing tbody tr').last().locator('.num').first().innerText()
  await dimension.click()
  const reset = page.getByRole('button', { name: 'Remover filtro de dimensão' })
  await expect(page.locator('.deskStats b')).toContainText(count)
  await expect(page.locator('.chart')).toBeInViewport({ ratio: 0.95 })
  await expect(reset).toHaveText(await dimension.innerText())
  await reset.click()
  await expect(dimension).toHaveAttribute('aria-pressed', 'false')
  await page.goto('/#sites')
  await page.getByRole('button', { name: /Pausados/ }).click()
  await expect(page.locator('.site')).toHaveCount(0)
  await page.getByRole('button', { name: /Todos/ }).click()
  await page.getByLabel('Buscar site').fill('sem-resultados-xyz')
  await expect(page.locator('.siteDetails')).toHaveCount(0)
  await page.getByText('Limpar filtros').click()
  await expect(page.locator('.siteDetails')).toBeVisible()
})
