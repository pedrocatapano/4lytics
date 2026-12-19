import type { Campaign } from '../../packages/contracts/campaigns.ts'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  CheckCircle2,
  CircleAlert,
  Copy,
  Download,
  FlaskConical,
  RefreshCw,
  X,
} from 'lucide-react'
import { api, demo, installCollector, type Site } from './session.ts'
import { integration, standalone, type Mode } from './integration.ts'
import runtime from '../../dist/sdk-inline.js?raw'
import type { createTracker, Delivery } from '../../packages/tracker-sdk/index.ts'
const file = '/sdk/v1/tracker.js'
const tabs = ['Preparar', 'Integrar', 'Verificar']
type Report = {
  siteId: string
  enabled: boolean
  configured: boolean
  latest: string | null
  matched: boolean | null
}
const tips: Record<Delivery['status'], string> = {
  queued: 'O evento está na fila. Aguarde alguns segundos antes de consultar.',
  accepted: 'O coletor respondeu com sucesso.',
  rejected: 'O coletor recusou o lote. Confira os códigos e o formato dos eventos.',
  limited: 'Limite de lotes atingido. Aguarde um minuto antes de tentar de novo.',
  unknown:
    'Sem confirmação do coletor. Confira a origem autorizada, a conexão e a política de segurança do site.',
}

