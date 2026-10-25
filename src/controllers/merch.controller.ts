import type { RequestHandler } from 'express'
import MerchItem from '../models/MerchItem'
import Event from '../models/Event'
import OrganizerProfile from '../models/OrganizerProfile'

interface MerchItemBody {
  name?: string
  description?: string
  images?: string[]
  price?: number
  variants?: { label: string; stock: number; size?: string; color?: string }[]
  colors?: { name: string; hex: string }[]
  stock?: number
  events?: string[]
  isActive?: boolean
}

// @route   POST /api/merch
// @desc    Create a merch item for the organizer's shop
export const createMerchItem: RequestHandler<unknown, unknown, MerchItemBody> = async (
  req,
  res,
  next
) => {
  try {
    const { name, description, images, price, variants, colors, stock, events } = req.body
    if (!name || price === undefined || price === null) {
      return res.status(400).json({ success: false, message: 'Name and price are required' })
    }
    if (price < 0) {
      return res.status(400).json({ success: false, message: 'Price cannot be negative' })
    }

    const profile = await OrganizerProfile.findOne({ user: req.user!._id })
    if (!profile) {
      return res.status(400).json({ success: false, message: 'Organizer profile not found' })
    }

    if (events?.length) {
      const ownedCount = await Event.countDocuments({
        _id: { $in: events },
        organizer: req.user!._id,
      })
      if (ownedCount !== events.length) {
        return res.status(403).json({
          success: false,
          message: 'One or more events do not belong to you',
        })
      }
    }

    const item = await MerchItem.create({
      organizer: req.user!._id,
      organizerProfile: profile._id,
      name,
      description,
      images: images || [],
      price,
      variants: variants || [],
      colors: colors || [],
      stock: stock || 0,
      events: events || [],
    })

    return res.status(201).json({ success: true, item })
  } catch (err) {
    next(err)
  }
}

// @route   GET /api/merch
// @desc    List the organizer's own merch items (optionally filter by event)
export const listMerchItems: RequestHandler<unknown, unknown, unknown, { eventId?: string }> = async (
  req,
  res,
  next
) => {
  try {
    const filter: Record<string, unknown> = { organizer: req.user!._id }
    if (req.query.eventId) filter.events = req.query.eventId

    const items = await MerchItem.find(filter).sort({ createdAt: -1 })
    return res.status(200).json({ success: true, items })
  } catch (err) {
    next(err)
  }
}

// @route   PATCH /api/merch/:itemId
// @desc    Edit a merch item the organizer owns
export const updateMerchItem: RequestHandler<{ itemId: string }, unknown, MerchItemBody> = async (
  req,
  res,
  next
) => {
  try {
    const item = await MerchItem.findById(req.params.itemId)
    if (!item) {
      return res.status(404).json({ success: false, message: 'Product not found' })
    }
    if (item.organizer.toString() !== req.user!._id.toString()) {
      return res.status(403).json({ success: false, message: 'You do not own this item' })
    }

    const { name, description, images, price, variants, colors, stock, events, isActive } = req.body

    if (price !== undefined) {
      if (price < 0) {
        return res.status(400).json({ success: false, message: 'Price cannot be negative' })
      }
      item.price = price
    }
    if (events?.length) {
      const ownedCount = await Event.countDocuments({
        _id: { $in: events },
        organizer: req.user!._id,
      })
      if (ownedCount !== events.length) {
        return res.status(403).json({
          success: false,
          message: 'One or more events do not belong to you',
        })
      }
    }

    if (name !== undefined) item.name = name
    if (description !== undefined) item.description = description
    if (images !== undefined) item.images = images
    if (stock !== undefined) item.stock = stock
    if (events !== undefined) item.events = events as never
    if (isActive !== undefined) item.isActive = isActive
    if (variants !== undefined) {
      item.variants = variants.map((v) => {
        const existing = item.variants.find((ev) => ev.label === v.label)
        return {
          label: v.label,
          size: v.size,
          color: v.color,
          stock: v.stock,
          heldCount: existing?.heldCount ?? 0,
        }
      })
    }
    if (colors !== undefined) item.colors = colors

    await item.save()
    return res.status(200).json({ success: true, item })
  } catch (err) {
    next(err)
  }
}

// @route   GET /api/merch/event/:eventId
// @desc    Public (logged-in) — list active merch items available for a
//          specific event, for the buyer-facing shop page.
export const listMerchForEvent: RequestHandler<{ eventId: string }> = async (req, res, next) => {
  try {
    const { eventId } = req.params

    // Support both a raw MongoDB ObjectId and the URL-friendly slug used in
    // event links — same resolution as getEventById in event.controller.ts.
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(eventId)
    const event = await (isObjectId ? Event.findById(eventId) : Event.findOne({ slug: eventId }))

    if (!event || !event.merchEnabled) {
      return res.status(404).json({ success: false, message: 'The shop is not available for this event' })
    }

    const items = await MerchItem.find({
      isActive: true,
      $or: [{ events: event._id }, { events: { $size: 0 } }],
      organizer: event.organizer,
    }).sort({ createdAt: -1 })

    res.status(200).json({
      success: true,
      items,
      fulfillmentMode: event.merchFulfillmentMode,
      eventId: event._id,
    })
  } catch (err) {
    next(err)
  }
}

// @route   DELETE /api/merch/:itemId
// @desc    Retire a merch item (soft delete — keeps history for past orders)
export const deleteMerchItem: RequestHandler<{ itemId: string }> = async (req, res, next) => {
  try {
    const item = await MerchItem.findById(req.params.itemId)
    if (!item) {
      return res.status(404).json({ success: false, message: 'Product not found' })
    }
    if (item.organizer.toString() !== req.user!._id.toString()) {
      return res.status(403).json({ success: false, message: 'You do not own this item' })
    }

    item.isActive = false
    await item.save()
    return res.status(200).json({ success: true, message: 'Product retired' })
  } catch (err) {
    next(err)
  }
}