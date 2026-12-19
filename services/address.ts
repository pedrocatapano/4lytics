import { regionIndex } from './region-index.ts'
import { normalizeRegion } from '../packages/contracts/regions.ts'
import { locationLabel } from '../packages/contracts/access.ts'
import { isIP } from 'node:net'

export type Network = {
  ip: string
  city?: string | null
  region?: string | null
  regionCode?: string | null
  country?: string | null
}
export type ProtectedAddress = {
  lookup: string
  sealed: string
  locationKey: string
  countryKey: string
  regionKey: string
}
export function countryCode(value?: string | null) {
  const code = value?.trim().toUpperCase()
  return code && /^[A-Z]{2}$/.test(code) && !['XX', 'ZZ'].includes(code) ? code : '--'
}
// Usa o código da borda quando reconhecido. Nomes sem equivalência permanecem na lista.
export function regionId(net: Network) {
  const cc = countryCode(net.country)
  for (const value of [net.regionCode, net.region]) {
    if (!value) continue
    const key = normalizeRegion(value.toUpperCase().replace(new RegExp('^' + cc + '-'), ''))
    const code = regionIndex[cc]?.[key]
    if (code) return code
  }
  const raw = net.region || net.regionCode
  return raw ? '~' + raw : '--'
}
export function canonical(ip: string) {
  if (ip.includes('%')) return
  const family = isIP(ip)
  if (family === 4) return ip
  if (family === 6) return new URL('http://[' + ip + ']/').hostname.slice(1, -1)
}
type EdgeRequest = Request & {
  cf?: { city?: string; region?: string; regionCode?: string; country?: string }
}
export function edgeAddress(req: EdgeRequest): Network | undefined {
  // Apenas no Worker de entrada. Nunca aceitar X-Forwarded-For ou um IP do JSON.
  if (!req.cf || req.headers.has('CF-Worker')) return
  const ip = req.headers.get('CF-Connecting-IP')
  if (!ip || !canonical(ip)) return
  const { city, region, regionCode, country } = req.cf
  return { ip, city, region, regionCode, country }
}

const utf = new TextEncoder()
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (n) => n.toString(16).padStart(2, '0')).join('')
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const compact = (s?: string | null) => s?.trim().slice(0, 80) || null
export function addressVault(secret: string) {
  if (!/^[0-9a-f]{64}$/i.test(secret)) throw Error('Chave de acesso inválida.')
  const root = Uint8Array.from(secret.match(/../g)!, (s) => parseInt(s, 16))
  const derive = async (purpose: string) => {
    const key = await crypto.subtle.importKey('raw', root, 'HKDF', false, ['deriveBits'])
    return crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: utf.encode('analytics.access.v1'), info: utf.encode(purpose) },
      key,
      256,
    )
  }
  const cipher = derive('cipher').then((raw) =>
    crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']),
  )
  const index = derive('lookup').then((raw) =>
    crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
  )
  const lookup = async (site: string, ip: string) => {
    const address = canonical(ip)
    if (!address) throw Error('Endereço inválido.')
    return hex(await crypto.subtle.sign('HMAC', await index, utf.encode(site.toLowerCase() + '|' + address)))
  }
  const locationKey = async (site: string, label: string) =>
    hex(await crypto.subtle.sign('HMAC', await index, utf.encode(site.toLowerCase() + '|location|' + label)))
  const countryKey = async (site: string, country?: string | null) =>
    hex(
      await crypto.subtle.sign(
        'HMAC',
        await index,
        utf.encode(site.toLowerCase() + '|country|' + countryCode(country)),
      ),
    )
  const regionKey = async (site: string, country: string | undefined | null, code: string) =>
    hex(
      await crypto.subtle.sign(
        'HMAC',
        await index,
        utf.encode(site.toLowerCase() + '|region|' + countryCode(country) + '|' + code),
      ),
    )
  const aad = (site: string, visit: string) => utf.encode((site + '|' + visit).toLowerCase())
  return {
    lookup,
    locationKey,
    countryKey,
    regionKey,
    async seal(site: string, visit: string, net: Network): Promise<ProtectedAddress> {
      const ip = canonical(net.ip)
      if (!ip) throw Error('Endereço inválido.')
      const network = {
        ip,
        city: compact(net.city),
        region: compact(net.region),
        regionCode: compact(net.regionCode),
        country: compact(net.country),
      }
      const data = utf.encode(JSON.stringify(network))
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const result = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: aad(site, visit) },
        await cipher,
        data,
      )
      return {
        lookup: await lookup(site, ip),
        regionKey: await regionKey(site, network.country, regionId(network)),
        countryKey: await countryKey(site, network.country),
        locationKey: await locationKey(site, locationLabel(network)),
        sealed: btoa(String.fromCharCode(...iv, ...new Uint8Array(result))),
      }
    },
    async open(site: string, visit: string, sealed: string): Promise<Network> {
      const data = bytes(sealed)
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: data.slice(0, 12), additionalData: aad(site, visit) },
        await cipher,
        data.slice(12),
      )
      return JSON.parse(new TextDecoder().decode(plain))
    },
  }
}
export type AddressVault = ReturnType<typeof addressVault>
