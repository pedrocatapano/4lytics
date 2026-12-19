import { expect, test } from '@playwright/test'

for (const existing of [false, true]) {
  test(
    'Supabase exige confirmação do segundo fator ' + (existing ? 'existente' : 'no primeiro acesso'),
    async ({ page, baseURL }) => {
      const factorId = '70707070-7070-4070-8070-707070707070'
      const user = {
        id: '20202020-2020-4020-8020-202020202020',
        factors: existing ? [{ id: factorId, factor_type: 'totp', status: 'verified' }] : [],
      }
      const session = (level: string) => ({
        access_token: level,
        refresh_token: 'local',
        expires_in: 3600,
        token_type: 'bearer',
        user,
      })
      const headers: string[] = []
      let enrollments = 0
      await page.route('**/api/config', (route) =>
        route.fulfill({ json: { mode: 'supabase', url: baseURL, key: 'sb_publishable_test' } }),
      )
      await page.route('**/api/v1/context', (route) => {
        headers.push(route.request().headers().authorization)
        return route.fulfill({ json: { sites: [], workspaces: [] } })
      })
      await page.route('**/auth/v1/**', (route) => {
        const req = route.request()
        const path = new URL(req.url()).pathname
        if (path.endsWith('/token')) return route.fulfill({ json: session('aal1') })
        if (path.endsWith('/logout')) return route.fulfill({ status: 204 })
        if (path.endsWith('/factors')) {
          enrollments++
          return route.fulfill({
            json: {
              id: factorId,
              type: 'totp',
              totp: { qr_code: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>' },
            },
          })
        }
        if (path.endsWith('/challenge')) return route.fulfill({ json: { id: factorId } })
        if (path.endsWith('/verify') && req.postDataJSON().code === '123456')
          return route.fulfill({ json: session('aal2') })
        return route.fulfill({ status: 400, json: { message: 'invalid' } })
      })
      await page.goto('/')
      await page.getByLabel('E-mail').fill('admin@example.com')
      await page.getByLabel('Senha').fill('local-test-only')
      await page.getByText(/Primeiro acesso/).click()
      await page.getByText('Gerar QR code').click()
      if (existing) {
        await expect(page.getByRole('alert')).toBeVisible()
        expect(enrollments).toBe(0)
        await page.getByText('Voltar ao login').click()
      } else {
        const qr = page.getByRole('img', { name: /QR code/ })
        await expect(qr).toBeVisible()
        await expect.poll(() => qr.evaluate((e) => (e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
        await page.getByLabel('Código do autenticador').fill('000000')
        await page.getByText('Confirmar e entrar').click()
        await expect(page.getByRole('alert')).toBeVisible()
        expect(enrollments).toBe(1)
      }
      expect(headers).toEqual([])
      await page.getByLabel('Código do autenticador').fill('123456')
      await page
        .getByRole('button', { name: existing ? 'Entrar' : 'Confirmar e entrar', exact: true })
        .click()
      await expect.poll(() => headers).toEqual(['Bearer aal2'])
    },
  )
}
