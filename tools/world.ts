import { path } from './outline.ts'
// Gerador offline. A aplicação carrega somente os contornos já simplificados.
// Fonte e instruções em docs/acessos.md.
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

type Point = [number, number]
type Shape = {
  properties: { ISO_A2_EH: string; LABEL_X: number; LABEL_Y: number; NAME: string }
  geometry: { type: 'Polygon'; coordinates: Point[][] } | { type: 'MultiPolygon'; coordinates: Point[][][] }
}
const raw = readFileSync('dist/countries.geojson')
if (
  createHash('sha256').update(raw).digest('hex') !==
  '3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb'
)
  throw Error('Confira a versão da base Natural Earth')
const features: Shape[] = JSON.parse(raw.toString()).features
// Projeção Natural Earth I, com latitude e longitude em radianos.
// https://proj.org/en/stable/operations/projections/natearth.html
// O mesmo fator de escala vale para contornos e marcadores.
function project([lon, lat]: Point): Point {
  const lambda = (lon * Math.PI) / 180
  const phi = (lat * Math.PI) / 180
  const x =
    lambda *
    (0.8707 - 0.131979 * phi ** 2 - 0.013791 * phi ** 4 + 0.003971 * phi ** 10 - 0.001529 * phi ** 12)
  const y =
    phi * (1.007226 + 0.015085 * phi ** 2 - 0.044475 * phi ** 6 + 0.028874 * phi ** 8 - 0.005916 * phi ** 10)
  // Coordenadas em resolução maior para preservar litorais e ilhas ao ampliar.
  const scale = 1920
  return [Math.round(5400 + x * scale), Math.round(2790 - y * scale)]
}

const shapes = new Map<string, { code: string; x: number; y: number; d: string }>()
for (const { properties: p, geometry: g } of features) {
  if (p.ISO_A2_EH === 'AQ') continue
  const code = p.ISO_A2_EH === '-99' ? '' : p.ISO_A2_EH
  const [x, y] = project([p.LABEL_X, p.LABEL_Y])
  const polygons = g.type === 'Polygon' ? [g.coordinates] : g.coordinates
  const d = polygons.flatMap((poly) => poly.map((ring) => path(ring, project))).join('')
  const shape = shapes.get(code)
  if (!shape) shapes.set(code, { code, x, y, d })
  else {
    if (d.length > shape.d.length) {
      shape.x = x
      shape.y = y
    }
    shape.d += d
  }
}
const output = [...shapes.values()].map((s) => '  ' + JSON.stringify(s) + ',').join('\n')
writeFileSync(
  'apps/dashboard/countries.ts',
  '// Natural Earth 5.1.2 · 1:50m · gerado por tools/world.ts\nexport const countries = [\n' +
    output +
    '\n]\n',
)
console.log(shapes.size, 'grupos', output.length, 'bytes')
