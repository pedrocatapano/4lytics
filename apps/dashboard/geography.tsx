import { lazy, Suspense, useState, useEffect } from 'react'
import { ChevronDown, Globe2, X, ChevronRight } from 'lucide-react'
import type { CountryCount } from '../../packages/contracts/access.ts'
import type { RegionCount, RegionMap } from '../../packages/contracts/regions.ts'
import { StateMap } from './state-map.tsx'
import './geography.css'

const World = lazy(() => import('./world-map.tsx'))
const names = new Intl.DisplayNames('pt-BR', { type: 'region', fallback: 'none' })
const countryName = (code: string) => (code === '--' ? 'Sem país informado' : (names.of(code) ?? code))
const fmt = (count: number) => count.toLocaleString('pt-BR')
const percent = (count: number, total: number) =>
  total ? (count / total).toLocaleString('pt-BR', { style: 'percent', maximumFractionDigits: 1 }) : '—'
type Props = {
  rows: CountryCount[]
  total: number
  selected?: string
  regions?: RegionCount[]
  region?: string
  choose: (country?: string, region?: string) => void
}

function useMap(country?: string) {
  const [result, setResult] = useState<{ country: string; map: RegionMap | null }>()
  useEffect(() => {
    if (!country || !/^[A-Z]{2}$/.test(country)) return
    const ctrl = new AbortController()
    fetch(import.meta.env.BASE_URL + 'regions/' + country + '.json', {
      signal: ctrl.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
      .then(async (r) => {
        if (!r.ok) throw Error()
        const map: RegionMap = await r.json()
        if (!map.shapes?.length) throw Error()
        if (!ctrl.signal.aborted) setResult({ country, map })
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setResult({ country, map: null })
      })
    return () => ctrl.abort()
  }, [country])
  return result?.country === country ? result?.map : undefined
}
export function Geography({ rows, total, selected, region, regions, choose }: Props) {
  const [expanded, expand] = useState(true)
  const [hover, inspect] = useState<string>()
  const [search, setSearch] = useState('')
  const [codes, setCodes] = useState<string[]>([])
  const prepareSearch = () => {
    if (!codes.length)
      void import('./countries.ts').then(({ countries }) =>
        setCodes(countries.map((c) => c.code).filter(Boolean)),
      )
  }
  useEffect(() => setSearch(''), [selected])
  const country = selected && selected !== '--' && regions ? selected : undefined
  const map = useMap(country)
  const regional = !!country
  const mapped = rows.filter((r) => r.code !== '--')
  const labels = new Map(map?.shapes.map((s) => [s.code, s.name]))
  const items = regional
    ? (regions ?? []).map((r) => ({ ...r, name: labels.get(r.code) ?? r.name }))
    : rows.map((r) => ({ ...r, name: countryName(r.code) }))
  const count = items.reduce((n, r) => n + r.count, 0)
  const known = items.filter((i) => i.code !== '--').length
  const regionalTitle = country === 'BR' || country === 'US' ? 'Estado' : 'Região'
  const selectedCode = regional ? region : selected
  const name = (code: string) =>
    regional
      ? (labels.get(code) ??
        items.find((r) => r.code === code)?.name ??
        (code === '--' ? 'Região não informada' : code.replace(/^~/, '')))
      : countryName(code)
  const toggle = (code: string) => {
    inspect(undefined)
    setSearch('')
    if (regional) choose(country, region === code ? undefined : code)
    else choose(code === selected ? undefined : code)
  }
  const states = new Set(items.map((r) => r.code))
  if (regional) {
    items.push(
      ...(map?.shapes ?? [])
        .filter((s) => !states.has(s.code))
        .map((s) => ({ code: s.code, name: s.name, count: 0 })),
    )
    items.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pt-BR'))
  }
  const normalize = (value: string) => value.trim().normalize('NFD').replace(/\p{M}/gu, '').toUpperCase()
  const needle = normalize(search)
  const results = needle
    ? [
        ...items,
        ...(!regional
          ? codes.filter((c) => !states.has(c)).map((code) => ({ code, name: countryName(code), count: 0 }))
          : []),
      ]
        .filter(
          (r) =>
            normalize(r.name).includes(needle) || r.code.split('-').at(-1) === needle || r.code === needle,
        )
        .sort(
          (a, b) =>
            Number(b.code.split('-').at(-1) === needle) - Number(a.code.split('-').at(-1) === needle) ||
            b.count - a.count ||
            a.name.localeCompare(b.name, 'pt-BR'),
        )
    : items
  const active = hover ? items.find((i) => i.code === hover) : undefined
  const countLabel =
    regionalTitle === 'Estado' ? (known === 1 ? ' estado' : ' estados') : known === 1 ? ' região' : ' regiões'
  const subtitle = regional
    ? fmt(known) + countLabel + ' com acessos'
    : known
      ? fmt(known) + (known === 1 ? ' país' : ' países') + ' · Localização aproximada'
      : 'Sem país identificado'
  const clear = () => {
    inspect(undefined)
    choose()
  }
  return (
    <section className="geo" aria-label="Distribuição geográfica" onMouseLeave={() => inspect(undefined)}>
      <div className="geoTitle">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => {
            expand(!expanded)
            inspect(undefined)
          }}
        >
          <Globe2 size={15} /> Distribuição geográfica <ChevronDown size={14} />
        </button>
        {selected && (
          <div className="geoTrail">
            <button onClick={clear}>Mundo</button>
            <ChevronRight size={12} />
            <button className="geoRemove" aria-label="Remover filtro de país" onClick={clear}>
              {countryName(selected)} <X size={13} />
            </button>
            {region && (
              <>
                <ChevronRight size={12} />
                <button
                  className="geoRemove"
                  aria-label="Remover filtro de região"
                  onClick={() => toggle(region)}
                >
                  {name(region)}
                  <X size={13} />
                </button>
              </>
            )}
          </div>
        )}
        <small>
          {hover
            ? name(hover) +
              ' · ' +
              fmt(active?.count ?? 0) +
              (active?.count === 1 ? ' sessão' : ' sessões') +
              ' · ' +
              percent(active?.count ?? 0, count)
            : subtitle}
        </small>
      </div>
      {expanded &&
        (regional || mapped.length ? (
          <div className={'geoBody' + (regional ? ' localMap' : '')}>
            <div className="geoWorld">
              {regional ? (
                map === undefined ? (
                  <small>Carregando divisões…</small>
                ) : map ? (
                  <StateMap
                    data={map}
                    country={country}
                    rows={items}
                    selected={region}
                    hover={hover}
                    inspect={inspect}
                    toggle={toggle}
                  />
                ) : (
                  <small>Contornos regionais indisponíveis. Consulte a lista de acessos.</small>
                )
              ) : (
                <Suspense fallback={<small>Carregando contornos…</small>}>
                  <World
                    rows={mapped}
                    selected={selected}
                    hover={hover}
                    inspect={inspect}
                    toggle={toggle}
                    name={countryName}
                  />
                </Suspense>
              )}
            </div>
            <div className="geoList" key={country ?? 'world'}>
              <div className="geoLine">
                <input
                  type="search"
                  className="geoSearch"
                  aria-label={regional ? 'Buscar estado ou região' : 'Buscar país'}
                  placeholder={regional ? 'Buscar ' + regionalTitle.toLowerCase() : 'Buscar país'}
                  value={search}
                  onFocus={prepareSearch}
                  onChange={(e) => {
                    setSearch(e.target.value)
                    inspect(undefined)
                    e.target.closest('.geoList')!.scrollTop = 0
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && needle && results.length) toggle(results[0].code)
                    if (e.key === 'Escape') {
                      e.stopPropagation()
                      setSearch('')
                    }
                  }}
                />
                <span>Sessões</span>
                <span>%</span>
              </div>
              {!results.length && <p>Nenhum resultado.</p>}
              {results.map(({ code, count: n, name: label }) => (
                <button
                  key={code}
                  className={'geoLine' + (code === hover ? ' hot' : '')}
                  type="button"
                  title={label}
                  aria-label={
                    'Filtrar ' +
                    (regional ? 'região' : 'país') +
                    ' · ' +
                    label +
                    ' · ' +
                    fmt(n) +
                    (n === 1 ? ' sessão' : ' sessões')
                  }
                  aria-pressed={code === selectedCode}
                  onFocus={() => inspect(code)}
                  onBlur={() => inspect(undefined)}
                  onMouseEnter={() => inspect(code)}
                  onMouseLeave={() => inspect(undefined)}
                  onClick={() => toggle(code)}
                >
                  <span>
                    <span
                      className="geoBar"
                      style={{ width: (100 * n) / Math.max(1, items[0]?.count ?? 0) + '%' }}
                    />
                    {label}
                  </span>
                  <span>{fmt(n)}</span>
                  <span>{percent(n, count)}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <p>
            {total
              ? fmt(total) +
                (total === 1 ? ' sessão sem país informado.' : ' sessões sem país informado.') +
                ' A localização depende dos dados de entrada da conexão.'
              : 'Sem sessões neste recorte.'}
          </p>
        ))}
    </section>
  )
}
