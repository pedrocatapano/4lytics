import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

const url = 'http://127.0.0.1:4274'
const hasEdge =
  process.platform === 'win32' && existsSync('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe')

export default defineConfig({
  testDir: './tests/dashboard',
  testMatch: '**/*.e2e.ts',
  workers: 1,
  outputDir: 'test-results/dashboard',
  use: { baseURL: url, browserName: 'chromium', channel: hasEdge ? 'msedge' : undefined },
  webServer: { command: 'node tools/dashboard.ts --test', url, timeout: 60000, reuseExistingServer: false },
})
