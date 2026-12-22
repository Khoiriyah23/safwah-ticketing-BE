import axios from 'axios'
import { env } from '../config/env'

const paystackApi = axios.create({
  baseURL: 'https://api.paystack.co',
  headers: {
    Authorization: `Bearer ${env.paystackSecretKey}`,
    'Content-Type': 'application/json',
  },
})

// Paystack wraps every response in { status, message, data }
interface PaystackResponse<T> {
  status: boolean
  message: string
  data: T
}

export interface PaystackBank {
  name: string
  code: string
  [key: string]: unknown
}

export interface ResolvedAccount {
  account_number: string
  account_name: string
  bank_id: number
}

export interface PaystackSubaccount {
  subaccount_code: string
  account_name?: string
  /**
   * Paystack's own verification of the subaccount. A subaccount can exist,
   * be active, and still have this false — and while it is false Paystack
   * holds the settlement rather than paying the organizer. It is NOT the
   * same as our own account-name resolution passing.
   */
  is_verified?: boolean
  active?: boolean
  settlement_bank?: string
  account_number?: string
  [key: string]: unknown
}

export interface InitializedTransaction {
  authorization_url: string
  access_code: string
  reference: string
}

export interface VerifiedTransaction {
  status: string
  amount: number
  reference: string
  paid_at?: string
  metadata?: { guests?: number; [key: string]: unknown }
  [key: string]: unknown
}

/**
 * Fetch the full list of Nigerian banks Paystack supports.
 * Used on the frontend to populate a "select your bank" dropdown.
 */
export const listBanks = async (): Promise<PaystackBank[]> => {
  const { data } = await paystackApi.get<PaystackResponse<PaystackBank[]>>('/bank?country=nigeria')
  return data.data
}

/**
 * Verifies that an account number actually belongs to the account name
 * at the given bank, BEFORE we create a subaccount with it.
 * This prevents organizers from typing in wrong account details.
 */
export const resolveAccountNumber = async (
  accountNumber: string,
  bankCode: string
): Promise<ResolvedAccount> => {
  const { data } = await paystackApi.get<PaystackResponse<ResolvedAccount>>('/bank/resolve', {
    params: { account_number: accountNumber, bank_code: bankCode },
  })
  return data.data
}

/**
 * Creates a Paystack subaccount for an organizer.
 * percentageCharge is set to 0 because WE handle our own flat ₦150 fee
 * separately at checkout — Paystack's split is only used to route
 * the ticket price itself to the organizer's bank account.
 */
export const createSubaccount = async ({
  businessName,
  bankCode,
  accountNumber,
}: {
  businessName: string
  bankCode: string
  accountNumber: string
}): Promise<PaystackSubaccount> => {
  const { data } = await paystackApi.post<PaystackResponse<PaystackSubaccount>>('/subaccount', {
    business_name: businessName,
    settlement_bank: bankCode,
    account_number: accountNumber,
    percentage_charge: 0,
  })
  return data.data
}

/**
 * Reads a subaccount back from Paystack.
 *
 * The only way to learn whether Paystack will actually settle to an
 * organizer. Nothing we store locally can answer that, because the answer
 * changes on Paystack's side without telling us.
 */
export const fetchSubaccount = async (code: string): Promise<PaystackSubaccount> => {
  const { data } = await paystackApi.get<PaystackResponse<PaystackSubaccount>>(
    `/subaccount/${encodeURIComponent(code)}`
  )
  return data.data
}

/**
 * Initializes a payment with a split.
 *
 * amountKobo             = full amount buyer pays (ticket subtotal +
 *                           platform fee + Paystack fee), in kobo
 * mainAccountChargeKobo   = platformFee + paystackFee — withheld from the
 *                           subaccount and routed to OUR main account via
 *                           transaction_charge, leaving the organizer with
 *                           EXACTLY the ticket subtotal they set.
 * subaccountCode          = organizer's Paystack subaccount for this event.
 *
 * IMPORTANT: subaccount + percentage_charge alone is NOT enough to split
 * a fee — every subaccount is created with percentage_charge: 0, so
 * without transaction_charge Paystack would send the organizer the
 * ENTIRE amount. transaction_charge is what actually tells Paystack
 * "hold back this much for the main account, send the rest to the subaccount."
 *
 * bearer: 'account' means Paystack's own processing fee is deducted from
 * whatever lands in OUR main account (i.e. out of mainAccountChargeKobo,
 * which already includes a gross-up for exactly this purpose) — never
 * from the organizer's subaccount share.
 */
export const initializeTransaction = async ({
  email,
  amountKobo,
  mainAccountChargeKobo,
  subaccountCode,
  reference,
  metadata,
}: {
  email: string
  amountKobo: number
  mainAccountChargeKobo: number
  subaccountCode: string
  reference: string
  metadata?: Record<string, unknown>
}): Promise<InitializedTransaction> => {
   console.log('PAYSTACK_DEBUG initializeTransaction payload:', JSON.stringify({
    email, amountKobo, mainAccountChargeKobo, subaccountCode, reference, callback_url: `${env.frontendUrl}/payment/verify`, metadata,
  }))
  const { data } = await paystackApi.post<PaystackResponse<InitializedTransaction>>(
    '/transaction/initialize',
    {
      email,
      amount: amountKobo,
      reference,
      callback_url: `${env.frontendUrl}/payment/verify`,
      subaccount: subaccountCode,
      transaction_charge: mainAccountChargeKobo,
      bearer: 'account',
      metadata,
    }
  )
  return data.data
}

/**
 * Initializes a SIMPLE payment with no subaccount split at all — the full
 * amount goes directly to our main Paystack account. Used for things like
 * Invitation Event package purchases, where the organizer is paying SAFWAH
 * directly (not buying tickets that need to be split with anyone).
 */
export const initializeDirectTransaction = async ({
  email,
  amountKobo,
  reference,
  metadata,
  callbackUrl,
}: {
  email: string
  amountKobo: number
  reference: string
  metadata?: Record<string, unknown>
  callbackUrl?: string
}): Promise<InitializedTransaction> => {
  const { data } = await paystackApi.post<PaystackResponse<InitializedTransaction>>(
    '/transaction/initialize',
    {
      email,
      amount: amountKobo,
      reference,
      callback_url: callbackUrl ?? `${env.frontendUrl}/payment/verify`,
      metadata,
    }
  )
  return data.data
}

/**
 * Verifies a transaction after payment — call this from the webhook
 * or the callback redirect to confirm the payment actually succeeded
 * before marking an order as paid.
 */
export const verifyTransaction = async (reference: string): Promise<VerifiedTransaction> => {
  const { data } = await paystackApi.get<PaystackResponse<VerifiedTransaction>>(
    `/transaction/verify/${reference}`
  )
  return data.data
}
