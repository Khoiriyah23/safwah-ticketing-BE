import Agenda from 'agenda'
import { env } from '../config/env'
import defineExpireOrdersJob from '../jobs/expireOrders.job'

export const agenda = new Agenda({
  db: { address: env.mongoUri, collection: 'agendaJobs' },
  processEvery: '30 seconds', // checks for due jobs every 30s
})

// Register job definitions
defineExpireOrdersJob(agenda)

export const startAgenda = async (): Promise<void> => {
  await agenda.start()
  console.log('Agenda job scheduler started')

  // Run the expiry sweep every minute as a safety net
  await agenda.every('1 minute', 'expire-stale-orders')
}
