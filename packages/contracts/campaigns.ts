export const media = {
  email: 'E-mail',
  social: 'Redes sociais',
  paid_social: 'Social pago',
  cpc: 'Custo por clique',
  organic: 'Busca orgânica declarada',
  referral: 'Referência',
  display: 'Display',
  affiliate: 'Afiliados',
  qr: 'QR code',
} as const
export type Campaign = {
  id: string
  campaign: string
  source: string
  medium: keyof typeof media
}
export const code = /^[a-z][a-z0-9_-]{0,47}$/
export const maxActive = 50

// Reconstrói somente campos públicos, inclusive ao gerar os exemplos de integração.
export function publicCampaign({ id, campaign, source, medium }: Campaign): Campaign {
  if (
    typeof id !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) ||
    typeof campaign !== 'string' ||
    !code.test(campaign) ||
    typeof source !== 'string' ||
    !code.test(source) ||
    typeof medium !== 'string' ||
    !Object.hasOwn(media, medium)
  )
    throw Error('Campanha inválida.')
  return { id, campaign, source, medium }
}
