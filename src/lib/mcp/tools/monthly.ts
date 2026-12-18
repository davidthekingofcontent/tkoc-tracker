/**
 * The figures of a campaign split by the calendar month each piece was
 * published in, for get_campaign with `byMonth: true`. Pure: it groups the
 * per-publication rows of computeCampaignOverview (src/lib/campaign-overview.ts)
 * by their Europe/Madrid month and applies to every month the SAME rules as
 * the campaign total: the engagement rate is interactions ÷ real views over
 * the pieces with plausible views, published only with at least
 * ER_MIN_PIECES_CAMPAIGN such pieces and ER_MIN_AUDIENCE views (4B). EMV is
 * the sum of the pieces' EMV and only travels when the caller asked for
 * economics; the rows carry no other money. No database, no network.
 */
import {
  ER_MIN_PIECES_CAMPAIGN,
  engagementRateOnViews,
  isStoryType,
  madridDayKey,
  type PerMediaMetrics,
  type ViewsBase,
} from '@/lib/metrics'
import { serializeEngagementRate } from './serializers'

/** `YYYY-MM` in Europe/Madrid of an instant, or null without a usable date. */
export function madridMonthKey(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  const day = madridDayKey(value)
  return day ? day.slice(0, 7) : null
}

interface MonthAccumulator {
  month: string
  pieces: number
  posts: number
  stories: number
  piecesDeletedByCreator: number
  creators: Set<string>
  views: number
  interactions: number
  base: ViewsBase
  emvExtended: number
  emvBasic: number
}

function emptyMonth(month: string): MonthAccumulator {
  return {
    month,
    pieces: 0,
    posts: 0,
    stories: 0,
    piecesDeletedByCreator: 0,
    creators: new Set(),
    views: 0,
    interactions: 0,
    base: { views: 0, pieces: 0, engagements: 0 },
    emvExtended: 0,
    emvBasic: 0,
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100

export const BY_MONTH_RULE =
  'Each piece counts in the calendar month (Europe/Madrid) it was published in, late pieces included; pieces without a date are added up in withoutDate, so months plus withoutDate equal the campaign total. ' +
  'The engagement rate of a month follows the rule of the campaign total: interactions divided by real views over the pieces with plausible views, published only with a meaningful sample.'

/**
 * `perMedia` as computeCampaignOverview returns it (stripped or not: the
 * rows carry money only with `withEconomics`), `postedAtById` the publication
 * instant of each piece by id. Months come sorted; the pieces without a date
 * are added up apart in `withoutDate`, so months + withoutDate = the campaign
 * total.
 */
export function monthlyBreakdown(
  perMedia: readonly PerMediaMetrics[],
  postedAtById: ReadonlyMap<string, Date | string | null | undefined>,
  options: { withEconomics: boolean },
) {
  const months = new Map<string, MonthAccumulator>()
  const undated = emptyMonth('')
  for (const m of perMedia) {
    const month = madridMonthKey(postedAtById.get(m.id))
    const row = month ? (months.get(month) ?? emptyMonth(month)) : undated
    if (month) months.set(month, row)
    row.pieces += 1
    if (isStoryType(m.mediaType)) row.stories += 1
    else row.posts += 1
    if (m.isDeleted) row.piecesDeletedByCreator += 1
    if (m.influencerId) row.creators.add(m.influencerId)
    const views = m.views || 0
    const interactions = m.engagements || 0
    row.views += views
    row.interactions += interactions
    if (m.viewsPlausible ?? views > 0) {
      row.base.views += views
      row.base.pieces += 1
      row.base.engagements += interactions
    }
    row.emvExtended += m.emvExtended || 0
    row.emvBasic += m.emvBasic || 0
  }
  const figures = (r: MonthAccumulator) => ({
    pieces: r.pieces,
    posts: r.posts,
    stories: r.stories,
    piecesDeletedByCreator: r.piecesDeletedByCreator,
    creatorsWithPieces: r.creators.size,
    views: r.views,
    interactions: r.interactions,
    piecesWithRealViews: r.base.pieces,
    engagementRate: serializeEngagementRate(engagementRateOnViews(r.base, { minPieces: ER_MIN_PIECES_CAMPAIGN })),
    ...(options.withEconomics
      ? { internalEconomics: { internal: true as const, emv: { estimate: true as const, extended: round2(r.emvExtended), basic: round2(r.emvBasic) } } }
      : {}),
  })
  const rows = Array.from(months.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .map(r => ({ month: r.month, ...figures(r) }))
  return {
    timeZone: 'Europe/Madrid',
    rule: BY_MONTH_RULE,
    months: rows,
    /** The pieces registered without a publication date: in the campaign total, in no month. */
    withoutDate: figures(undated),
  }
}
