import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

// Before any import: the secret that signs sessions, no address in the
// environment and no Apify token, so nothing in this file can reach the network.
vi.hoisted(() => {
  process.env.JWT_SECRET = 'db-test-secret-not-used-anywhere-else'
  delete process.env.NEXT_PUBLIC_APP_URL
  delete process.env.NEXT_PUBLIC_MCP_BASE_URL
  delete process.env.APIFY_API_KEY
})

import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/db'
import { MCP_TOOLS } from '@/lib/mcp/tools'
import { campaignsOfBrand } from '@/lib/mcp/tools/brands'

/**
 * list_campaigns with `brand` and get_campaign with `byMonth` against a real
 * PostgreSQL (18 Dec 2026): the brand documents are found by name whatever
 * the case or the accents, the other `brand_*` families of the settings table
 * never count as a brand, and the pieces fall in the Europe/Madrid month they
 * were published in (a reel of 31 Oct at 23:30 UTC is a November piece).
 */

const caller = { grantId: 'g-brand-month', userId: 'u-brand-month' }

/** Every key of a value, at any depth. */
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
const run = (name: string, args: Record<string, unknown>) => MCP_TOOLS.find(t => t.name === name)!.prepare(args).run(caller)

const created = { userIds: [] as string[], campaignIds: [] as string[], influencerIds: [] as string[], settingKeys: [] as string[] }
let macros = ''
let micros = ''
let dorco = ''
let loose = ''

beforeAll(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => {
    throw new Error('network access is not allowed in this test')
  }))
  const tag = randomUUID().slice(0, 8)
  const admin = await prisma.user.create({
    data: { email: `admin-${tag}@correo-inventado.test`, password: '$2b$12$HASH-INVENTADO-NO-DEBE-SALIR', name: 'Administradora Inventada', role: 'ADMIN' },
  })
  created.userIds.push(admin.id)

  const campaign = (name: string) =>
    prisma.campaign.create({
      data: {
        name, userId: admin.id, status: 'ACTIVE', type: 'INFLUENCER_TRACKING', platforms: ['INSTAGRAM'],
        startDate: new Date('2026-10-01T00:00:00.000Z'), endDate: new Date('2026-11-30T00:00:00.000Z'),
      },
    })
  macros = (await campaign(`Vileda Macros ${tag}`)).id
  micros = (await campaign(`Vileda Micros ${tag}`)).id
  dorco = (await campaign(`Dorco Otoño ${tag}`)).id
  loose = (await campaign(`Sin marca ${tag}`)).id
  created.campaignIds.push(macros, micros, dorco, loose)

  const viledaBrand = `brand_${Date.now()}_${tag}a`
  const dorcoBrand = `brand_${Date.now()}_${tag}b`
  // A brand document that no campaign is linked to
  const idleBrand = `brand_${Date.now()}_${tag}c`
  // A brand_ig_* document with a name that would match: it is another family of settings, never a brand
  const notABrand = `brand_ig_${viledaBrand}_${tag}`
  await prisma.setting.createMany({
    data: [
      { key: viledaBrand, value: JSON.stringify({ name: 'Vileda España', website: 'https://web-inventada.test/NO-DEBE-SALIR' }) },
      { key: dorcoBrand, value: JSON.stringify({ name: 'DORCO' }) },
      { key: idleBrand, value: JSON.stringify({ name: `Marca Sin Campañas ${tag}` }) },
      { key: notABrand, value: JSON.stringify({ name: 'Vileda falsa', accessToken: 'TOKEN-NO-DEBE-SALIR' }) },
      { key: `campaign_brand_${macros}`, value: viledaBrand },
      { key: `campaign_brand_${micros}`, value: viledaBrand },
      { key: `campaign_brand_${dorco}`, value: dorcoBrand },
    ],
  })
  created.settingKeys.push(viledaBrand, dorcoBrand, idleBrand, notABrand, `campaign_brand_${macros}`, `campaign_brand_${micros}`, `campaign_brand_${dorco}`)

  const marta = await prisma.influencer.create({ data: { username: `marta_${tag}`, platform: 'INSTAGRAM', displayName: 'Marta Inventada', followers: 50000 } })
  created.influencerIds.push(marta.id)
  await prisma.campaignInfluencer.create({ data: { campaignId: macros, influencerId: marta.id, status: 'POSTED', deliverablesPlanned: 4 } })

  const base = { campaignId: macros, influencerId: marta.id, platform: 'INSTAGRAM' as const, hashtags: ['publi'], source: 'apify', isAdDisclosed: true }
  await prisma.media.createMany({
    data: [
      // October, real views
      { ...base, mediaType: 'REEL', externalId: `${tag}0001`, permalink: 'https://www.instagram.com/reel/DOct0000001/', likes: 100, comments: 10, views: 4000, postedAt: new Date('2026-10-05T10:00:00.000Z') },
      // 31 Oct 23:30 UTC = 1 Nov 00:30 in Madrid: a November piece
      { ...base, mediaType: 'REEL', externalId: `${tag}0002`, permalink: 'https://www.instagram.com/reel/DNov0000002/', likes: 50, views: 6000, postedAt: new Date('2026-10-31T23:30:00.000Z') },
      // A story of November, with real views
      { ...base, mediaType: 'STORY', externalId: `${tag}0003_555`, views: 800, postedAt: new Date('2026-11-10T18:00:00.000Z') },
      // A reel whose public play count is below its likes: no real views
      { ...base, mediaType: 'REEL', externalId: `${tag}0004`, permalink: 'https://www.instagram.com/reel/DNov0000004/', likes: 354, views: 37, postedAt: new Date('2026-11-15T12:00:00.000Z') },
      // Registered without a date
      { ...base, mediaType: 'POST', externalId: `${tag}0005`, permalink: 'https://www.instagram.com/p/DUndated005/', likes: 20, comments: 2, source: 'manual' },
    ],
  })
})

