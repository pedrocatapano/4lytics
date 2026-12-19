import { pageLimit, sectionLimit } from './journey.ts'
import { z } from 'zod'

const dimension = z.string().regex(/^[a-z][a-z0-9_]{0,47}$/)
const event = z.discriminatedUnion('type', [
  z
    .strictObject({
      id: z.uuidv4(),
      type: z.literal('page_view'),
      page: dimension.optional(),
      previous: dimension.optional(),
    })
    .refine((event) => event.previous === undefined || event.page !== undefined),
  z.strictObject({
    id: z.uuidv4(),
    type: z.literal('section_view'),
    section: dimension,
    page: dimension.optional(),
  }),
  z.strictObject({ id: z.uuidv4(), type: z.literal('contact_clicked'), channel: dimension }),
  z.strictObject({ id: z.uuidv4(), type: z.literal('custom'), name: dimension }),
])

export const siteId = z.uuidv4()
const seconds = z.int().min(0).max(86400)
const journey = z.strictObject({
  revision: z.int().min(1).max(2147483647),
  first: dimension.nullable(),
  last: dimension.nullable(),
  limited: z.boolean(),
  pages: z.array(z.strictObject({ page: dimension, seconds })).max(pageLimit),
  sections: z.array(z.strictObject({ page: dimension, section: dimension, seconds })).max(sectionLimit),
})
const visit = z.strictObject({
  journey: journey.optional(),
  ended: z.literal(true).optional(),
  clicks: z.int().min(0).max(999999).optional(),
  campaign: z.uuidv4().optional(),
  id: z.uuidv4(),
  device: z.enum(['mobile', 'tablet', 'desktop']),
  source: z.enum(['direct', 'search', 'social', 'linkedin', 'github', 'referral', 'internal']),
  views: z.int().min(0).max(99999),
  active: z.int().min(0).max(86400),
  depth: z.union([z.literal([0, 25, 50, 75, 90, 100]), z.null()]),
  contact: z.boolean(),
})
const duration = z.int().min(0).max(3600000).nullable()
const count = z.int().min(0).max(65535)
const technical = z
  .strictObject({
    id: z.uuidv4(),
    revision: count.min(1),
    device: z.enum(['mobile', 'tablet', 'desktop']),
    lcp: duration,
    inp: duration,
    cls: duration,
    fcp: duration,
    ttfb: duration,
    load: duration,
    scripts: count,
    rejections: count,
    failures: count,
    tasks: count.nullable(),
    resources: count.nullable(),
    resourceMs: z.int().min(0).max(1000000000).nullable(),
  })
  .refine(
    (t) => (t.resources === null) === (t.resourceMs === null) && (t.resources !== 0 || t.resourceMs === 0),
  )
export type Technical = z.infer<typeof technical>
export const batch = z
  .strictObject({
    events: z.array(event).max(20),
    visit: visit.optional(),
    goals: z.literal(true).optional(),
    technical: technical.optional(),
  })
  .refine((input) => !input.goals || (input.visit !== undefined && input.events.length > 0))
  .refine((input) =>
    input.technical
        ? input.events.length === 0 && !input.visit
        : input.events.length > 0 || input.visit !== undefined,
  )
export type Batch = z.infer<typeof batch>
