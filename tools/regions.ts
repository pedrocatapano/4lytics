// Base local e reprodutível. Consulte docs/acessos.md.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { path } from './outline.ts'
import { normalizeRegion, type RegionShape } from '../packages/contracts/regions.ts'

type Point = [number, number]
type Feature = {
  properties: {
    iso_a2: string
    iso_3166_2: string
    adm1_code: string
    name: string
    name_pt: string
    name_en: string
    longitude: number
    latitude: number
  }
  geometry: { type: 'Polygon'; coordinates: Point[][] } | { type: 'MultiPolygon'; coordinates: Point[][][] }
}
const raw = readFileSync('dist/states.geojson')
if (
  createHash('sha256').update(raw).digest('hex') !==
  '22d0e3ad85eb3e27f17cabf8ba2d50e554fbc27a87796ff891d958185da62fb5'
)
  throw Error('Confira a versão de Natural Earth')
const groups = new Map<string, Feature[]>()
for (const f of JSON.parse(raw.toString()).features as Feature[]) {
  const country = f.properties.iso_a2
  if (!/^[A-Z]{2}$/.test(country) || country === 'AQ') continue
  if (!groups.has(country)) groups.set(country, [])
  groups.get(country)!.push(f)
}
const dir = 'apps/dashboard/public/regions'
mkdirSync(dir, { recursive: true })
const index: Record<string, Record<string, string>> = {}
let total = 0
for (const [country, features] of groups) {
  const aliases = new Map<string, string>()
  const ids = new Map<string, number>()
  for (const { properties: p } of features) ids.set(p.iso_3166_2, (ids.get(p.iso_3166_2) ?? 0) + 1)
  // Reposiciona áreas distantes em quadros auxiliares para manter o continente legível.
  const insets: Record<string, string[]> = {
    US: ['US-AK', 'US-HI'],
    PT: ['PT-20', 'PT-30'],
    FR: ['FR-GF', 'FR-MQ', 'FR-GP', 'FR-RE', 'FR-YT'],
  }
  const inset = insets[country] ?? []
  const shapes: RegionShape[] = []
  let width = 0,
    height = 0
  for (let panel = 0; panel <= inset.length; panel++) {
    const parts = features.filter((f) => inset.indexOf(f.properties.iso_3166_2) + 1 === panel)
    if (!parts.length) continue
    const center = parts.reduce((sum, f) => sum + f.properties.longitude, 0) / parts.length
    const latitude = parts.reduce((sum, f) => sum + f.properties.latitude, 0) / parts.length
    const ratio = Math.cos((latitude * Math.PI) / 180)
    const xy = ([lon, lat]: Point): Point => [(((lon - center + 540) % 360) - 180) * ratio, -lat]
    const polygons = (f: Feature) =>
      f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity
    for (const f of parts)
      for (const poly of polygons(f))
        for (const pt of poly[0]) {
          const [x, y] = xy(pt)
          left = Math.min(left, x)
          top = Math.min(top, y)
          right = Math.max(right, x)
          bottom = Math.max(bottom, y)
        }
    const slot = Math.min(250, 950 / inset.length)
    const scale = (panel ? slot - 15 : 1000) / Math.max(right - left, bottom - top)
    if (!panel) {
      width = (right - left) * scale
      height = (bottom - top) * scale
    }
    const project = (pt: Point): Point => {
      const [x, y] = xy(pt)
      return [
        Math.round((x - left) * scale + (panel ? width + 35 : 0)),
        Math.round((y - top) * scale + (panel ? (panel - 1) * slot : 0)),
      ]
    }
    for (const f of parts) {
      const p = f.properties
      const iso = p.iso_3166_2
      const code =
        iso?.startsWith(country + '-') && ids.get(iso) === 1 && /^[A-Z]{2}-[A-Z0-9]{1,4}$/.test(iso)
          ? iso
          : country + '-' + p.adm1_code
      const name = (country === 'BR' ? p.name : p.name_pt) || p.name || p.name_en || code
      for (const label of [p.name, p.name_pt, p.name_en]) {
        if (!label) continue
        const key = normalizeRegion(label)
        if (key) aliases.set(key, aliases.has(key) && aliases.get(key) !== code ? '' : code)
      }
      const [x, y] = project([p.longitude, p.latitude])
      const d = polygons(f)
        .flatMap((poly) => poly.map((ring) => path(ring, project)))
        .join('')
      shapes.push({ code, name, x, y, d })
    }
  }
  if (inset.length) {
    width += 285
    height = Math.max(height, Math.min(250, 950 / inset.length) * inset.length)
  }
  for (const { code } of shapes) {
    const suffix = code.slice(3)
    if (!suffix.includes('-')) aliases.set(suffix, code)
  }
  if (new Set(shapes.map((s) => s.code)).size !== shapes.length || !Number.isFinite(width + height))
    throw Error(country)
  index[country] = Object.fromEntries([...aliases].filter(([, value]) => value))
  total += shapes.length
  writeFileSync(
    dir + '/' + country + '.json',
    JSON.stringify({ width: Math.ceil(width), height: Math.ceil(height), shapes }) + '\n',
  )
}
writeFileSync(
  'services/region-index.ts',
  '// Natural Earth 5.1.2 · gerado por tools/regions.ts\nexport const regionIndex: Record<string,Record<string,string>> = {\n' +
    Object.entries(index)
      .map(([cc, ids]) => '  ' + cc + ': ' + JSON.stringify(ids) + ',')
      .join('\n') +
    '\n}\n',
)
console.log(groups.size, 'mapas', total, 'subdivisões')
