/**
 * The brand (client) of a campaign, for the MCP tools.
 *
 * Brands are not a Prisma model: Setting `campaign_brand_<campaignId>` holds
 * the brand id and Setting `<brandId>` holds a JSON document (see
 * src/lib/brand-scope.ts). The `settings` table also holds secrets (API keys,
 * tokens), so this file reads it with two closed doors: it only follows a
 * brand id that looks like one, and it copies ONE field of the document, the
 * name. Nothing else of a setting ever leaves.
 */
import { prisma } from '@/lib/db'

const CAMPAIGN_BRAND_PREFIX = 'campaign_brand_'
/** Setting families that start with `brand_` and are not a brand document. */
const NOT_A_BRAND = ['brand_assignment_', 'brand_user_', 'brand_ig_', 'brand_connect']

/** `brand_<digits>_<random>` as src/app/api/brands/route.ts generates it, never one of the other `brand_` families. */
export function isBrandId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^brand_[A-Za-z0-9_-]{1,80}$/.test(value) &&
    !NOT_A_BRAND.some(prefix => value.startsWith(prefix))
  )
}

/** The name inside a brand document, or null. The rest of the document is ignored. */
export function brandNameFromSetting(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const data = JSON.parse(value) as { name?: unknown } | null
    return data && typeof data.name === 'string' && data.name.trim() ? data.name.trim() : null
  } catch {
    return null
  }
}

/** campaignId → brand name, for the campaigns that have a brand. Two queries whatever the number of campaigns. */
export async function brandNamesByCampaign(campaignIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const ids = Array.from(new Set(campaignIds.filter(Boolean)))
  if (ids.length === 0) return out

  const mappings = await prisma.setting.findMany({
    where: { key: { in: ids.map(id => `${CAMPAIGN_BRAND_PREFIX}${id}`) } },
    select: { key: true, value: true },
  })
  const brandOf = new Map<string, string>()
  for (const m of mappings) {
    if (isBrandId(m.value)) brandOf.set(m.key.slice(CAMPAIGN_BRAND_PREFIX.length), m.value)
  }
  if (brandOf.size === 0) return out

  const brands = await prisma.setting.findMany({
    where: { key: { in: Array.from(new Set(brandOf.values())) } },
    select: { key: true, value: true },
  })
  const nameOf = new Map<string, string>()
  for (const b of brands) {
    const name = brandNameFromSetting(b.value)
    if (name) nameOf.set(b.key, name)
  }
  for (const [campaignId, brandId] of brandOf) {
    const name = nameOf.get(brandId)
    if (name) out.set(campaignId, name)
  }
  return out
}

/** A brand name as it is compared: lower case, accents removed, spaces collapsed. */
export function normalizeBrandName(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * The campaigns of the brands whose name contains `text` (case and accents
 * ignored, so "vileda" finds "Vileda España"). Two queries whatever the
 * number of brands: the brand documents (of which, as above, only the name
 * is read) and the campaign → brand links. Returns the names of the brands
 * that matched, sorted, and the ids of their campaigns.
 */
export async function campaignsOfBrand(text: string): Promise<{ brands: string[]; campaignIds: string[] }> {
  const wanted = normalizeBrandName(text)
  if (!wanted) return { brands: [], campaignIds: [] }

  const docs = await prisma.setting.findMany({
    where: { key: { startsWith: 'brand_' }, NOT: NOT_A_BRAND.map(prefix => ({ key: { startsWith: prefix } })) },
    select: { key: true, value: true },
  })
  const nameOf = new Map<string, string>()
  for (const d of docs) {
    if (!isBrandId(d.key)) continue
    const name = brandNameFromSetting(d.value)
    if (name && normalizeBrandName(name).includes(wanted)) nameOf.set(d.key, name)
  }
  if (nameOf.size === 0) return { brands: [], campaignIds: [] }

  const links = await prisma.setting.findMany({
    where: { key: { startsWith: CAMPAIGN_BRAND_PREFIX }, value: { in: Array.from(nameOf.keys()) } },
    select: { key: true, value: true },
  })
  const campaignIds = new Set<string>()
  for (const link of links) {
    if (link.key.startsWith(CAMPAIGN_BRAND_PREFIX) && nameOf.has(link.value)) campaignIds.add(link.key.slice(CAMPAIGN_BRAND_PREFIX.length))
  }
  return {
    brands: Array.from(new Set(nameOf.values())).sort((a, b) => a.localeCompare(b, 'es')),
    campaignIds: Array.from(campaignIds),
  }
}
