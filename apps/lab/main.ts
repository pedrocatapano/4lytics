import { createTracker, type TrackerEvent } from '../../packages/tracker-sdk/index.ts'

declare const COLLECTOR_ORIGIN: string
const siteId = '11111111-1111-4111-8111-111111111111'
const sdk = createTracker({ collector: COLLECTOR_ORIGIN, siteId })
const actions: Record<string, TrackerEvent> = {
  view: { type: 'page_view' },
  section: { type: 'section_view', section: 'pricing' },
  contact: { type: 'contact_clicked', channel: 'email' },
  trial: { type: 'custom', name: 'trial_started' },
}

type Row = { day: string, kind: string, dimension: string | null, total: number }
const format = new Intl.NumberFormat('pt-BR')
const consent = document.querySelector<HTMLInputElement>('#consent')!
const refresh = document.querySelector<HTMLButtonElement>('#refresh')!
const feedback = document.getElementById('feedback')!
const readout = document.getElementById('readout')!
const records = document.getElementById('records')!
const state = document.getElementById('state')!
const buttons = document.querySelectorAll<HTMLButtonElement>('.actions button')
let permissionVersion = 0
let rows: Row[] | undefined
let busy = false

function controls() {
  refresh.disabled = busy
  for (const button of buttons) button.disabled = busy || !consent.checked
  document.getElementById('summary')!.setAttribute('aria-busy', String(busy))
}

function render(data: Row[] | undefined) {
  records.replaceChildren()
  const total = data?.reduce((sum, row) => sum + row.total, 0)
  document.getElementById('total')!.textContent = total === undefined ? '—' : format.format(total)
  document.getElementById('kinds')!.textContent = data ? format.format(new Set(data.map(r => r.kind)).size) : '—'
  state.hidden = Boolean(data?.length)
  state.classList.toggle('warning', !data)
  if (!data?.length) {
    document.getElementById('state-title')!.textContent = data ? 'Nenhum evento registrado' : 'Falha ao consultar o banco'
    document.getElementById('state-detail')!.textContent = data
      ? 'Simule um evento para acompanhar a contagem aqui.'
      : 'Confira o servidor local e selecione Atualizar.'
    return
  }

  const ordered = data.toSorted((a, b) => b.day.localeCompare(a.day) || b.total - a.total ||
    a.kind.localeCompare(b.kind) || (a.dimension ?? '').localeCompare(b.dimension ?? ''))
  for (const row of ordered) {
    const tr = document.createElement('tr')
    const day = row.day.split('-').reverse().join('/')
    for (const value of [day, row.kind, row.dimension ?? '—', format.format(row.total)]) {
      const cell = document.createElement('td')
      cell.textContent = value
      tr.append(cell)
    }
    records.append(tr)
  }
}

function valid(row: Row) {
  return row && typeof row.day === 'string' && typeof row.kind === 'string' &&
    (row.dimension === null || typeof row.dimension === 'string') &&
    Number.isSafeInteger(row.total) && row.total >= 0
}

async function readSummary() {
  readout.textContent = 'Consultando o banco…'
  try {
    const response = await fetch('/summary', {
      cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) throw new Error()
    const data = await response.json()
    if (data?.siteId !== siteId || !Array.isArray(data.rows) || !data.rows.every(valid)) throw new Error()
    rows = data.rows
    readout.textContent = 'Última leitura às ' + new Date().toLocaleTimeString('pt-BR') + ' · Horário local'
  } catch {
    rows = undefined
    readout.textContent = 'Leitura indisponível. Os totais são desconhecidos.'
  }
  readout.classList.toggle('warning', !rows)
  render(rows)
}

function count(data: Row[], event: TrackerEvent) {
  const dimension = event.type === 'section_view' ? event.section
    : event.type === 'contact_clicked' ? event.channel : event.type === 'custom' ? event.name : null
  return data.reduce((total, row) => row.kind === event.type && row.dimension === dimension ? total + row.total : total, 0)
}

function explain(message: string, warning = false) {
  feedback.textContent = message
  feedback.classList.toggle('warning', warning)
}

async function run(event?: TrackerEvent) {
  if (busy) return
  const previous = rows
  const version = permissionVersion
  busy = true
  controls()
  try {
    explain('')
    if (event) {
      if (!sdk.track(event)) {
        explain('O SDK recusou o evento. Confira a permissão ou aguarde um minuto.', true)
        return
      }
      explain('Enviando pelo SDK…')
      await sdk.flush()
    }
    await readSummary()
    if (!event || version !== permissionVersion) return
    if (!rows || !previous) explain('O SDK aceitou o evento. Não foi possível comparar as contagens.', true)
    else if (count(rows, event) > count(previous, event)) explain('A contagem deste evento aumentou no banco.')
    else explain('Sem aumento na contagem. Confira o coletor e atualize os dados.', true)
  } finally {
    busy = false
    controls()
  }
}

consent.checked = false
consent.disabled = false
consent.addEventListener('change', () => {
  permissionVersion++
  sdk.setConsent(consent.checked)
  document.getElementById('hint')!.textContent = consent.checked
    ? 'Cada clique nos botões envia um evento sintético.'
    : 'Ative a coleta para enviar um evento por clique.'
  explain(consent.checked ? '' : 'Coleta desativada. A fila local foi descartada.')
  controls()
})
for (const button of buttons) button.addEventListener('click', () => void run(actions[button.id]))
refresh.addEventListener('click', () => void run())
window.addEventListener('pagehide', e => { if (!e.persisted) sdk.destroy() })
void run()
