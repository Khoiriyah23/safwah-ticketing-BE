import type { NextFunction, Request, Response } from 'express'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { submitRsvp } = await import('../src/controllers/wedding.controller')
const { default: WeddingRsvp } = await import('../src/models/WeddingRsvp')
const { default: WeddingSite } = await import('../src/models/WeddingSite')

let mongo: MongoMemoryServer
const siteId = new mongoose.Types.ObjectId()

beforeAll(async () => {
  mongo = await MongoMemoryServer.create()
  await mongoose.connect(mongo.getUri())
  // The database decides what counts as a repeat, so its index must exist.
  await WeddingRsvp.init()
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongo.stop()
})

beforeEach(async () => {
  await WeddingRsvp.deleteMany({})
  vi.spyOn(WeddingSite, 'findById').mockResolvedValue({
    _id: siteId,
    status: 'published',
    publishedContent: { rsvpEnabled: true },
  } as never)
})

/** Sends a reply through the real handler and returns the status it answered. */
async function send(guestName: string, submissionId = 'key-from-the-page', guests = 1) {
  let status = 0
  const res = {
    status(code: number) {
      status = code
      return this
    },
    json() {
      return this
    },
  } as unknown as Response
  const next = vi.fn()
  await submitRsvp(
    { params: { siteId: String(siteId) }, body: { guestName, submissionId, guests, attending: 'yes' } } as unknown as Request<{ siteId: string }>,
    res,
    next as unknown as NextFunction
  )
  expect(next).not.toHaveBeenCalled()
  return status
}

const saved = async () => (await WeddingRsvp.find().sort({ guestName: 1 })).map((r) => r.guestName)

describe('replying to a wedding', () => {
  it('counts a double tap once', async () => {
    expect(await send('Aisha Bello')).toBe(201)
    expect(await send('  aisha   bello ')).toBe(200)
    expect(await saved()).toEqual(['Aisha Bello'])
  })

  it('keeps a second person who arrives with the first person\'s key', async () => {
    expect(await send('Aisha Bello')).toBe(201)
    expect(await send('Yusuf Ade', undefined, 3)).toBe(201)
    expect(await saved()).toEqual(['Aisha Bello', 'Yusuf Ade'])
    expect((await WeddingRsvp.findOne({ guestName: 'Yusuf Ade' }))?.guests).toBe(3)
  })

  it('counts the second person\'s own double tap once', async () => {
    await send('Aisha Bello')
    await Promise.all([send('Yusuf Ade'), send('Yusuf Ade')])
    expect(await send('Yusuf Ade')).toBe(200)
    expect(await saved()).toEqual(['Aisha Bello', 'Yusuf Ade'])
  })

  it('counts two taps landing together once', async () => {
    await Promise.all([send('Aisha Bello'), send('Aisha Bello')])
    expect(await saved()).toEqual(['Aisha Bello'])
  })

  it('still accepts replies that carry no key', async () => {
    await send('Aisha Bello', '')
    await send('Yusuf Ade', '')
    expect(await saved()).toEqual(['Aisha Bello', 'Yusuf Ade'])
  })
})
