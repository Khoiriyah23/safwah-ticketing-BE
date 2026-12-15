/**
 * Serves a couple's invitation at {slug}.safwahtickets.com.
 *
 * The page itself was rendered once, when the couple published, and is stored
 * on their site record. This Worker does no rendering: it maps a hostname to
 * a slug, fetches those bytes from the API, and caches them at the edge.
 *
 * The route pattern *.safwahtickets.com/* necessarily also matches api, www
 * and anything else. Those must never be proxied through here — a Worker in
 * front of ticket sales is a new single point of failure for a feature that
 * has nothing to do with weddings. Two defences, deliberately both:
 *   1. Routes for api/www/the apex are set to "None" in the dashboard, so
 *      this Worker is not invoked for them at all.
 *   2. RESERVED below, in case someone adds a subdomain and forgets step 1.
 */

const RESERVED = new Set([
  'www',
  'api',
  'server',
  'admin',
  'app',
  'mail',
  'smtp',
  'imap',
  'cdn',
  'static',
  'assets',
  'dev',
  'staging',
  'test',
  'preview',
  'dashboard',
  'blog',
  'docs',
  'status',
])

const notFound = (message) =>
  new Response(message, {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  })

export default {
  async fetch(request, env, ctx) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } })
    }

    const url = new URL(request.url)
    const root = env.ROOT_DOMAIN

    if (url.hostname === root || !url.hostname.endsWith(`.${root}`)) {
      return notFound('No wedding site at that link')
    }

    const slug = url.hostname.slice(0, -(root.length + 1)).toLowerCase()

    // One label only: a.b.safwahtickets.com is not a couple's link.
    if (!slug || slug.includes('.') || RESERVED.has(slug)) {
      return notFound('No wedding site at that link')
    }

    // Keyed on the bare origin, so every path under a couple's domain gets
    // their one page and the cache holds a single entry per invitation.
    const cacheKey = new Request(`https://${url.hostname}/`, { method: 'GET' })
    const cache = caches.default

    const cached = await cache.match(cacheKey)
    if (cached) return cached

    let upstream
    try {
      upstream = await fetch(
        `${env.API_BASE}/api/weddings/page/${encodeURIComponent(slug)}`,
        { headers: { accept: 'text/html' }, signal: AbortSignal.timeout(8000) },
      )
    } catch {
      // The origin is down or slow. Say so honestly rather than claiming the
      // invitation does not exist — a couple's guests should not be told
      // their wedding page is gone because a VPS hiccuped.
      return new Response('This page is taking too long to load. Please try again.', {
        status: 503,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
      })
    }

    if (!upstream.ok) {
      // A 404 is cached briefly: a slug being typed at random should not
      // reach the origin on every attempt.
      return new Response('No wedding site at that link', {
        status: upstream.status,
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'public, max-age=30',
        },
      })
    }

    const response = new Response(upstream.body, upstream)
    response.headers.set('x-safwah-slug', slug)

    ctx.waitUntil(cache.put(cacheKey, response.clone()))
    return response
  },
}