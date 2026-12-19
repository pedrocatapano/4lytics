import { useRef, useState } from 'react'
import { Search, Globe2, Copy, Pencil, CodeXml, ChevronRight } from 'lucide-react'
import type { Site } from './session.ts'

const groups = [
  ['page_view', 'Páginas'],
  ['section_view', 'Seções'],
  ['contact_clicked', 'Contatos'],
  ['custom', 'Eventos personalizados'],
] as const

export function SiteDirectory({
  sites,
  current,
  owner,
  edit,
  install,
  open,
}: {
  sites: Site[]
  current: string
  owner: boolean
  edit: (site: Site) => void
  install: (id: string) => void
  open: (id: string) => void
}) {
  const details = useRef<HTMLElement>(null)
  const [selected, select] = useState(current)
  const [filter, setFilter] = useState('Todos')
  const [query, search] = useState('')
  const [copied, copy] = useState('')
  const [failed, fail] = useState('')
  const needle = query.trim().toLocaleLowerCase('pt-BR')
  const matches = sites.filter((s) =>
    [s.name, s.id, ...s.origins].some((v) => v.toLocaleLowerCase('pt-BR').includes(needle)),
  )
  const active = matches.filter((s) => s.enabled).length
  const rows = matches.filter((s) => filter === 'Todos' || s.enabled === (filter === 'Ativos'))
  const site = rows.find((s) => s.id === selected) ?? rows[0]
  async function copyId(id: string) {
    try {
      await navigator.clipboard.writeText(id)
      copy(id)
      fail('')
    } catch {
      copy('')
      fail(id)
    }
  }
  return (
    <div className="desk directory">
      <aside className="siteFilters">
        <h2>Coleta</h2>
        {(['Todos', 'Ativos', 'Pausados'] as const).map((key, i) => (
          <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
            {key}
            <span>{[matches.length, active, matches.length - active][i]}</span>
          </button>
        ))}
      </aside>
      <div className="siteList">
        <div className="siteTools">
          <label>
            <Search size={15} />
            <input
              type="search"
              aria-label="Buscar site"
              placeholder="Buscar por nome, origem ou ID"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <small>
            {rows.length} de {sites.length}
          </small>
        </div>
        {rows.map((s) => (
          <section key={s.id} className={'site' + (site.id === s.id ? ' isSelected' : '')}>
            <div className="siteLine">
              <h2>
                <button
                  type="button"
                  aria-pressed={site.id === s.id}
                  aria-controls="site-info"
                  onClick={() => {
                    select(s.id)
                    requestAnimationFrame(() => details.current?.scrollIntoView({ block: 'nearest' }))
                  }}
                >
                  <Globe2 size={15} />
                  {s.name}
                  <ChevronRight size={14} />
                </button>
              </h2>
              <small className={s.enabled ? 'enabled' : 'paused'}>
                <i />
                {s.enabled ? 'Ativo' : 'Pausado'}
              </small>
              <small>{s.retentionDays} dias de retenção</small>
            </div>
            <div className="siteActions">
              <code>{s.id}</code>
              <button
                onClick={() => void copyId(s.id)}
                aria-label={copied === s.id ? 'Copiado' : 'Copiar ID'}
                title="Copiar ID"
              >
                <Copy size={14} />
                {copied === s.id ? 'Copiado' : null}
              </button>
              {owner && (
                <button onClick={() => edit(s)}>
                  <Pencil size={13} />
                  Editar
                </button>
              )}
              <button onClick={() => open(s.id)}>Ver métricas</button>
              <button className="installopen" onClick={() => install(s.id)}>
                <CodeXml size={15} />
                Instalar SDK
              </button>
            </div>
            {failed === s.id && <p role="alert">Copie o identificador manualmente.</p>}
          </section>
        ))}
        {!site && (
          <div className="empty">
            <h2>Nenhum site encontrado</h2>
            <button
              onClick={() => {
                search('')
                setFilter('Todos')
              }}
            >
              Limpar filtros
            </button>
          </div>
        )}
      </div>
      {site && (
        <aside
          className="siteDetails"
          id="site-info"
          ref={details}
          key={site.id}
          aria-label="Detalhes do site"
        >
          <h2>{site.name}</h2>
          <h3>
            Origens autorizadas <small>{site.origins.length}</small>
          </h3>
          {site.origins.map((origin) => (
            <div key={origin}>{origin}</div>
          ))}
          <h3>
            Dimensões autorizadas <small>{site.catalog.length}</small>
          </h3>
          {groups.map(([key, label]) => {
            const items = site.catalog.filter((c) => c.kind === key)
            return (
              <details key={key} open={items.length > 0 && items.length <= 5}>
                <summary>
                  {label} <small>{items.length}</small>
                </summary>
                {items.map((item) => (
                  <code key={item.dimension}>{item.dimension}</code>
                ))}
                {!items.length && <p>Nenhuma dimensão cadastrada.</p>}
              </details>
            )
          })}
        </aside>
      )}
    </div>
  )
}
