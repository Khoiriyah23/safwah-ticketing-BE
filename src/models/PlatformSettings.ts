import { Schema, model, type HydratedDocument, type Model } from 'mongoose'

// One global settings record, edited from the admin panel. Kept in the
// database (not environment variables) so the free tier can be switched off
// or retuned instantly, with no redeploy.
export interface IPlatformSettings {
  key: string
  freeTierEnabled: boolean
  freeEventsPerOrganizer: number
  freeGuestsPerEvent: number
  // null means "same as the numbers above", so online events behave exactly
  // like physical ones until you deliberately meter them differently.
  onlineFreeEventsPerOrganizer: number | null
  onlineFreeGuestsPerEvent: number | null
  createdAt: Date
  updatedAt: Date
}

export type PlatformSettingsDocument = HydratedDocument<IPlatformSettings>

type PlatformSettingsModel = Model<IPlatformSettings>

const platformSettingsSchema = new Schema<IPlatformSettings, PlatformSettingsModel>(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      default: 'global',
    },

    // Master switch for the free tier on invitation events.
    freeTierEnabled: {
      type: Boolean,
      default: true,
    },

    // How many free events each organizer gets (lifetime).
    freeEventsPerOrganizer: {
      type: Number,
      default: 5,
      min: 0,
    },

    // Guest capacity granted to each free event.
    freeGuestsPerEvent: {
      type: Number,
      default: 300,
      min: 0,
    },

    // Online-only overrides. null falls back to the two numbers above.
    onlineFreeEventsPerOrganizer: {
      type: Number,
      default: null,
      min: 0,
    },

    onlineFreeGuestsPerEvent: {
      type: Number,
      default: null,
      min: 0,
    },
  },
  {
    timestamps: true,
  }
)

const PlatformSettings = model<IPlatformSettings, PlatformSettingsModel>(
  'PlatformSettings',
  platformSettingsSchema
)

// Returns the settings record, creating it with the defaults the first time.
export const getPlatformSettings = async (): Promise<PlatformSettingsDocument> => {
  const settings = await PlatformSettings.findOneAndUpdate(
    { key: 'global' },
    { $setOnInsert: { key: 'global' } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  )
  return settings as PlatformSettingsDocument
}

export default PlatformSettings
