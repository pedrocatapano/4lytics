import { collectorOrigin } from '../../packages/contracts/installation.ts'
import type { SupabaseClient } from '@supabase/supabase-js'

export type Role = 'owner' | 'viewer'
export type Workspace = { id: string; name: string; role: Role }
export type Dimension = {
  kind: 'page_view' | 'section_view' | 'custom' | 'contact_clicked'
  dimension: string
}
export type Site = {
  id: string
  name: string
  enabled: boolean
  origins: string[]
  workspace: string
  catalog: Dimension[]
  retentionDays: number
}
export type Context = { sites: Site[]; workspaces: Workspace[] }
export type Row = {
  day: string
  kind: Dimension['kind']
  dimension: string | null
  total: number
}
export type Report = { siteId: string; today: string; rows: Row[] }
type Config =
  | { mode: 'demo'; collector: string; clean?: boolean }
  | { mode: 'supabase'; url: string; key: string; collector?: string }

let client: SupabaseClient | undefined
export let demo = false
export let clean = false
export let demoCollector = ''
export let installCollector: string | undefined

export const showcase = import.meta.env.MODE === 'showcase'
let local: Awaited<ReturnType<typeof import('./showcase.ts').start>> | undefined

export async function init() {
  if (import.meta.env.MODE === 'showcase') {
    local = await (await import('./showcase.ts')).start()
    demo = true
    return
  }
  const response = await fetch('/api/config', { cache: 'no-store' })
  if (!response.ok) throw new Error('Configuração indisponível.')
  const config: Config = await response.json()
  installCollector = collectorOrigin(config.collector, config.mode === 'demo')
  if (config.mode === 'demo') {
    demo = true
    clean = config.clean === true
    demoCollector = config.collector
    return
  }
  const { createClient } = await import('@supabase/supabase-js')
  client = createClient(config.url, config.key, {
    auth: { persistSession: false, detectSessionInUrl: false, autoRefreshToken: true },
  })
}

export type Enrollment = { id: string; qr: string }

export async function verifyCode(factorId: string, code: string) {
  if (!client || !/^\d{6}$/.test(code)) throw new Error()
  const { error } = await client.auth.mfa.challengeAndVerify({ factorId, code })
  if (error) throw error
}

export async function login(role: Role, form?: FormData, setup = false): Promise<Enrollment | undefined> {
  if (local) { local.switchUser(role); return }
  if (demo) {
    const response = await fetch('/api/session/' + role, { method: 'POST' })
    if (!response.ok) throw new Error()
    return
  }
  if (!client || !form) throw new Error()
  const { auth } = client
  const { data, error } = await auth.signInWithPassword({
    email: String(form.get('email')).trim(),
    password: String(form.get('password')),
  })
  if (error) throw error
  try {
    const verified = data.user.factors?.filter((f) => f.status === 'verified') ?? []
    if (setup && verified.length === 0) {
      const result = await auth.mfa.enroll({ factorType: 'totp', issuer: '4lytics' })
      if (result.error) throw result.error
      return { id: result.data.id, qr: result.data.totp.qr_code }
    }
    const factor = verified.find((f) => f.factor_type === 'totp')
    if (!factor || setup) throw new Error()
    await verifyCode(factor.id, String(form.get('code')))
  } catch (error) {
    await auth.signOut({ scope: 'local' })
    throw error
  }
}

export async function logout() {
  if (local) { local.switchUser(null); return }
  if (demo) {
    if (!(await fetch('/api/session', { method: 'DELETE' })).ok) throw new Error()
  } else if (client) {
    const { error } = await client.auth.signOut({ scope: 'local' })
    if (error) throw error
  }
}

export async function api<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers = new Headers()
  if (client) {
    const { data } = await client.auth.getSession()
    if (data.session) headers.set('Authorization', 'Bearer ' + data.session.access_token)
  }
  if (body) headers.set('Content-Type', 'application/json')
  const send = local?.request ?? fetch
  const response = await send('/api/v1/' + path, {
    headers,
    signal,
    method,
    cache: 'no-store',
    body: body ? JSON.stringify(body) : undefined,
  })
  if (response.status === 401) {
    window.dispatchEvent(new Event('session-ended'))
    throw new Error('Sessão encerrada.')
  }
  if (response.status === 403) throw new Error('Sem permissão para alterar este site.')
  if (path.includes('/campaigns') && response.status === 409)
    throw new Error('Combinação já cadastrada ou limite de 50 campanhas ativas atingido.')
  if (path.includes('/goals') && response.status === 409)
    throw new Error('Já existe uma meta ativa com esse nome ou o limite de dez metas foi atingido.')
  if (path.endsWith('/confirm') && response.status === 404)
    throw new Error('Recibo final ausente ou expirado para esta meta. Confira o código e o envio.')
  if (!response.ok)
    throw new Error(
      response.status === 400
        ? 'Revise o nome, as origens, o catálogo e a retenção.'
        : 'Não foi possível consultar o serviço.',
    )
  return response.json()
}
