/**
 * FEE CALCULATION SERVICE
 *
 * The single source of truth for all order pricing math. Nothing about
 * price, fees, or totals is ever trusted from the frontend/request body —
 * everything here is derived purely from values already stored in our
 * own database (TicketTier.price, Event.platformFeePerTicket).
 *
 * Business rule: the buyer pays for EVERYTHING — the ticket price, our
 * flat platform fee, AND Paystack's own processing fee. Neither the
 * organizer nor Safwah ever loses a kobo to Paystack.
 *
 *   totalAmount = ticketSubtotal + platformFee + paystackFee
 *
 * DELIBERATE DECISION: we calculate Paystack's fee using the
 * INTERNATIONAL card rate (3.9% + ₦100, no cap) for every single
 * transaction, even though most Nigerian buyers will pay with local
 * cards (which Paystack only charges 1.5% + ₦100 for, capped at ₦2,000).
 *
 * Why: Paystack only knows the actual card type once the buyer enters
 * their card at checkout — AFTER we've already told Paystack the amount
 * to charge. We cannot retroactively raise the price if a buyer turns
 * out to use an international card. Using the higher international rate
 * as a safety margin guarantees the organizer's ticket price and our
 * ₦150 platform fee are NEVER eaten into, regardless of card type.
 * The small overcharge on local-card transactions (the much more common
 * case) is the deliberate cost of that guarantee.
 *
 * Source: https://paystack.com/pricing — accurate as of project notes.
 * If Paystack changes pricing, this is the only file that needs updating.
 *
 * All amounts are in KOBO throughout (₦1 = 100 kobo).
 */

const PAYSTACK_PERCENT = 0.039 // 3.9% — international card rate, used as safety margin
const PAYSTACK_FLAT_KOBO = 10000 // ₦100 flat fee, no cap on international rate

export interface TierLine {
  unitPriceKobo: number // from TicketTier.price — never from client input
  quantity: number
}

export interface GrossAmountResult {
  grossAmountKobo: number
  paystackFeeKobo: number
}

export interface OrderTotals {
  ticketSubtotalKobo: number // organizer's exact net — untouched by Paystack
  platformFeeKobo: number // our exact net — untouched by Paystack
  paystackFeeKobo: number // Paystack's cut, paid entirely by the buyer
  totalAmountKobo: number // what the buyer is actually charged
  totalTicketCount: number
}

/**
 * Given the amount we actually want to land in our pocket after Paystack
 * takes their cut (i.e. organizer's ticket revenue + our platform fee),
 * calculates what the buyer must be charged so that exact net amount
 * survives, no matter which card type Paystack ends up charging.
 *
 * Gross-up formula: grossAmount = (netAmount + flatFee) / (1 - percentFee)
 */
export const calculateGrossAmount = (netAmountKobo: number): GrossAmountResult => {
  const grossAmountKobo = (netAmountKobo + PAYSTACK_FLAT_KOBO) / (1 - PAYSTACK_PERCENT)
  const paystackFeeKobo = grossAmountKobo - netAmountKobo

  return {
    grossAmountKobo: Math.ceil(grossAmountKobo),
    paystackFeeKobo: Math.ceil(paystackFeeKobo),
  }
}

/**
 * The main entry point used by checkout. Takes ONLY trusted, already
 * validated data pulled from our own database:
 *
 *   tierLines: [{ unitPriceKobo, quantity }] — from TicketTier.price
 *   platformFeePerTicketKobo: from Event.platformFeePerTicket
 *
 * Returns every number needed for the order — organizer's exact net,
 * platform's exact net, Paystack's fee, and the final buyer total.
 */
export const calculateOrderTotals = (
  tierLines: TierLine[],
  platformFeePerTicketKobo: number
): OrderTotals => {
  let ticketSubtotalKobo = 0
  let totalTicketCount = 0

  for (const line of tierLines) {
    ticketSubtotalKobo += line.unitPriceKobo * line.quantity
    totalTicketCount += line.quantity
  }

  const platformFeeKobo = platformFeePerTicketKobo * totalTicketCount
  const netAmountKobo = ticketSubtotalKobo + platformFeeKobo // organizer + platform combined net

  const { grossAmountKobo, paystackFeeKobo } = calculateGrossAmount(netAmountKobo)

  return {
    ticketSubtotalKobo,
    platformFeeKobo,
    paystackFeeKobo,
    totalAmountKobo: grossAmountKobo,
    totalTicketCount,
  }
}
