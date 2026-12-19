import { useRef, useState, useEffect } from 'react'
import { X } from 'lucide-react'
import { api, type Site, type Workspace, type Dimension } from './session.ts'

const labels = [
  ['page_view', 'Códigos de página', 'inicio, produto, carrinho'],
  ['section_view', 'Seções', 'pricing, checkout'],
  ['contact_clicked', 'Canais de contato', 'email, chat'],
  ['custom', 'Eventos personalizados', 'trial_started'],
] as const

export function Editor({
  initial,
  workspace,
  close,
  saved,
}: {
  initial?: Site
  workspace: Workspace
  close: () => void
  saved: (id: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <dialog
      ref={dialog}
      aria-labelledby="dialogHeading"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          const data = new FormData(e.currentTarget)
          const value = (name: string) => String(data.get(name) ?? '').trim()
          setError('')
          setBusy(true)
          try {
            const catalog: Dimension[] = labels.flatMap(([kind]) =>
              value(kind)
                .split(',')
                .map((v) => v.trim())
                .filter(Boolean)
                .map((dimension) => ({ kind, dimension })),
            )
            const origins = value('origins')
              .split(/\s+/)
              .map((v) => v.replace(/\/$/, ''))
            const payload = {
              name: value('name'),
              retentionDays: Number(value('retentionDays')),
              enabled: data.has('enabled'),
              origins,
              catalog,
              ...(!initial && { workspace: workspace.id }),
            }
            const result = await api<{ id: string }>(
              initial ? 'sites/' + initial.id : 'sites',
              initial ? 'PUT' : 'POST',
              payload,
            )
            saved(result.id)
          } catch (error) {
            setError(error instanceof Error ? error.message : 'Falha ao salvar.')
            setBusy(false)
          }
        }}
      >
        <div className="row">
          <h2 id="dialogHeading">{initial ? 'Editar site' : 'Adicionar site'}</h2>
          <button type="button" disabled={busy} className="icon" aria-label="Fechar" onClick={close}>
            <X size={18} />
          </button>
        </div>
        <label>
          Nome do site
          <input
            required
            maxLength={100}
            name="name"
            defaultValue={initial?.name}
            placeholder="Minha aplicação"
          />
        </label>
        <label>
          Origens autorizadas
          <textarea
            required
            rows={2}
            name="origins"
            placeholder="https://app.example"
            defaultValue={initial?.origins.join('\n')}
          />
        </label>
        <small>Uma por linha, com HTTPS e sem caminho. HTTP apenas em localhost ou loopback.</small>
        <div className="pair">
          <label>
            Retenção em dias
            <input
              required
              min={1}
              max={30}
              name="retentionDays"
              type="number"
              defaultValue={initial?.retentionDays ?? 30}
            />
          </label>
          <label className="check">
            <input type="checkbox" name="enabled" defaultChecked={initial?.enabled ?? false} />
            Coleta ativa
          </label>
        </div>
        <h3>Catálogo de eventos</h3>
        <small>
          Separe por vírgulas. Use letras minúsculas, números e sublinhado. Até 50 códigos no total.
          Visualizações sem código continuam permitidas.
        </small>
        {labels.map(([kind, label, example]) => (
          <label key={kind}>
            {label}
            <input
              name={kind}
              placeholder={example}
              defaultValue={initial?.catalog
                .filter((d) => d.kind === kind)
                .map((d) => d.dimension)
                .join(', ')}
            />
          </label>
        ))}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            Cancelar
          </button>
          <button disabled={busy} className="primary">
            {busy ? 'Salvando…' : 'Salvar site'}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
