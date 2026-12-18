import { createPublicKey, type JsonWebKey } from 'crypto'
import jwt from 'jsonwebtoken'

/**
 * Who is calling, when the caller is another project of the agency on Vercel.
 *
 * Vercel signs a short-lived token for every function (header
 * `x-vercel-oidc-token` on their side). Checking its signature against the
 * public keys of the team replaces a shared secret: there is nothing to store,
 * copy or rotate on either side.
 *
 * Deny by default: any missing piece, unknown project or network failure → null.
 */
const TEAM = 'davids-projects-cc824f45'
const ISSUER = `https://oidc.vercel.com/${TEAM}`
const AUDIENCE = `https://vercel.com/${TEAM}`
const KEYS_TTL_MS = 60 * 60 * 1000
const KEYS_RETRY_MS = 60 * 1000

type Key = JsonWebKey & { kid?: string }
let keys: { at: number; list: Key[] } = { at: 0, list: [] }

async function keyFor(kid: string): Promise<Key | null> {
  const known = keys.list.find(k => k.kid === kid)
  const age = Date.now() - keys.at
  if (known && age < KEYS_TTL_MS) return known
  // An unknown kid may be a new key, but it can also be junk: one refresh a minute at most.
  if (age > KEYS_RETRY_MS) {
    keys = { ...keys, at: Date.now() }
    const res = await fetch(`${ISSUER}/.well-known/jwks`, { cache: 'no-store', signal: AbortSignal.timeout(5000) })
    if (res.ok) {
      const body = (await res.json()) as { keys?: Key[] }
      if (Array.isArray(body.keys)) keys = { at: Date.now(), list: body.keys }
    }
  }
  return keys.list.find(k => k.kid === kid) ?? null
}

/** True when `token` was issued by Vercel to one of `projects` (preview or production, never local development). */
export async function isVercelProject(token: string | null, projects: string[]): Promise<boolean> {
  if (!token || token.length > 4000) return false
  try {
    const kid = jwt.decode(token, { complete: true })?.header.kid
    const key = kid ? await keyFor(kid) : null
    if (!key) return false
    const claims = jwt.verify(token, createPublicKey({ key, format: 'jwk' }), {
      algorithms: ['RS256'],
      issuer: ISSUER,
      audience: AUDIENCE,
    }) as jwt.JwtPayload
    return projects.some(p => ['production', 'preview'].some(env => claims.sub === `owner:${TEAM}:project:${p}:environment:${env}`))
  } catch {
    return false
  }
}