function Snippet({ code, name }: { code: string; name: string }) {
  const [state, setState] = useState('')
  function download() {
    const link = document.createElement('a')
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript;charset=utf-8' }))
    link.href = url
    link.download = name
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const block = useRef<HTMLPreElement>(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      setState('Copiado')
    } catch {
      if (block.current) {
        block.current.closest('details')!.open = true
        window.getSelection()?.selectAllChildren(block.current)
      }
      setState('Copie manualmente')
    }
  }
  return (
    <div className="snippet">
      <div>
        <button className="sdkfile" onClick={download}>
          <Download size={15} /> Baixar {name}
        </button>
        <button onClick={copy}>
          {state === 'Copiado' ? <Check size={14} /> : <Copy size={14} />}
          {state || 'Copiar código'}
        </button>
      </div>
      <details>
        <summary>Ver código do arquivo</summary>
        <pre ref={block} tabIndex={0}>
          <code>{code}</code>
        </pre>
      </details>
    </div>
  )
}
function CheckLine({ ok, title, children }: { ok: boolean; title: string; children: React.ReactNode }) {
  return (
    <div className="installcheck">
      {ok ? <CheckCircle2 size={18} color="var(--green)" /> : <CircleAlert size={18} color="#edb66a" />}
      <div>
        <strong>{title}</strong>
        <p>{children}</p>
      </div>
    </div>
  )
}
export function Installation({
  site,
  owner,
  close,
  edit,
}: {
  site: Site
  owner: boolean
  close: () => void
  edit: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [step, setStep] = useState(0)
  const [mode, setMode] = useState<Mode>('html')
  const [tags, setTags] = useState<Campaign[] | null>()
  const [includeTags, setIncludeTags] = useState(false)
  useEffect(() => {
    if (step !== 1) return
    const ctrl = new AbortController()
    api<Campaign[]>('sites/' + site.id + '/campaigns/catalog', 'GET', undefined, ctrl.signal)
      .then((rows) => {
        if (!ctrl.signal.aborted) setTags(rows)
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setTags(null)
      })
    return () => ctrl.abort()
  }, [site.id, step])
  const [includeNav, setIncludeNav] = useState(false)
  const [includeGoals, include] = useState(false)
  const [page, setPage] = useState('')
  const [receipt, setReceipt] = useState('')
  const [report, setReport] = useState<Report>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  const controller = useRef<AbortController | null>(null)
  const tracker = useRef<ReturnType<typeof createTracker> | null>(null)
  const enabled = report?.enabled ?? site.enabled
  const configured = (report?.configured ?? true) && site.origins.length > 0
  const local =
    demo && owner && site.origins.includes(location.origin) && enabled && configured && !!installCollector
  const code = installCollector
    ? integration(
        mode,
        installCollector,
        site.id,
        page,
        includeGoals,
        includeTags && tags ? tags : [],
        includeNav,
      )
    : ''
  async function verify(value = '', simulate = false) {
    controller.current?.abort()
    const request = new AbortController()
    controller.current = request
    let timeout: ReturnType<typeof setTimeout> | undefined
    setBusy(true)
    setError('')
    setFeedback('')
    try {
      if (simulate && local && installCollector) {
        const sdk: typeof import('../../packages/tracker-sdk/index.ts') = await import(
          /* @vite-ignore */ file
        )
        if (request.signal.aborted) return
        const t = sdk.createTracker({ collector: installCollector, siteId: site.id })
        tracker.current = t
        t.setConsent(true)
        if (!t.track(page ? { type: 'page_view', page } : { type: 'page_view' })) throw Error()
        await t.flush()
        if (request.signal.aborted) return
        const delivery = t.delivery
        if (!delivery) throw Error()
        setFeedback(tips[delivery.status])
        value = delivery.receipt
        setReceipt(value)
      }
      timeout = setTimeout(() => request.abort(), 10000)
      const result = await api<Report>(
        'sites/' + site.id + '/installation',
        'POST',
        value ? { receipt: value } : {},
        request.signal,
      )
      if (result.siteId !== site.id) throw Error()
      if (controller.current === request) setReport(result)
    } catch {
      if (controller.current === request) {
        setReport(undefined)
        setError('Não foi possível verificar a integração. Confira a conexão e tente novamente.')
      }
    } finally {
      clearTimeout(timeout)
      if (controller.current === request) {
        tracker.current?.destroy()
        tracker.current = null
        setBusy(false)
      }
    }
  }
  useEffect(() => {
    ref.current?.showModal()
    void verify()
    return () => {
      controller.current?.abort()
      controller.current = null
      tracker.current?.destroy()
    }
  }, [])
  function go(n: number) {
    if (n === 2 && step !== n && !busy) void verify()
    setStep(n)
    ref.current?.scrollTo(0, 0)
  }
  const invalid =
    !!receipt && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(receipt)
  return (
    <dialog className="install" ref={ref} aria-labelledby="install-title" onCancel={close}>
      <div className="row">
        <h2 id="install-title">Instalar SDK</h2>
        <button className="icon" onClick={close} aria-label="Fechar instalação">
          <X size={18} />
        </button>
      </div>
      <p className="installname">{site.name}</p>
      <div className="installsteps">
        {tabs.map((label, i) => (
          <button key={label} onClick={() => go(i)} aria-current={i === step ? 'step' : undefined}>
            <span>{i + 1}</span>
            {label}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {step === 0 && (
        <>
          <h3>Configuração do site</h3>
          <div className="checks">
            <CheckLine ok={enabled} title={enabled ? 'Coleta ativa' : 'Coleta pausada'}>
              {enabled
                ? 'O site pode receber eventos das origens autorizadas.'
                : 'Ative a coleta em Editar site antes de testar.'}
            </CheckLine>
            <CheckLine ok={configured} title="Origens autorizadas">
              {configured
                ? site.origins.join(' · ')
                : 'Cadastre a origem exata do site, incluindo a porta quando houver.'}
            </CheckLine>
            <CheckLine ok={!!installCollector} title="Endereço do coletor">
              {installCollector ??
                'Configure PUBLIC_COLLECTOR_ORIGIN no serviço administrativo com a origem HTTPS do coletor.'}
            </CheckLine>
          </div>
          {demo && (
            <p className="installnote">
              Demonstração local. O endereço do coletor funciona apenas neste computador. Use dados sintéticos
              e não publique este código.
            </p>
          )}
          <div className="installactions">
            {owner && <button onClick={edit}>Editar site</button>}
            <button disabled={!installCollector} className="primary" onClick={() => go(1)}>
              Gerar código <ArrowRight size={15} />
            </button>
          </div>
        </>
      )}
      {step === 1 &&
        (!installCollector ? (
          <p>Configure a origem pública do coletor na etapa Preparar.</p>
        ) : (
          <>
            <div className="installoptions">
              <div className="periods">
                <button aria-pressed={mode === 'html'} onClick={() => setMode('html')}>
                  HTML
                </button>
                <button aria-pressed={mode === 'react'} onClick={() => setMode('react')}>
                  React / Next.js
                </button>
              </div>
              <label>
                Página inicial
                <select value={page} onChange={(e) => setPage(e.target.value)}>
                  <option value="">Sem código</option>
                  {site.catalog
                    .filter((c) => c.kind === 'page_view')
                    .map((c) => (
                      <option key={c.dimension}>{c.dimension}</option>
                    ))}
                </select>
              </label>
            </div>
            <p>Após o consentimento, o arquivo registra a primeira visualização.</p>
            <label className="goalsopt">
              <input type="checkbox" checked={includeNav} onChange={(e) => setIncludeNav(e.target.checked)} />
              Medir navegação por sessão após autorização
            </label>
            <p>
              Ative a navegação para medir cliques, tempo ativo e visitas por IP. A coleta de sessões pode
              registrar o IP completo e a localização aproximada. Informe essa finalidade antes de solicitar
              autorização.
            </p>
            <details className="sdkextras">
              <summary>Funis e campanhas</summary>
              <label className="goalsopt">
                <input type="checkbox" checked={includeGoals} onChange={(e) => include(e.target.checked)} />
                Medir sessões e funis após autorização
              </label>
              {includeGoals && (
                <p>
                  Inclui origem, faixa de tela, tempo ativo, rolagem e progresso. Informe a etapa final com{' '}
                  <code>window.siteAnalytics?.reportOutcome(codigo)</code> e vincule o recibo ao resultado no
                  sistema de origem.
                </p>
              )}
              {tags === null ? (
                <p role="alert">Catálogo indisponível. Código gerado sem campanhas.</p>
              ) : tags?.length ? (
                <>
                  <label className="goalsopt">
                    <input
                      type="checkbox"
                      checked={includeTags}
                      onChange={(e) => setIncludeTags(e.target.checked)}
                    />
                    Medir sessões e campanhas após autorização
                  </label>
                  {includeTags && (
                    <p>
                      Inclui as {tags.length} combinações ativas e a medição de sessões. Atualize este código
                      no site sempre que mudar o catálogo. Só o identificador da combinação é enviado.
                    </p>
                  )}
                </>
              ) : (
                tags && <p>Cadastre uma campanha para habilitar a atribuição UTM.</p>
              )}
            </details>
            <Snippet
              key={code}
              name={mode === 'html' ? 'analytics.js' : 'Analytics.jsx'}
              code={standalone(code, runtime)}
            />
            {mode === 'html' ? (
              <p>
                Coloque o arquivo na raiz pública e inclua{' '}
                <code>{'<script type="module" src="/analytics.js"></script>'}</code>. No evento{' '}
                <code>analytics-ready</code> e a cada mudança de permissão, chame{' '}
                <code>window.siteAnalytics.setConsent(permitiu)</code> com a decisão do visitante.
              </p>
            ) : (
              <p>
                Importe <code>Analytics.jsx</code> no layout. Monte{' '}
                <code>{'<Analytics granted={permitiu} />'}</code> uma vez e passe a permissão atual como
                booleano.
              </p>
            )}
            <details className="sdkextras">
              <summary>Rotas, seções e política de conteúdo</summary>
              <p>
                Em uma SPA, registre cada mudança de tela com{' '}
                <code>{"window.siteAnalytics?.track({ type: 'page_view', page: 'produto' })"}</code>.
                Substitua <code>produto</code> pelo código cadastrado. Omita o campo <code>page</code> se não
                houver código.
              </p>
              {includeNav && (
                <p>
                  Informe a seção predominante com <code>track</code> e chame{' '}
                  <code>window.siteAnalytics?.leaveSection(codigo)</code> ao sair dela.
                </p>
              )}
              <p>
                Se houver CSP, permita <code>{installCollector}</code> em <code>connect-src</code>.
              </p>
            </details>
            <div className="installactions">
              <button onClick={() => go(0)}>Voltar</button>
              <button className="primary" onClick={() => go(2)}>
                Verificar instalação <ArrowRight size={15} />
              </button>
            </div>
          </>
        ))}
      {step === 2 && (
        <>
          <div className="row">
            <h3>Atividade nas últimas 24 horas</h3>
            <button onClick={() => verify()} disabled={busy}>
              <RefreshCw size={14} />
              Consultar
            </button>
          </div>
          <p role="status">
            {busy
              ? 'Consultando…'
              : !report
                ? 'Leitura indisponível.'
                : report.latest
                  ? 'Último evento recebido em ' + new Date(report.latest).toLocaleString('pt-BR') + '.'
                  : 'Nenhum evento recebido nas últimas 24 horas.'}
          </p>
          <p>
            Esta leitura inclui simulações. O recibo confirma uma visualização. Confira os dados de navegação
            em Sessões e IPs após uma visita autorizada.
          </p>
          {!enabled && (
            <p className="installnote">Coleta pausada. Ative o site antes de enviar novos eventos.</p>
          )}
          <div className="receipt">
            <h3>Confirmar a primeira visualização</h3>
            <p>
              Após consentir no site de teste, consulte <code>window.siteAnalytics?.delivery</code> no console
              do navegador. Copie o campo <code>receipt</code> e valide em até 15 minutos após o recebimento.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (!invalid && receipt && !busy) void verify(receipt)
              }}
            >
              <label>
                Recibo da visualização
                <input
                  autoComplete="off"
                  spellCheck={false}
                  value={receipt}
                  disabled={busy}
                  placeholder="UUID do evento"
                  onChange={(e) => {
                    setReceipt(e.target.value.trim())
                    setFeedback('')
                    setReport((prev) => prev && { ...prev, matched: null })
                  }}
                />
              </label>
              <button className="primary" disabled={busy || invalid || !receipt}>
                Validar recibo
              </button>
            </form>
            {invalid && <p role="alert">Informe apenas o UUID do campo receipt.</p>}
            {!busy && feedback && <p>{feedback}</p>}
            {!busy && report?.matched === true && (
              <p className="confirmed" role="status">
                <CheckCircle2 size={17} />
                Visualização confirmada no banco para este site.
              </p>
            )}
            {!busy && report?.matched === false && (
              <p className="installnote" role="status">
                Recibo não encontrado neste site nos últimos 15 minutos. Confira o envio e o prazo.
              </p>
            )}
            <details>
              <summary>Como diagnosticar falhas</summary>
              <p>
                Sem recibo, confira o carregamento dos arquivos, a permissão e o código da primeira página. O
                navegador pode ocultar recusas por origem. Verifique o protocolo, o domínio e a porta em
                Preparar.
              </p>
              {Object.entries(tips).map(([status, tip]) => (
                <p key={status}>
                  <code>{status}</code> · {tip}
                </p>
              ))}
            </details>
          </div>
          {local && (
            <div className="installtrial">
              <p>
                Teste o SDK baixável nesta demonstração. O envio soma uma visualização sintética ao site e
                valida o respectivo recibo.
              </p>
              <button disabled={busy} onClick={() => verify('', true)}>
                <FlaskConical size={15} />
                Testar envio local
              </button>
            </div>
          )}
        </>
      )}
    </dialog>
  )
}
