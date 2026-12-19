import { publicCampaign, type Campaign } from '../../packages/contracts/campaigns.ts'
import { collectorOrigin } from '../../packages/contracts/installation.ts'
export type Mode = 'html' | 'react'

export function integration(
  mode: Mode,
  collector: string,
  siteId: string,
  page: string,
  goals = false,
  campaigns: Campaign[] = [],
  navigation = false,
) {
  if (
    !collectorOrigin(collector, true) ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(siteId) ||
    (page && !/^[a-z][a-z0-9_]{0,47}$/.test(page))
  )
    throw Error('Configuração inválida.')
  const options = JSON.stringify(
    {
      collector,
      siteId,
      ...(goals || navigation || campaigns.length ? { measureVisits: true } : {}),
      ...(navigation ? { measureNavigation: true } : {}),
      ...(goals ? { measureGoals: true } : {}),
      ...(campaigns.length ? { campaigns: campaigns.map(publicCampaign) } : {}),
    },
    null,
    2,
  )
  const view = page ? "{ type: 'page_view', page: '" + page + "' }" : "{ type: 'page_view' }"
  if (mode === 'react')
    return `'use client'
import { useEffect } from 'react'

const options = ${options}

export default function Analytics({ granted }) {
  useEffect(() => {
    if (granted !== true) return
    const tracker = createTracker(options)
    window.siteAnalytics = tracker
    tracker.setConsent(true)
    tracker.track(${view})
    return () => {
      tracker.destroy()
      if (window.siteAnalytics === tracker) delete window.siteAnalytics
    }
  }, [granted])
  return null
}`
  return `const tracker = createTracker(${options})
let active = false

window.siteAnalytics = {
  setConsent(granted) {
    const allowed = granted === true
    tracker.setConsent(allowed)
    if (allowed && !active) tracker.track(${view})
    active = allowed
  },
  track: tracker.track,
  leaveSection: tracker.leaveSection,
  reportOutcome: tracker.reportOutcome,
  get delivery() { return tracker.delivery }
}
window.dispatchEvent(new Event('analytics-ready'))`
}

// O SDK empacotado fica no escopo do arquivo baixado. A aplicação só precisa
// informar a decisão de consentimento e, quando aplicável, as próximas telas.
export function standalone(bootstrap: string, runtime: string) {
  return `${bootstrap}

// 4lytics SDK v1
function createTracker(options) {
${runtime}
  return FourlyticsSDK.createTracker(options)
}
`
}
