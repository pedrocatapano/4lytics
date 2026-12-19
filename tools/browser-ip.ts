// Adaptador exclusivo da demonstração para pesquisar os endereços de exemplo.
export function isIP(ip: string) {
  const parts = ip.split('.')
  if (parts.length === 4 && parts.every(x => /^(0|[1-9]\d{0,2})$/.test(x) && +x <= 255)) return 4
  if (ip.includes(':') && /^[\da-f:.]+$/i.test(ip) && URL.canParse('http://[' + ip + ']/')) return 6
  return 0
}
