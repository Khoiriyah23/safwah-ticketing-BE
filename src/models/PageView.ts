import { Schema, model } from 'mongoose'

/**
 * One anonymous page view record per (visitor, page, day). The visitorId is
 * a random id generated in the visitor's browser: no IP address, account
 * or other personal data is stored. Records expire after ~13 months.
 */
export interface IPageView {
  visitorId: string
  path: string
  day: string // YYYY-MM-DD (UTC)
  createdAt: Date
}

const pageViewSchema = new Schema<IPageView>({
  visitorId: { type: String, required: true },
  path: { type: String, required: true },
  day: { type: String, required: true },
  createdAt: { type: Date, default: Date.now },
})

pageViewSchema.index({ visitorId: 1, path: 1, day: 1 }, { unique: true })
pageViewSchema.index({ day: 1 })
pageViewSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 396 })

export default model<IPageView>('PageView', pageViewSchema)
