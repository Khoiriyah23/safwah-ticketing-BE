import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const fetchSubaccount = vi.fn()
vi.mock('../src/services/paystack.service', () => ({ fetchSubaccount }))

const { checkPayoutReadiness, refreshPayoutVerification } = await import(
  '../src/services/organizerPayout.service'
)
const { default: OrganizerProfile } = await import('../src/models/OrganizerProfile')

let mongo: MongoMemoryServer

beforeAll(async () => {
  mongo = await MongoMemoryServer.create()
  await mongoose.connect(mongo.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongo.stop()
})

beforeEach(async () => {
  for (const c of await mongoose.connection.db!.collections()) await c.deleteMany({})
  fetchSubaccount.mockReset()
})

const makeProfile = async (overrides: Record<string, unknown> = {}) =>
  OrganizerProfile.create({
    user: new mongoose.Types.ObjectId(),
    organizationName: 'Muslim Youth Conference',
    paystack: {
      subaccountCode: 'ACCT_test123',
      businessName: 'Muslim Youth Conference',
      bankName: 'OPay',
      bankCode: '999992',
      accountNumber: '7077949382',
      accountName: 'QASIM ABDULSAMMAD',
      isVerified: true,
      ...overrides,
    },
  })

describe('refreshPayoutVerification', () => {
  it('records what Paystack says', async () => {
    const profile = await makeProfile()
    fetchSubaccount.mockResolvedValue({ subaccount_code: 'ACCT_test123', is_verified: true })

    const status = await refreshPayoutVerification(profile)

    expect(status.verified).toBe(true)
    expect(status.blocked).toBe(false)
    expect(status.checkedAt).toBeInstanceOf(Date)
  })

  it('records a refusal to settle', async () => {
    const profile = await makeProfile()
    fetchSubaccount.mockResolvedValue({ subaccount_code: 'ACCT_test123', is_verified: false })

    const status = await refreshPayoutVerification(profile)

    expect(status.verified).toBe(false)
    expect(status.blocked).toBe(true)
  })

  /**
   * The one that matters. A Paystack outage must not turn a verified
   * organizer into an unverified one, because that value goes on to decide
   * whether their event may be published.
   */
  it('leaves a verified organizer alone when Paystack cannot be reached', async () => {
    const profile = await makeProfile({ payoutVerified: true })
    fetchSubaccount.mockRejectedValue(new Error('ECONNRESET'))

    const status = await refreshPayoutVerification(profile)

    expect(status.blocked).toBe(false)
    const stored = await OrganizerProfile.findById(profile._id)
    expect(stored!.paystack.payoutVerified).toBe(true)
  })

  it('treats a missing is_verified as unknown, never as a refusal', async () => {
    const profile = await makeProfile()
    fetchSubaccount.mockResolvedValue({ subaccount_code: 'ACCT_test123' })

    const status = await refreshPayoutVerification(profile)

    expect(status.verified).toBeNull()
    expect(status.blocked).toBe(false)
  })
})

describe('checkPayoutReadiness', () => {
  it('blocks an organizer Paystack will not settle to, and says why', async () => {
    const profile = await makeProfile()
    fetchSubaccount.mockResolvedValue({ subaccount_code: 'ACCT_test123', is_verified: false })

    const result = await checkPayoutReadiness(profile.user)

    expect(result.blocked).toBe(true)
    expect(result.message).toMatch(/still verifying your payout/i)
  })

  it('blocks an organizer with no bank account at all', async () => {
    const profile = await makeProfile({ subaccountCode: null })

    const result = await checkPayoutReadiness(profile.user)

    expect(result.blocked).toBe(true)
    expect(result.message).toMatch(/bank account/i)
    expect(fetchSubaccount).not.toHaveBeenCalled()
  })

  it('fails open when Paystack is down', async () => {
    const profile = await makeProfile()
    fetchSubaccount.mockRejectedValue(new Error('503'))

    const result = await checkPayoutReadiness(profile.user)

    expect(result.blocked).toBe(false)
    expect(result.message).toBeNull()
  })

  /**
   * Every organizer onboarded before this existed has payoutVerified null.
   * Reading that as a refusal would lock all of them out of publishing.
   */
  it('does not block an organizer who has never been checked', async () => {
    const profile = await makeProfile()
    fetchSubaccount.mockResolvedValue({ subaccount_code: 'ACCT_test123' })

    const result = await checkPayoutReadiness(profile.user)

    expect(result.verified).toBeNull()
    expect(result.blocked).toBe(false)
  })
})
