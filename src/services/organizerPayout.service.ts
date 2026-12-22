import OrganizerProfile, { type OrganizerProfileDocument } from '../models/OrganizerProfile'
import * as paystackService from './paystack.service'
import type { Types } from 'mongoose'

/**
 * Whether Paystack will actually pay an organizer.
 *
 * This exists because of a real failure. An organizer sold tickets, the
 * split executed correctly, Safwah's own share settled — and his did not.
 * Paystack had created the settlement and then held it, because his
 * subaccount was not verified on their side. Nothing in Safwah knew:
 * the profile said isVerified true, which only ever meant "we managed to
 * create the subaccount", and the admin panel showed a green tick beside
 * an account Paystack was refusing to pay.
 *
 * The distinction worth keeping in mind:
 *
 *   paystack.isVerified     we resolved the account name and created the
 *                           subaccount. Says nothing about settlement.
 *   paystack.payoutVerified Paystack's own is_verified. This is the one
 *                           that decides whether money moves.
 */

/** Unknown is not failure. An outage must never read as an unverified organizer. */
export type PayoutVerification = boolean | null

export interface PayoutStatus {
  verified: PayoutVerification
  subaccountCode: string | null
  checkedAt: Date | null
  /** True only when we positively know Paystack will not settle. */
  blocked: boolean
}

const statusFrom = (profile: OrganizerProfileDocument): PayoutStatus => ({
  verified: profile.paystack?.payoutVerified ?? null,
  subaccountCode: profile.paystack?.subaccountCode ?? null,
  checkedAt: profile.paystack?.payoutCheckedAt ?? null,
  blocked: profile.paystack?.payoutVerified === false,
})

/**
 * Asks Paystack and records the answer.
 *
 * On any failure the stored value is left exactly as it was and null is
 * returned. A Paystack outage, a network blip or a rate limit must not
 * turn a verified organizer into an unverified one, because that value
 * goes on to decide whether an event may be published.
 */
export const refreshPayoutVerification = async (
  profile: OrganizerProfileDocument
): Promise<PayoutStatus> => {
  const code = profile.paystack?.subaccountCode
  if (!code) return statusFrom(profile)

  try {
    const subaccount = await paystackService.fetchSubaccount(code)
    // Absent rather than false means Paystack did not tell us, which is
    // unknown. Only an explicit false is a refusal to settle.
    const verified = typeof subaccount.is_verified === 'boolean' ? subaccount.is_verified : null

    profile.paystack.payoutVerified = verified
    profile.paystack.payoutCheckedAt = new Date()
    await profile.save()

    return statusFrom(profile)
  } catch (error) {
    console.error(
      '[payoutVerification] could not read subaccount',
      code,
      error instanceof Error ? error.message : error
    )
    return { ...statusFrom(profile), verified: null, blocked: false }
  }
}

/**
 * The check made before an event is allowed to take money.
 *
 * Deliberately fails open. If Paystack cannot be reached we allow the
 * publish: an organizer blocked from launching by someone else's outage is
 * a worse outcome than a payout that needs chasing, and the admin screen
 * still surfaces anything unverified.
 */
export const checkPayoutReadiness = async (
  userId: Types.ObjectId
): Promise<PayoutStatus & { message: string | null }> => {
  const profile = await OrganizerProfile.findOne({ user: userId })
  if (!profile) {
    return {
      verified: null,
      subaccountCode: null,
      checkedAt: null,
      blocked: false,
      message: null,
    }
  }

  if (!profile.paystack?.subaccountCode) {
    return {
      verified: null,
      subaccountCode: null,
      checkedAt: null,
      blocked: true,
      message:
        'Add your bank account before publishing a paid event, so we can pay you what you sell.',
    }
  }

  const status = await refreshPayoutVerification(profile)

  return {
    ...status,
    message: status.blocked
      ? 'Paystack has not finished verifying your payout account, so money from ticket sales ' +
        'would be held rather than paid to you. Please contact Safwah support — this usually ' +
        'clears quickly, and we would rather sort it now than after people have paid.'
      : null,
  }
}

/**
 * Refreshes every organizer who has a subaccount.
 *
 * Run from the admin screen. Sequential on purpose — this is a handful of
 * calls against someone else's rate limit, not a hot path, and hammering
 * Paystack to save a few seconds would be a poor trade.
 */
export const refreshAllPayoutVerifications = async (): Promise<{
  checked: number
  verified: number
  unverified: number
  unknown: number
}> => {
  const profiles = await OrganizerProfile.find({
    'paystack.subaccountCode': { $ne: null },
  })

  let verified = 0
  let unverified = 0
  let unknown = 0

  for (const profile of profiles) {
    const status = await refreshPayoutVerification(profile)
    if (status.verified === true) verified += 1
    else if (status.verified === false) unverified += 1
    else unknown += 1
  }

  return { checked: profiles.length, verified, unverified, unknown }
}
