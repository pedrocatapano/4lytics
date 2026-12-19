import { expect, test } from 'vitest'
import { collectorOrigin } from '../packages/contracts/installation.ts'
import { integration } from '../apps/dashboard/integration.ts'
import { site, origin } from '../tools/fixture.ts'

test('somente origens públicas válidas entram na integração e HTTP exige demonstração em loopback', () => {
  expect(collectorOrigin('https://collector.example')).toBe('https://collector.example')
  expect(collectorOrigin(origin)).toBeUndefined()
  expect(collectorOrigin(origin, true)).toBe(origin)
  for (const value of [
    null,
    'http://collector.example',
    'https://user:secret@collector.example',
    'https://example.test/path',
    'https://example.test?token=secret',
    'https://example.test#frag',
    'http://localhost.example',
    'https://a.example/"',
  ]) {
    expect(collectorOrigin(value, true)).toBeUndefined()
  }
  expect(() => integration('html', origin, site, 'bad-code')).toThrow()
  expect(() => integration('react', origin, 'id', '')).toThrow()
  expect(() => integration('html', 'http://test.com', site, '')).toThrow()
})
