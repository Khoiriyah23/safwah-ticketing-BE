import Agenda from 'agenda'
import { env } from '../config/env'
import defineExpireOrdersJob from '../jobs/expireOrders.job'
import defineNotifyTierSalesWindowJob from '../jobs/notifyTierSalesWindow.job'
import defineBulkTicketIssuanceJob from '../jobs/bulkTicketIssuance.job'
import defineExpireMerchOrdersJob from '../jobs/expireMerchOrders.job'
import defineRemindMerchDeliveryJob from '../jobs/remindMerchDelivery.job'

export const agenda = new Agenda({
  db: { address: env.mongoUri, collection: 'agendaJobs' },
  processEvery: '30 seconds', // checks for due jobs every 30s
})

// Register job definitions
defineExpireOrdersJob(agenda)
defineNotifyTierSalesWindowJob(agenda)
defineBulkTicketIssuanceJob(agenda)
defineExpireMerchOrdersJob(agenda)
defineRemindMerchDeliveryJob(agenda)

export const startAgenda = async (): Promise<void> => {
  await agenda.start()
  console.log('Agenda job scheduler started')

  // Run the expiry sweep every minute as a safety net
  await agenda.every('1 minute', 'expire-stale-orders')
  await agenda.every('1 minute', 'expire-stale-merch-orders')

  // Daily at 9:00 Lagos time: nudge organizers about orders shipped 7+ days ago
  await agenda.every('0 9 * * *', 'remind-undelivered-merch-orders', {}, { timezone: 'Africa/Lagos' })

  // Sales-window emails aren't time-critical to the second, so a 5-minute
  // sweep keeps DB load light while still feeling near-instant to organizers
  await agenda.every('5 minutes', 'notify-tier-sales-window')
}