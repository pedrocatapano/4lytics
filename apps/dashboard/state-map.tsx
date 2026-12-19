import { MapCanvas } from './map-canvas.tsx'
import type { RegionCount, RegionMap } from '../../packages/contracts/regions.ts'

// Afasta as siglas das áreas pequenas. O rótulo é um segundo alvo clicável.
const offsets: Record<string, [number, number]> = {
  'BR-RN': [946, 207],
  'BR-PB': [960, 250],
  'BR-PE': [961, 297],
  'BR-AL': [948, 344],
  'BR-SE': [924, 390],
  'BR-DF': [615, 437],
  'BR-ES': [822, 564],
  'BR-RJ': [775, 641],
}
type Props = {
  data: RegionMap
  country: string
  rows: RegionCount[]
  selected?: string
  hover?: string
  inspect: (code?: string) => void
  toggle: (code: string) => void
}
export function StateMap({ data, country, rows, selected, hover, inspect, toggle }: Props) {
  const counts = new Map(rows.map((r) => [r.code, r.count]))
  const peak = Math.max(1, rows[0]?.count ?? 0)
  const brazil = country === 'BR'
  const size = Math.max(data.width, data.height)
  const unit = size / 1000
  const pad = 22 * unit
  const active = hover || selected
  const label = rows.find((r) => r.code === active)
  return (
    <>
      <MapCanvas
        key={country}
        box={[-pad, -pad, data.width + pad * 2, data.height + pad * 2]}
        label="Mapa por estados e regiões. Use a lista para filtrar pelo teclado."
        leave={() => inspect(undefined)}
      >
        {data.shapes.map((s) => {
          const n = counts.get(s.code) ?? 0
          const color =
            s.code === selected
              ? '#e28a40'
              : s.code === hover
                ? '#a5bdff'
                : n
                  ? 'hsl(219 70% ' + (30 + Math.sqrt(n / peak) * 27) + '%)'
                  : '#353e50'
          const props = {
            'data-region': s.code,
            fill: color,
            stroke: '#111724',
            strokeWidth: 2.5 * unit,
            onMouseEnter: () => inspect(s.code),
            onClick: () => toggle(s.code),
          }
          const title = (
            <title>
              {s.name} · {n} {n === 1 ? 'sessão' : 'sessões'}
            </title>
          )
          return s.d ? (
            <path key={s.code} {...props} fillRule="evenodd" d={s.d}>
              {title}
            </path>
          ) : (
            <circle key={s.code} {...props} cx={s.x} cy={s.y} r={6 * unit}>
              {title}
            </circle>
          )
        })}
        {data.shapes.map((s) => {
          const hits = counts.get(s.code) ?? 0
          const hot = s.code === active
          const offset = offsets[s.code]
          if (offset) {
            const [x, y] = offset
            return (
              <g
                key={s.code}
                data-point={s.code}
                onMouseEnter={() => inspect(s.code)}
                onClick={() => toggle(s.code)}
              >
                <line
                  x1={s.x}
                  y1={s.y}
                  x2={x - 25}
                  y2={y}
                  stroke={hot ? '#ffa154' : '#8996ae'}
                  strokeWidth={2}
                  pointerEvents="none"
                />
                <circle cx={s.x} cy={s.y} r={5} fill={hot ? '#ffa154' : '#c2d3f3'} pointerEvents="none" />
                <rect
                  x={x - 30}
                  y={y - 20}
                  width={60}
                  height={40}
                  rx={5}
                  fill={hot ? '#994e25' : hits ? '#305aab' : '#1b2534'}
                />
                <text
                  x={x}
                  y={y}
                  fontSize={29}
                  fontWeight={600}
                  fill="#edf2ff"
                  textAnchor="middle"
                  dominantBaseline="central"
                >
                  {s.code.slice(3)}
                </text>
              </g>
            )
          }
          if (brazil)
            return (
              <text
                key={s.code}
                x={s.x}
                y={s.y}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={32}
                fontWeight={600}
                fill={hot || hits ? '#fff' : '#bac4d6'}
                stroke="#152237"
                paintOrder="stroke"
                strokeWidth={4}
                pointerEvents="none"
              >
                {s.code.slice(3)}
              </text>
            )
          if (!hits && !hot) return null
          return (
            <circle
              key={s.code}
              data-point={s.code}
              cx={s.x}
              cy={s.y}
              r={(hot ? 13 : 9) * unit}
              fill={hot ? '#ffae5c' : '#e9f1ff'}
              stroke="#1d305b"
              strokeWidth={3 * unit}
              onMouseEnter={() => inspect(s.code)}
              onClick={() => toggle(s.code)}
            />
          )
        })}
      </MapCanvas>
      {label && (
        <div className="geoCaption">
          {label.name} · {label.count} {label.count === 1 ? 'sessão' : 'sessões'}
        </div>
      )}
    </>
  )
}
