import path from 'path'
import { readFileSync } from 'fs'
import satori from 'satori'
import { Resvg } from '@resvg/resvg-js'
import { LOGO_SVG } from '../assets/logoSvg'
import { uploadTicketQr } from './upload.service'

/**
 * Renders the branded Safwah ticket (same design as the on-screen ticket)
 * to a PNG, hosts it on Cloudinary, and returns the https URL for use in
 * emails. Callers should treat any failure as "fall back to the plain QR
 * block" so a rendering problem never blocks a buyer's ticket.
 */

// Brand colours: keep in sync with the frontend design tokens.
const C = {
  ink: '#151F61',
  purple: '#7444D9',
  sage: '#2D9C8A',
  white: '#ffffff',
  border: '#e5e2da',
  muted: '#6b6b76',
  paper: '#f4f3ee',
}

const WIDTH = 456
const BANNER_H = 176
const SCALE = 2

export interface TicketImageInput {
  ticketCode: string
  qrCodeUrl?: string | null
  eventSnapshot: {
    title: string
    startDate: Date | string
    venueName?: string | null
    city?: string | null
    coverImage?: string | null
  }
  tierSnapshot: { name: string; groupSize?: number }
  buyerSnapshot: { fullName: string }
}

type FontEntry = { name: string; data: Buffer; weight: 400 | 600; style: 'normal' }
let fontCache: FontEntry[] | null = null

const loadFonts = (): FontEntry[] => {
  if (fontCache) return fontCache
  const dir = path.join(path.dirname(require.resolve('@fontsource/geist/package.json')), 'files')
  fontCache = [
    { name: 'Geist', data: readFileSync(path.join(dir, 'geist-latin-400-normal.woff')), weight: 400, style: 'normal' },
    { name: 'Geist', data: readFileSync(path.join(dir, 'geist-latin-600-normal.woff')), weight: 600, style: 'normal' },
  ]
  return fontCache
}

const svgToDataUri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`

const logoSize = (() => {
  const m = LOGO_SVG.match(/viewBox="[\d.\-]+[ ,]+[\d.\-]+[ ,]+([\d.]+)[ ,]+([\d.]+)"/)
  const ratio = m ? Number(m[1]) / Number(m[2]) : 3.3
  const height = 24
  return { height, width: Math.round(height * ratio) }
})()

// Cloudinary covers are resized and forced to JPEG (satori can't read WebP).
const coverToDataUri = async (url: string): Promise<string | null> => {
  try {
    const sized = url.includes('/upload/')
      ? url.replace('/upload/', `/upload/f_jpg,c_fill,w_${WIDTH * SCALE},h_${BANNER_H * SCALE},q_80/`)
      : url
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    const res = await fetch(sized, { signal: controller.signal })
    clearTimeout(timer)
    if (!res.ok) return null
    const type = res.headers.get('content-type') || 'image/jpeg'
    if (!/image\/(jpeg|png|gif)/.test(type)) return null
    const buf = Buffer.from(await res.arrayBuffer())
    return `data:${type};base64,${buf.toString('base64')}`
  } catch {
    return null
  }
}

const formatDate = (value: Date | string): string => {
  const parts = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Africa/Lagos',
  }).formatToParts(new Date(value))
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('weekday')} · ${get('day')} ${get('month')} ${get('year')} · ${get('hour')}:${get('minute')} ${get('dayPeriod')}`.toUpperCase()
}

type Node = { type: string; props: Record<string, unknown> }
const el = (
  type: string,
  style: Record<string, unknown>,
  children?: unknown,
  extra: Record<string, unknown> = {},
): Node => ({ type, props: { style: { display: 'flex', ...style }, children, ...extra } })

const kids = (...nodes: Array<Node | null | false>) => nodes.filter(Boolean)

const infoCell = (label: string, value: string): Node =>
  el('div', { flexDirection: 'column', width: '50%' }, kids(
    el('div', { fontSize: 12, color: C.muted }, label),
    el('div', { fontSize: 14, fontWeight: 600, color: C.ink, marginTop: 2 }, value),
  ))

const ticketTypeLabel = (t: TicketImageInput): string => {
  const size = t.tierSnapshot.groupSize ?? 1
  return size > 1 ? `${t.tierSnapshot.name} · Group of ${size}` : t.tierSnapshot.name
}

