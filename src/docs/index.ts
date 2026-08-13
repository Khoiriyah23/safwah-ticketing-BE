import { Router } from 'express'
import type { RequestHandler } from 'express'
import rateLimit from 'express-rate-limit'
import swaggerUi from 'swagger-ui-express'

import { env, isDevelopment } from '../config/env'
import { docsAuth } from '../middleware/docsAuth.middleware'
import { openapiSpec } from './openapi'

// swagger-ui-dist ships more than the docs page actually loads — its own
// petstore-pointed index.html, a README, a LICENSE, an OAuth redirect shim.
// Because this router sits at the ROOT of the domain rather than under
// /api-docs, we only let through the files the page really requests, so
// nothing stray is reachable at e.g. https://api.example.com/index.html.
//
// Matched by pattern rather than a hardcoded list, so a swagger-ui version
// bump that renames or adds a bundle doesn't silently break the page.
const SWAGGER_ASSET_PATH = /^\/(?:swagger-ui[\w.-]*\.(?:css|js|map)|favicon-\d+x\d+\.png)$/

const uiOptions: swaggerUi.SwaggerUiOptions = {
  customSiteTitle: 'Safwah Ticketing API',
  // The default Swagger topbar only holds the spec-URL explorer, which is
  // switched off here — hiding it gives the description room to breathe.
  customCss: `
    .swagger-ui .topbar { display: none }
    .swagger-ui .info { margin: 32px 0 }
    .swagger-ui .info .title small.version-stamp { background-color: #1f6feb }
    .swagger-ui .scheme-container { box-shadow: none; border-bottom: 1px solid #e3e3e3 }
  `,
  swaggerOptions: {
    // Keeps the bearer token across page reloads — without this you have to
    // re-paste it after every refresh, which makes the page tedious to use.
    persistAuthorization: true,
    displayRequestDuration: true,
    docExpansion: 'none', // land on a scannable list of tags, not a wall of expanded endpoints
    filter: true, // search box above the tag list
    defaultModelsExpandDepth: 1,
    // Deliberately NO tagsSorter: the tag order declared in the spec follows
    // the order you actually meet the API (sign up → create an event → sell →
    // scan tickets), with admin-only routes last. Sorting alphabetically would
    // put Admin first and scramble that.
  },
}

// The reference sits on an unauthenticated edge of the app, so the Basic
// credentials are worth protecting from brute force. skipSuccessfulRequests
// means only REJECTED attempts count towards the budget: a browser that gets
// one 401, prompts, and then succeeds spends a single unit, while an attacker
// grinding passwords burns through it in seconds.
const docsLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many failed attempts. Please try again later.',
  },
})

const docsRouter = Router()

// `gate` guards the page, its assets and the raw document alike. It is
// attached per-route rather than with router.use() on purpose: this router is
// mounted at '/', so a router-wide gate would also challenge every unmatched
// path — /api/typo would answer 401 instead of the 404 it owes.
const mountDocs = (gate: RequestHandler[]): void => {
  // The raw document, for codegen clients (openapi-generator, orval, Kiota…)
  // and for anyone who'd rather read JSON than click through the UI.
  docsRouter.get('/openapi.json', ...gate, (_req, res) => {
    res.json(openapiSpec)
  })

  // serveFiles() scopes the generated swagger-ui-init.js to this document,
  // rather than the module-level global that the bare `serve` export uses.
  docsRouter.get(SWAGGER_ASSET_PATH, ...gate, ...swaggerUi.serveFiles(openapiSpec, uiOptions))

  // The docs page itself, on the bare root path. Registered with .get('/') and
  // not .use() on purpose: swaggerUi.setup() answers whatever path it is handed,
  // so mounting it any wider would swallow unknown routes that should 404.
  docsRouter.get('/', ...gate, swaggerUi.setup(openapiSpec, uiOptions))
}

if (isDevelopment) {
  // Open on a developer's own machine — this is what the Docker dev and
  // preview stacks run, and a Basic prompt in front of a localhost page buys
  // nothing. The branch is NODE_ENV-driven, so production, which sets
  // NODE_ENV=production, can never take it.
  mountDocs([])
} else if (!env.docsUser || !env.docsPassword) {
  // Fail closed. If either credential is missing the reference is never
  // mounted, so every path above falls through to the 404 handler — a
  // forgotten environment variable can silence the docs but never publish them.
  console.warn(
    'DOCS_USER/DOCS_PASSWORD are not set — the API reference at GET / is disabled. ' +
      'Set both to enable it.'
  )
} else {
  // The limiter is listed first so it sees, and counts, the 401s the gate
  // produces. One shared instance means a failed attempt on any docs path
  // draws down the same budget.
  mountDocs([docsLimiter, docsAuth({ user: env.docsUser, password: env.docsPassword })])
}

export default docsRouter
