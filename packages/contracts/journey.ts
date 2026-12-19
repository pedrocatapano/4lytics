export type Journey = {
  revision: number
  first: string | null
  last: string | null
  pages: { page: string; seconds: number }[]
  sections: { page: string; section: string; seconds: number }[]
  limited: boolean
}
export const sectionLimit = 24
export const pageLimit = 50

export type JourneyReport = {
  days: number
  total: number
  measured: number
  closed: number
  unnamed: number
  unknownExits: number
  limited: number
  pages: {
    page: string
    sessions: number
    seconds: number
    entries: number
    closed: number
    exits: number
    landed: number
    single: number
    attempts: number
    lost: number
    pending: number
  }[]
  sections: { page: string; section: string; sessions: number; seconds: number }[]
}
