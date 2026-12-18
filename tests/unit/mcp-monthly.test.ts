import { describe, expect, it } from 'vitest'
import type { PerMediaMetrics } from '@/lib/metrics'
import { BY_MONTH_RULE, madridMonthKey, monthlyBreakdown } from '@/lib/mcp/tools/monthly'

/**
 * The month split of get_campaign (src/lib/mcp/tools/monthly.ts), on its own:
 * no database. The Europe/Madrid month of each piece, the pieces without a
 * date, the campaign-total rule of the engagement rate and the money that
 * only travels with the flag.
 */

const piece = (id: string, over: Partial<PerMediaMetrics> = {}): PerMediaMetrics => ({
  id, views: 1000, mediaType: 'REEL', audience: 1000, audienceBasis: 'views', audienceEstimated: false, engagements: 50,
  emvBasic: 1.25, emvExtended: 2.5, isDeleted: false, influencerId: 'inf1', viewsPlausible: true, publishedBy: null, ...over,
})

function keysOf(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const v of value) keysOf(v, out)
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.add(k)
      keysOf(v, out)
    }
  }
  return out
}
const MONEY_KEY = /fee|cost|emv|cpm|budget|revenue|roas|estimat|internal|efficien/i

describe('the Europe/Madrid month of a piece', () => {
  it('is the calendar month in Madrid, not in UTC', () => {
    expect(madridMonthKey('2026-10-31T23:30:00.000Z')).toBe('2026-11') // 00:30 of 1 Nov in Madrid (CET)
    expect(madridMonthKey('2026-10-31T21:59:00.000Z')).toBe('2026-10')
    expect(madridMonthKey(new Date('2026-06-30T22:30:00.000Z'))).toBe('2026-07') // 00:30 of 1 Jul in Madrid (CEST)
    expect(madridMonthKey('2026-03-28T23:30:00.000Z')).toBe('2026-03')
    expect(madridMonthKey('2026-12-31T23:30:00.000Z')).toBe('2027-01')
    expect(madridMonthKey('2026-10-05T10:00:00.000Z')).toBe('2026-10')
  })

  it('is null without a usable date', () => {
    for (const bad of [null, undefined, '', 'not a date', new Date(Number.NaN)]) expect(madridMonthKey(bad), String(bad)).toBeNull()
  })
})

