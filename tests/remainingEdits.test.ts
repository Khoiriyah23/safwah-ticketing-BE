import type { NextFunction, Request, Response } from 'express'
import mongoose from 'mongoose'
import { describe, expect, it, vi } from 'vitest'

const { switchTemplate } = await import('../src/controllers/wedding.controller')
const { default: WeddingSite } = await import('../src/models/WeddingSite')
const { getTemplate, listTemplates } = await import('../src/templates/registry')
const { schemaToZod } = await import('../src/templates/schemaToZod')
const { defaultContent } = await import('../src/templates/types')

/** Moves a site between designs through the real handler. */
async function change(from: string, to: string, typed: Record<string, unknown>) {
  const user = new mongoose.Types.ObjectId()
  const site = {
    user,
    templateId: from,
    templateVersion: 1,
    draftContent: { ...defaultContent(getTemplate(from)!), ...typed },
    save: vi.fn().mockResolvedValue(undefined),
  }
  vi.spyOn(WeddingSite, 'findById').mockResolvedValue(site as never)
  const res = { status: () => res, json: () => res } as unknown as Response
  const next = vi.fn()
  await switchTemplate(
    {
      params: { siteId: String(new mongoose.Types.ObjectId()) },
      body: { templateId: to },
      user: { _id: user, role: 'user' },
    } as unknown as Request<{ siteId: string }>,
    res,
    next as unknown as NextFunction
  )
  expect(next).not.toHaveBeenCalled()
  expect(site.save).toHaveBeenCalled()
  return site.draftContent as Record<string, unknown>
}

describe('changing the design', () => {
  it("wears the new design's own colours when the couple chose none", async () => {
    const after = await change('aurora', 'aso-oke', { partner1: 'Yusuf', letter1: 'To my forever.' })
    expect(after).toMatchObject({ accent: '#FFB3BD', background: '#7A1030' })
    expect(after).toMatchObject({ partner1: 'Yusuf', letter1: 'To my forever.' })
  })

  it('keeps a colour the couple did choose', async () => {
    const after = await change('aurora', 'aso-oke', { accent: '#2FA37C' })
    expect(after).toMatchObject({ accent: '#2FA37C', background: '#7A1030' })
  })
})

describe('the fields a couple fills in', () => {
  it.each(listTemplates().map((t) => t.id))('asks each question once on %s', (id) => {
    const keys = getTemplate(id)!.fields.map((f) => f.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('takes a map link only when it is a web address', () => {
    const draft = schemaToZod(getTemplate('aurora')!, 'draft')
    expect(draft.safeParse({ mapUrl: 'https://maps.app.goo.gl/abc123' }).success).toBe(true)
    expect(draft.safeParse({ mapUrl: 'javascript:alert(1)' }).success).toBe(false)
    expect(draft.safeParse({ mapUrl: '' }).success).toBe(true)
  })
})
