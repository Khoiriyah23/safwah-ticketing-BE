import { env } from '../config/env'

/**
 * Clears one invitation from Cloudflare's edge, so a couple who fixes a typo
 * and republishes sees the change immediately rather than when the TTL runs
 * out.
 *
 * Never throws, and never reports failure upward. By the time this runs the
 * couple has already published successfully; a failed purge means guests see
 * the previous version for a few more minutes, which is not a reason to tell
 * someone their publish failed.
 */
export const purgeWeddingPage = async (slug: string | null): Promise<void> => {
  if (!slug || !env.cloudflareZoneId || !env.cloudflareApiToken) return

  const url = `https://${slug}.${env.weddingRootDomain}/`

  try {
    const res = await fetch(
      `https://api.cloudflare.com/client/v4/zones/${env.cloudflareZoneId}/purge_cache`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.cloudflareApiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ files: [url] }),
        signal: AbortSignal.timeout(5000),
      }
    )

    if (!res.ok) {
      console.warn(`[wedding] cache purge for ${slug} returned ${res.status}`)
    }
  } catch (error) {
    console.warn(`[wedding] cache purge for ${slug} failed`, error)
  }
}