afterAll(async () => {
  await prisma.media.deleteMany({ where: { campaignId: { in: created.campaignIds } } })
  await prisma.campaign.deleteMany({ where: { id: { in: created.campaignIds } } })
  await prisma.influencer.deleteMany({ where: { id: { in: created.influencerIds } } })
  await prisma.setting.deleteMany({ where: { key: { in: created.settingKeys } } })
  await prisma.user.deleteMany({ where: { id: { in: created.userIds } } })
  vi.unstubAllGlobals()
})

describe('list_campaigns with brand', () => {
  type Listed = { status: string; brand?: { asked: string; matched: string[] }; note?: string; campaigns: { returned: number; total: number; truncated: boolean; truncation?: string; items: Array<{ id: string; brand: string | null }> } }

  it('finds the campaigns of a brand by part of its name, case and accents ignored, and says which brands matched', async () => {
    const out = (await run('list_campaigns', { brand: 'VILEDA' })) as Listed
    expect(out.brand).toEqual({ asked: 'VILEDA', matched: ['Vileda España'] })
    expect(out.campaigns.items.map(c => c.id).sort()).toEqual([macros, micros].sort())
    expect(out.campaigns.items.every(c => c.brand === 'Vileda España')).toBe(true)
    expect(out.campaigns.total).toBe(2)
    expect(out.note).toBeUndefined()

    const accents = (await run('list_campaigns', { brand: 'vilëda españa' })) as Listed
    expect(accents.campaigns.items.map(c => c.id).sort()).toEqual([macros, micros].sort())

    const other = (await run('list_campaigns', { brand: 'dorco' })) as Listed
    expect(other.brand?.matched).toEqual(['DORCO'])
    expect(other.campaigns.items.map(c => c.id)).toEqual([dorco])
  })

  it('combines with status, and says when the brand exists but has no campaign in that status', async () => {
    const out = (await run('list_campaigns', { brand: 'vileda', status: 'ARCHIVED' })) as Listed
    expect(out.brand?.matched).toEqual(['Vileda España'])
    expect(out.campaigns).toMatchObject({ returned: 0, total: 0 })
    expect(out.status).toBe('ARCHIVED')
    expect(out.note).toBe('That brand has no campaign in status ARCHIVED.')
  })

  it('says when the brand exists but no campaign is linked to it', async () => {
    const out = (await run('list_campaigns', { brand: 'sin campañas' })) as Listed
    expect(out.brand?.matched).toHaveLength(1)
    expect(out.brand?.matched[0]).toMatch(/^Marca Sin Campañas /)
    expect(out.campaigns).toMatchObject({ returned: 0, total: 0, items: [] })
    expect(out.note).toBe('That brand has no campaigns.')
  })

  it('cuts by limit inside the brand and says how to see the rest', async () => {
    const out = (await run('list_campaigns', { brand: 'vileda', limit: 1 })) as Listed
    expect(out.campaigns).toMatchObject({ returned: 1, total: 2, truncated: true })
    expect(out.campaigns.truncation).toContain('Showing 1 of 2')
    expect(out.campaigns.truncation).toContain('brand')
    expect([macros, micros]).toContain(out.campaigns.items[0].id)
    expect(out.note).toBeUndefined()
  })

  it('says when no brand has that name, and never takes a brand from the other brand_* families of the settings table', async () => {
    const none = (await run('list_campaigns', { brand: 'marca que no existe' })) as Listed
    expect(none.brand).toEqual({ asked: 'marca que no existe', matched: [] })
    expect(none.note).toMatch(/No brand name contains that text/)
    expect(none.campaigns).toMatchObject({ returned: 0, total: 0, items: [] })

    // "Vileda falsa" lives in a brand_ig_* document: not a brand, so "falsa" matches nothing
    const fake = (await run('list_campaigns', { brand: 'falsa' })) as Listed
    expect(fake.brand?.matched).toEqual([])
    expect(JSON.stringify(fake)).not.toContain('NO-DEBE-SALIR')

    const direct = await campaignsOfBrand('ileda')
    expect(direct.brands).toEqual(['Vileda España'])
    expect(direct.campaignIds.sort()).toEqual([macros, micros].sort())
  })

  it('without brand lists every campaign, with its brand or null', async () => {
    const out = (await run('list_campaigns', { limit: 200 })) as Listed
    expect(out.brand).toBeUndefined()
    const byId = new Map(out.campaigns.items.map(c => [c.id, c.brand]))
    expect(byId.get(macros)).toBe('Vileda España')
    expect(byId.get(dorco)).toBe('DORCO')
    expect(byId.get(loose)).toBeNull()
  })
})

