import { MapCanvas } from './map-canvas.tsx'
import { countries } from './countries.ts'
import type { CountryCount } from '../../packages/contracts/access.ts'

type Props = {
  rows: CountryCount[]
  selected?: string
  hover?: string
  inspect: (code?: string) => void
  toggle: (code: string) => void
  name: (code: string) => string
}

export default function World({ rows, selected, hover, inspect, toggle, name }: Props) {
  const counts = new Map(rows.map((r) => [r.code, r.count]))
  const active = countries
    .filter((c) => counts.has(c.code))
    .sort((a, b) => counts.get(b.code)! - counts.get(a.code)!)
  const peak = rows[0].count
  const highlight = (code: string) => code === hover || code === selected
  return (
    <MapCanvas
      box={[0, 0, 10800, 4920]}
      label="Mapa de sessões por país. Use a lista para filtrar pelo teclado."
      leave={() => inspect(undefined)}
    >
      {countries.map((c) => {
        const count = counts.get(c.code)
        return (
          <path
            key={c.code}
            data-country={c.code}
            d={c.d}
            fillRule="evenodd"
            stroke="#141b26"
            vectorEffect="non-scaling-stroke"
            strokeWidth=".65"
            fill={
              !count
                ? highlight(c.code)
                  ? '#7988a2'
                  : '#363e4f'
                : highlight(c.code)
                  ? '#ffa154'
                  : 'hsl(219 78% ' + (40 + Math.sqrt(count / peak) * 27) + '%)'
            }
            onMouseEnter={() => inspect(c.code || undefined)}
            onClick={c.code ? () => toggle(c.code) : undefined}
          >
            {c.code && (
              <title>
                {name(c.code)} · {count ?? 0}
              </title>
            )}
          </path>
        )
      })}
      {countries
        .filter((c) => c.code && !c.d && !counts.has(c.code))
        .map((c) => (
          <g
            key={c.code + '-dot'}
            transform={'translate(' + c.x + ' ' + c.y + ')'}
            onMouseEnter={() => inspect(c.code)}
            onClick={() => toggle(c.code)}
            className="geoTiny"
          >
            <g className="geoPin">
              <circle r={5} fill="transparent" />
              <circle r={highlight(c.code) ? 3 : 1.45} fill={highlight(c.code) ? '#ffaf62' : '#63718a'} />
              <title>{name(c.code)} · 0</title>
            </g>
          </g>
        ))}
      {active.map(({ x, y, code }) => {
        const count = counts.get(code)!
        const r = 3.25 + Math.sqrt(count / peak) * 2.25
        return (
          <g
            key={code}
            data-marker={code}
            transform={'translate(' + x + ' ' + y + ')'}
            onMouseEnter={() => inspect(code)}
            onClick={() => toggle(code)}
          >
            <title>
              {name(code)} · {count}
            </title>
            <g className="geoPin">
              <circle r={13} fill="transparent" />
              <circle
                r={r + 3.5}
                fill="#83b0ff"
                fillOpacity=".22"
                stroke={highlight(code) ? '#ffc079' : '#b4cfff'}
                strokeWidth="1.15"
              />
              <circle
                r={r}
                fill={highlight(code) ? '#ffb165' : '#f6faff'}
                stroke="#203a73"
                strokeWidth="1.5"
              />
            </g>
          </g>
        )
      })}
    </MapCanvas>
  )
}
