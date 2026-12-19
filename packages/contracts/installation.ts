// Somente a origem pública pode entrar na configuração entregue ao navegador.
export function collectorOrigin(value: unknown, local = false): string | undefined {
  if (typeof value !== 'string' || value.length > 255) return
  try {
    const url = new URL(value)
    if (url.origin !== value || !/^[a-z0-9.:\[\]-]+$/i.test(url.host)) return
    if (
      url.protocol === 'https:' ||
      (local && url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    )
      return value
  } catch {
    return
  }
}
