const Agenda = require('agenda')

const agenda = new Agenda({
  db: { address: process.env.MONGO_URI, collection: 'agendaJobs' },
  processEvery: '30 seconds', // checks for due jobs every 30s
})

// Import job definitions
require('../jobs/expireOrders.job')(agenda)

const startAgenda = async () => {
  await agenda.start()
  console.log('Agenda job scheduler started')

  // Run the expiry sweep every minute as a safety net
  await agenda.every('1 minute', 'expire-stale-orders')
}

module.exports = { agenda, startAgenda }