describe('the figures by month', () => {
  const rows = [
    piece('nov-boundary'), // 31 Oct 23:30 UTC: November
    piece('oct-reel', { emvExtended: 1.004, emvBasic: 0.5 }),
    piece('oct-story', { mediaType: 'STORY', views: 800, engagements: 0, emvExtended: 2.003, emvBasic: 1 }),
    piece('oct-implausible', { views: 37, engagements: 354, viewsPlausible: false, emvExtended: 0, emvBasic: 0 }),
    piece('nov-deleted', { mediaType: 'POST', views: 0, engagements: 20, viewsPlausible: false, isDeleted: true }),
    piece('undated', { influencerId: 'inf2', views: 0, engagements: 22, viewsPlausible: false }),
  ]
  const dates = new Map<string, Date | string | null | undefined>([
    ['nov-boundary', '2026-10-31T23:30:00.000Z'],
    ['oct-reel', new Date('2026-10-05T10:00:00.000Z')],
    ['oct-story', '2026-10-12T18:00:00.000Z'],
    ['oct-implausible', '2026-10-20T12:00:00.000Z'],
    ['nov-deleted', '2026-11-15T12:00:00.000Z'],
    ['undated', null],
  ])

  it('puts every piece in its month, sorted, and the undated ones apart, so the parts add up to the total', () => {
    const out = monthlyBreakdown(rows, dates, { withEconomics: false })
    expect(out.timeZone).toBe('Europe/Madrid')
    expect(out.rule).toBe(BY_MONTH_RULE)
    expect(BY_MONTH_RULE).toContain('withoutDate')
    expect(out.months.map(m => m.month)).toEqual(['2026-10', '2026-11'])
    expect(out.months[0]).toEqual({
      month: '2026-10', pieces: 3, posts: 2, stories: 1, piecesDeletedByCreator: 0, creatorsWithPieces: 1,
      views: 1837, interactions: 404, piecesWithRealViews: 2,
      engagementRate: { percent: null, pieces: 2, notPublishedBecause: 'insufficient_sample' },
    })
    expect(out.months[1]).toEqual({
      month: '2026-11', pieces: 2, posts: 2, stories: 0, piecesDeletedByCreator: 1, creatorsWithPieces: 1,
      views: 1000, interactions: 70, piecesWithRealViews: 1,
      engagementRate: { percent: null, pieces: 1, notPublishedBecause: 'insufficient_sample' },
    })
    expect(out.withoutDate).toEqual({
      pieces: 1, posts: 1, stories: 0, piecesDeletedByCreator: 0, creatorsWithPieces: 1,
      views: 0, interactions: 22, piecesWithRealViews: 0,
      engagementRate: { percent: null, pieces: 0, notPublishedBecause: 'no_real_base' },
    })
    const parts = [...out.months, out.withoutDate]
    expect(parts.reduce((s, p) => s + p.pieces, 0)).toBe(rows.length)
    expect(parts.reduce((s, p) => s + p.views, 0)).toBe(rows.reduce((s, r) => s + r.views, 0))
    expect(parts.reduce((s, p) => s + p.interactions, 0)).toBe(rows.reduce((s, r) => s + r.engagements, 0))
    // No money key without the flag
    expect([...keysOf(out)].filter(k => MONEY_KEY.test(k))).toEqual([])
    expect(JSON.stringify(out)).not.toContain('2.5')
  })

  it('carries the EMV of each month, rounded to cents and marked internal, only with the flag', () => {
    const out = monthlyBreakdown(rows, dates, { withEconomics: true })
    expect(out.months[0].internalEconomics).toEqual({ internal: true, emv: { estimate: true, extended: 3.01, basic: 1.5 } })
    expect(out.months[1].internalEconomics).toEqual({ internal: true, emv: { estimate: true, extended: 5, basic: 2.5 } })
    expect(out.withoutDate.internalEconomics).toEqual({ internal: true, emv: { estimate: true, extended: 2.5, basic: 1.25 } })
  })

  it('publishes the engagement rate of a month with three plausible pieces and enough views, like the campaign total', () => {
    const three = ['a', 'b', 'c'].map(id => piece(id))
    const out = monthlyBreakdown(three, new Map(three.map(p => [p.id, '2026-10-10T10:00:00.000Z'])), { withEconomics: false })
    expect(out.months).toHaveLength(1)
    expect(out.months[0].engagementRate).toEqual({ percent: 5, pieces: 3, notPublishedBecause: null })
  })

  it('falls back to views > 0 when an old overview carries no viewsPlausible', () => {
    const old = [piece('x', { viewsPlausible: undefined }), piece('y', { viewsPlausible: undefined, views: 0 })]
    const out = monthlyBreakdown(old, new Map([['x', '2026-10-10T10:00:00.000Z'], ['y', '2026-10-11T10:00:00.000Z']]), { withEconomics: false })
    expect(out.months[0].piecesWithRealViews).toBe(1)
  })

  it('answers an empty campaign with no months and a zeroed withoutDate', () => {
    const out = monthlyBreakdown([], new Map(), { withEconomics: true })
    expect(out.months).toEqual([])
    expect(out.withoutDate).toMatchObject({ pieces: 0, views: 0, interactions: 0, engagementRate: { percent: null, notPublishedBecause: 'no_real_base' } })
    expect(out.withoutDate.internalEconomics).toEqual({ internal: true, emv: { estimate: true, extended: 0, basic: 0 } })
  })
})
