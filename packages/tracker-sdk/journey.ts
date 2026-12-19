import { pageLimit, sectionLimit, type Journey } from '../contracts/journey.ts'
import type { TrackerEvent } from './index.ts'

// Contadores por código. A ordem de visitas e os horários não fazem parte do resumo.
export function journeyMeter() {
  let first: string | null = null,
    page: string | null = null,
    section: string | null = null
  let limited = false,
    revision = 0
  const pages = new Map<string, number>()
  const sections = new Map<string, number>()
  let cached: Journey | undefined
  function record(event: TrackerEvent, views: number) {
    if (event.type === 'page_view') {
      page = event.page ?? null
      if (views === 1) first = page
      section = null
      if (page && !pages.has(page)) {
        if (pages.size < pageLimit) pages.set(page, 0)
        else {
          limited = true
          page = null
        }
      }
    } else if (event.type === 'section_view' && page) {
      section = page + ':' + event.section
      if (!sections.has(section)) {
        if (sections.size < sectionLimit) sections.set(section, 0)
        else {
          limited = true
          section = null
        }
      }
    }
  }
  function sample(ms: number) {
    if (page && ms > 0) pages.set(page, pages.get(page)! + ms)
    if (section && ms > 0) sections.set(section, sections.get(section)! + ms)
  }
  function snapshot(): Journey {
    const next = {
      first,
      last: page,
      limited,
      pages: [...pages]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([page, ms]) => ({ page, seconds: Math.floor(ms / 1000) })),
      sections: [...sections]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, ms]) => {
          const [page, section] = key.split(':')
          return { page, section, seconds: Math.floor(ms / 1000) }
        }),
      revision,
    }
    if (!cached || JSON.stringify(next) !== JSON.stringify(cached)) {
      next.revision = ++revision
      cached = next
    }
    return cached
  }
  return {
    record,
    sample,
    snapshot,
    leave(code: string) {
      if (section === page + ':' + code) section = null
    },
  }
}
