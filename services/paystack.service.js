const axios = require('axios')

const paystackApi = axios.create({
  baseURL: 'https://api.paystack.co',
  headers: {
    Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
    'Content-Type': 'application/json',
  },
})

/**
 * Fetch the full list of Nigerian banks Paystack supports.
 * Used on the frontend to populate a "select your bank" dropdown.
 */
const listBanks = async () => {
  const { data } = await paystackApi.get('/bank?country=nigeria')
  return data.data // array of { name, code, ... }
}

/**
 * Verifies that an account number actually belongs to the account name
 * at the given bank, BEFORE we create a subaccount with it.
 * This prevents organizers from typing in wrong account details.
 */
const resolveAccountNumber = async (accountNumber, bankCode) => {
  const { data } = await paystackApi.get('/bank/resolve', {
    params: { account_number: accountNumber, bank_code: bankCode },
  })
  return data.data // { account_number, account_name, bank_id }
}

/**
 * Creates a Paystack subaccount for an organizer.
 * percentageCharge is set to 0 because WE handle our own flat ₦150 fee
 * separately at checkout — Paystack's split is only used to route
 * the ticket price itself to the organizer's bank account.
 */
const createSubaccount = async ({ businessName, bankCode, accountNumber }) => {
  const { data } = await paystackApi.post('/subaccount', {
    business_name: businessName,
    settlement_bank: bankCode,
    account_number: accountNumber,
    percentage_charge: 0,
  })
  return data.data // { subaccount_code, account_name, ... }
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
const initializeTransaction = async ({ email, amountKobo, mainAccountChargeKobo, subaccountCode, reference, metadata }) => {
  const { data } = await paystackApi.post('/transaction/initialize', {
    email,
    amount: amountKobo,
    reference,
     callback_url: `${process.env.FRONTEND_URL}/payment/verify`,
    subaccount: subaccountCode,
    transaction_charge: mainAccountChargeKobo,
    bearer: 'account',
    metadata,
  })
  return data.data // { authorization_url, access_code, reference }
}

/**
 * Initializes a SIMPLE payment with no subaccount split at all — the full
 * amount goes directly to our main Paystack account. Used for things like
 * Invitation Event package purchases, where the organizer is paying SAFWAH
 * directly (not buying tickets that need to be split with anyone).
 */
const initializeDirectTransaction = async ({ email, amountKobo, reference, metadata }) => {
  const { data } = await paystackApi.post('/transaction/initialize', {
    email,
    amount: amountKobo,
    reference,
     callback_url: `${process.env.FRONTEND_URL}/payment/verify`,
    metadata,
  })
  return data.data // { authorization_url, access_code, reference }
}

/**
 * Verifies a transaction after payment — call this from the webhook
 * or the callback redirect to confirm the payment actually succeeded
 * before marking an order as paid.
 */
const verifyTransaction = async (reference) => {
  const { data } = await paystackApi.get(`/transaction/verify/${reference}`)
  return data.data // { status, amount, reference, ... }
}

module.exports = {
  listBanks,
  resolveAccountNumber,
  createSubaccount,
  initializeTransaction,
  initializeDirectTransaction,
  verifyTransaction,
}