const buildTree = (t: TicketImageInput, cover: string | null): Node => {
  const ev = t.eventSnapshot
  const place = [ev.venueName, ev.city].filter(Boolean).join(', ')
  const accent = `linear-gradient(to right, ${C.purple}, ${C.sage}, ${C.purple})`
  const titleSize = ev.title.length > 36 ? 22 : 28

  const banner = el('div', { position: 'relative', width: '100%', height: BANNER_H, backgroundColor: C.ink }, kids(
    cover
      ? el('img', { position: 'absolute', top: 0, left: 0, opacity: 0.8 }, undefined, {
          src: cover, width: WIDTH, height: BANNER_H,
        })
      : el('div', {
          position: 'absolute', top: 0, left: 0, width: WIDTH, height: BANNER_H,
          backgroundImage: `linear-gradient(135deg, ${C.purple}, ${C.ink})`,
        }),
    el('div', { position: 'absolute', top: 0, left: 0, width: WIDTH, height: BANNER_H, backgroundColor: 'rgba(21,31,97,0.25)' }),
    el('div', {
      position: 'absolute', bottom: 0, left: 0, width: WIDTH, height: 80,
      backgroundImage: `linear-gradient(to top, ${C.ink}, rgba(21,31,97,0))`,
    }),
    el('div', {
      position: 'absolute', top: 20, left: 20, right: 20, justifyContent: 'space-between', alignItems: 'flex-start',
    }, kids(
      el('div', { backgroundColor: C.white, borderRadius: 999, padding: '7px 12px', alignItems: 'center' },
        el('img', {}, undefined, { src: svgToDataUri(LOGO_SVG), width: logoSize.width, height: logoSize.height })),
      el('div', {
        backgroundColor: C.white, borderRadius: 999, padding: '7px 12px',
        fontSize: 12, fontWeight: 600, color: C.ink,
      }, t.tierSnapshot.name),
    )),
  ))

  const titleBand = el('div', { flexDirection: 'column', width: '100%', backgroundColor: C.ink, padding: '4px 24px 28px' }, kids(
    el('div', { fontSize: titleSize, fontWeight: 600, color: C.white, lineHeight: 1.15 }, ev.title),
    el('div', { fontSize: 14, fontWeight: 600, color: C.white, marginTop: 12 }, formatDate(ev.startDate)),
    place ? el('div', { fontSize: 14, color: 'rgba(255,255,255,0.75)', marginTop: 2 }, place) : false,
  ))

  const perforation = el('div', { position: 'relative', width: '100%', height: 24, backgroundColor: C.white }, kids(
    el('div', { position: 'absolute', left: -12, top: 0, width: 24, height: 24, borderRadius: 12, backgroundColor: C.paper }),
    el('div', { position: 'absolute', right: -12, top: 0, width: 24, height: 24, borderRadius: 12, backgroundColor: C.paper }),
    el('div', { position: 'absolute', left: 20, right: 20, top: 11, borderTop: `2px dashed ${C.border}` }),
  ))

  const stub = el('div', {
    flexDirection: 'column', alignItems: 'center', width: '100%', backgroundColor: C.white, padding: '12px 24px 20px',
  }, kids(
    t.qrCodeUrl
      ? el('div', { border: `1px solid ${C.border}`, borderRadius: 16, padding: 12, backgroundColor: C.white },
          el('img', {}, undefined, { src: t.qrCodeUrl, width: 196, height: 196 }))
      : false,
    el('div', { fontSize: 11, color: C.muted, marginTop: 12 }, t.ticketCode),
    el('div', { width: '100%', marginTop: 18, paddingTop: 16, borderTop: `1px solid ${C.border}` }, kids(
      infoCell('Attendee', t.buyerSnapshot.fullName),
      infoCell('Ticket type', ticketTypeLabel(t)),
    )),
    el('div', { fontSize: 12, color: C.muted, marginTop: 18 }, 'safwahtickets.com'),
  ))

  return el('div', {
    flexDirection: 'column', width: WIDTH, borderRadius: 24, overflow: 'hidden', backgroundColor: C.white, fontFamily: 'Geist',
  }, kids(
    el('div', { width: '100%', height: 6, backgroundImage: accent }),
    banner,
    titleBand,
    perforation,
    stub,
    el('div', { width: '100%', height: 6, backgroundImage: accent }),
  ))
}

/** Renders the ticket to a PNG buffer (no upload). */
export const renderTicketPng = async (ticket: TicketImageInput): Promise<Buffer> => {
  const cover = ticket.eventSnapshot.coverImage ? await coverToDataUri(ticket.eventSnapshot.coverImage) : null
  const svg = await satori(buildTree(ticket, cover) as unknown as Parameters<typeof satori>[0], {
    width: WIDTH,
    fonts: loadFonts(),
  })
  return new Resvg(svg, { fitTo: { mode: 'width', value: WIDTH * SCALE } }).render().asPng()
}

/** Renders, hosts on Cloudinary, returns the https URL. */
export const renderTicketImage = async (ticket: TicketImageInput): Promise<string> => {
  const png = await renderTicketPng(ticket)
  const dataUrl = `data:image/png;base64,${png.toString('base64')}`
  // Reuses the QR uploader; the "-card" suffix keeps it from overwriting the QR itself.
  return uploadTicketQr(`${ticket.ticketCode}-card`, dataUrl)
}