describe('get_campaign with byMonth', () => {
  type Month = {
    month: string; pieces: number; posts: number; stories: number; piecesDeletedByCreator: number; creatorsWithPieces: number
    views: number; interactions: number; piecesWithRealViews: number
    engagementRate: { percent: number | null; pieces: number; notPublishedBecause: string | null }
    internalEconomics?: { internal: boolean; emv: { estimate: boolean; extended: number; basic: number } }
  }
  type Answer = { totals: { pieces: number; views: number; interactions: number }; byMonth?: { timeZone: string; rule: string; months: Month[]; withoutDate: Omit<Month, 'month'> }; economicsIncluded: boolean; internalEconomics?: { emv: { extended: number } } }

  it('is absent by default', async () => {
    const out = (await run('get_campaign', { campaignId: macros })) as Answer
    expect(out.byMonth).toBeUndefined()
    expect(out.totals.pieces).toBe(5)
  })

  it('puts every piece in its Europe/Madrid month, with the rule of the campaign total for the engagement rate', async () => {
    const out = (await run('get_campaign', { campaignId: macros, byMonth: true })) as Answer
    expect(out.byMonth?.timeZone).toBe('Europe/Madrid')
    expect(out.byMonth?.months.map(m => m.month)).toEqual(['2026-10', '2026-11'])
    // The manual post without a date: in the total, in no month
    expect(out.byMonth?.withoutDate).toEqual({
      pieces: 1, posts: 1, stories: 0, piecesDeletedByCreator: 0, creatorsWithPieces: 1,
      views: 0, interactions: 22, piecesWithRealViews: 0,
      engagementRate: { percent: null, pieces: 0, notPublishedBecause: 'no_real_base' },
    })
    const [october, november] = out.byMonth!.months
    expect(october).toEqual({
      month: '2026-10', pieces: 1, posts: 1, stories: 0, piecesDeletedByCreator: 0, creatorsWithPieces: 1,
      views: 4000, interactions: 110, piecesWithRealViews: 1,
      engagementRate: { percent: null, pieces: 1, notPublishedBecause: 'insufficient_sample' },
    })
    // The reel of 31 Oct 23:30 UTC, the story and the reel without real views
    expect(november).toEqual({
      month: '2026-11', pieces: 3, posts: 2, stories: 1, piecesDeletedByCreator: 0, creatorsWithPieces: 1,
      views: 6837, interactions: 404, piecesWithRealViews: 2,
      engagementRate: { percent: null, pieces: 2, notPublishedBecause: 'insufficient_sample' },
    })
    // Months plus the undated pieces add up to the campaign totals
    const w = out.byMonth!.withoutDate
    expect(october.pieces + november.pieces + w.pieces).toBe(out.totals.pieces)
    expect(october.views + november.views + w.views).toBe(out.totals.views)
    expect(october.interactions + november.interactions + w.interactions).toBe(out.totals.interactions)
    // No money key anywhere without the flag (keys, not text: ids and names are random)
    expect([...keysOf(out)].filter(k => MONEY_KEY.test(k))).toEqual([])
  })

  it('carries the EMV of each month only with includeEconomics, inside an internal block that adds up to the campaign EMV', async () => {
    const out = (await run('get_campaign', { campaignId: macros, byMonth: true, includeEconomics: true })) as Answer
    const months = out.byMonth!.months
    for (const m of months) {
      expect(m.internalEconomics).toMatchObject({ internal: true, emv: { estimate: true } })
      expect(m.internalEconomics!.emv.extended).toBeGreaterThanOrEqual(0)
    }
    const undated = out.byMonth!.withoutDate.internalEconomics!
    expect(undated).toMatchObject({ internal: true, emv: { estimate: true } })
    expect(undated.emv.extended).toBeGreaterThan(0)
    const sum = months.reduce((s, m) => s + m.internalEconomics!.emv.extended, 0) + undated.emv.extended
    expect(sum).toBeCloseTo(out.internalEconomics!.emv.extended, 1)
  })
})
