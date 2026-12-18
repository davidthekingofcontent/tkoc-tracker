import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { isVercelProject } from '@/lib/vercel-oidc'

/**
 * GET /api/equipo/publicaciones — what the creators of the campaigns have
 * published in the last 95 days, for the internal page of the team
 * (thekingofcontent.agency/equipo, «Recién salido del horno»).
 *
 * Read only, server to server: only the functions of the agency's website can
 * call it, with the token Vercel signs for them (no shared secret).
 *
 * Only what anyone can already see on the network: link, date, caption and
 * handle. Never metrics, fees, EMV, e-mails or notes. Stories are left out
 * (their link dies after 24 h) and so is anything the creator deleted.
 */
export const dynamic = 'force-dynamic'

const DAYS = 95
const MAX_ROWS = 3000
const CAPTION_CHARS = 400
const NETWORK = { INSTAGRAM: 'Instagram', TIKTOK: 'TikTok', YOUTUBE: 'YouTube' } as const

export async function GET(request: NextRequest) {
  const noStore = { 'Cache-Control': 'private, no-store' }
  const token = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? null
  if (!(await isVercelProject(token, ['tkoc-web']))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: noStore })
  }
  try {
    const [rows, settings] = await Promise.all([
      prisma.media.findMany({
        where: {
          campaignId: { not: null },
          isDeleted: false,
          mediaType: { not: 'STORY' },
          permalink: { not: null },
          postedAt: { gte: new Date(Date.now() - DAYS * 24 * 60 * 60 * 1000), lte: new Date() },
        },
        select: {
          id: true, platform: true, mediaType: true, permalink: true, caption: true, postedAt: true,
          influencer: { select: { id: true, username: true, followers: true } },
          campaign: { select: { id: true, name: true, type: true, country: true } },
        },
        orderBy: [{ postedAt: 'desc' }, { id: 'asc' }],
        take: MAX_ROWS + 1,
      }),
      prisma.setting.findMany({
        where: { OR: [{ key: { startsWith: 'campaign_brand_' } }, { key: { startsWith: 'brand_' } }] },
        select: { key: true, value: true },
      }),
    ])

    const valueOf = new Map(settings.map(s => [s.key, s.value]))
    const brandName = (campaignId: string): string | null => {
      const raw = valueOf.get(valueOf.get(`campaign_brand_${campaignId}`) ?? '')
      if (!raw) return null
      try {
        const name = (JSON.parse(raw) as { name?: unknown }).name
        return typeof name === 'string' && name.trim() ? name.trim() : null
      } catch {
        return null
      }
    }

    return NextResponse.json({
      cortada: rows.length > MAX_ROWS,
      publicaciones: rows.slice(0, MAX_ROWS).flatMap(m => m.campaign && m.postedAt ? [{
        id: m.id,
        red: NETWORK[m.platform],
        video: m.mediaType === 'REEL' || m.mediaType === 'VIDEO' || m.mediaType === 'SHORT',
        url: m.permalink,
        fecha: m.postedAt.getTime(),
        texto: (m.caption ?? '').slice(0, CAPTION_CHARS),
        creadora: { id: m.influencer.id, usuario: m.influencer.username, seguidores: m.influencer.followers },
        campana: { id: m.campaign.id, nombre: m.campaign.name, tipo: m.campaign.type, pais: m.campaign.country, marca: brandName(m.campaign.id) },
      }] : []),
    }, { headers: noStore })
  } catch (err) {
    console.error('[equipo/publicaciones]', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Internal error' }, { status: 500, headers: noStore })
  }
}
