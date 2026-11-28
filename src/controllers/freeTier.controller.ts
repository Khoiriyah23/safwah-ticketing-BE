import type { RequestHandler } from 'express'
import { getPlatformSettings } from '../models/PlatformSettings'
import { getFreeTierStatus } from '../services/freeTier.service'

// @route   GET /api/organizers/free-tier
// @desc    The logged-in organizer's free-tier standing (used by the dashboard
//          to show "Publish free" and how many free events remain).
export const getMyFreeTier: RequestHandler = async (req, res, next) => {
  try {
    const freeTier = await getFreeTierStatus(req.user!._id)
    res.status(200).json({ success: true, freeTier })
  } catch (error) {
    next(error)
  }
}

// @route   GET /api/admin/free-tier-settings
// @desc    Current free-tier settings (admin).
export const getFreeTierSettings: RequestHandler = async (_req, res, next) => {
  try {
    const settings = await getPlatformSettings()
    res.status(200).json({
      success: true,
      settings: {
        freeTierEnabled: settings.freeTierEnabled,
        freeEventsPerOrganizer: settings.freeEventsPerOrganizer,
        freeGuestsPerEvent: settings.freeGuestsPerEvent,
      onlineFreeEventsPerOrganizer: settings.onlineFreeEventsPerOrganizer,
      onlineFreeGuestsPerEvent: settings.onlineFreeGuestsPerEvent,
      },
    })
  } catch (error) {
    next(error)
  }
}

interface UpdateFreeTierBody {
  freeTierEnabled?: boolean
  freeEventsPerOrganizer?: number
  freeGuestsPerEvent?: number
  // null clears the override so online falls back to the numbers above.
  // undefined means "leave it unchanged".
  onlineFreeEventsPerOrganizer?: number | null
  onlineFreeGuestsPerEvent?: number | null
}

// @route   PATCH /api/admin/free-tier-settings
// @desc    Switch the free tier on/off and set its limits (admin). Takes effect
//          immediately for the next publish — no redeploy needed.
export const updateFreeTierSettings: RequestHandler<unknown, unknown, UpdateFreeTierBody> = async (
  req,
  res,
  next
) => {
  try {
    const {
      freeTierEnabled,
      freeEventsPerOrganizer,
      freeGuestsPerEvent,
      onlineFreeEventsPerOrganizer,
      onlineFreeGuestsPerEvent,
    } = req.body

    if (freeTierEnabled !== undefined && typeof freeTierEnabled !== 'boolean') {
      return res.status(400).json({ success: false, message: 'freeTierEnabled must be true or false' })
    }
    if (
      freeEventsPerOrganizer !== undefined &&
      (!Number.isInteger(freeEventsPerOrganizer) || freeEventsPerOrganizer < 0 || freeEventsPerOrganizer > 100)
    ) {
      return res
        .status(400)
        .json({ success: false, message: 'Free events per organizer must be a whole number from 0 to 100' })
    }
    if (
      freeGuestsPerEvent !== undefined &&
      (!Number.isInteger(freeGuestsPerEvent) || freeGuestsPerEvent < 0 || freeGuestsPerEvent > 5000)
    ) {
      return res
        .status(400)
        .json({ success: false, message: 'Free guests per event must be a whole number from 0 to 5000' })
    }

    const settings = await getPlatformSettings()
    if (freeTierEnabled !== undefined) settings.freeTierEnabled = freeTierEnabled
    if (freeEventsPerOrganizer !== undefined) settings.freeEventsPerOrganizer = freeEventsPerOrganizer
    if (freeGuestsPerEvent !== undefined) settings.freeGuestsPerEvent = freeGuestsPerEvent

    if (onlineFreeEventsPerOrganizer !== undefined) {
      if (
        onlineFreeEventsPerOrganizer !== null &&
        (!Number.isInteger(onlineFreeEventsPerOrganizer) || onlineFreeEventsPerOrganizer < 0)
      ) {
        return res.status(400).json({
          success: false,
          message: 'onlineFreeEventsPerOrganizer must be a whole number or null',
        })
      }
      settings.onlineFreeEventsPerOrganizer = onlineFreeEventsPerOrganizer
    }

    if (onlineFreeGuestsPerEvent !== undefined) {
      if (
        onlineFreeGuestsPerEvent !== null &&
        (!Number.isInteger(onlineFreeGuestsPerEvent) || onlineFreeGuestsPerEvent < 0)
      ) {
        return res.status(400).json({
          success: false,
          message: 'onlineFreeGuestsPerEvent must be a whole number or null',
        })
      }
      settings.onlineFreeGuestsPerEvent = onlineFreeGuestsPerEvent
    }
    await settings.save()

    res.status(200).json({
      success: true,
      settings: {
        freeTierEnabled: settings.freeTierEnabled,
        freeEventsPerOrganizer: settings.freeEventsPerOrganizer,
        freeGuestsPerEvent: settings.freeGuestsPerEvent,
      onlineFreeEventsPerOrganizer: settings.onlineFreeEventsPerOrganizer,
      onlineFreeGuestsPerEvent: settings.onlineFreeGuestsPerEvent,
      },
    })
  } catch (error) {
    next(error)
  }
}
