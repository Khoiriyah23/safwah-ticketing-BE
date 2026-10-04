import type Agenda from 'agenda'
import type { Job } from 'agenda'
import { processBulkTicketBatch } from '../services/bulkTicket.service'

interface BulkTicketIssuanceJobData {
  batchId: string
  csvText: string
}

const defineBulkTicketIssuanceJob = (agenda: Agenda): void => {
  agenda.define('bulk-ticket-issuance', async (job: Job<BulkTicketIssuanceJobData>) => {
    const { batchId, csvText } = job.attrs.data
    await processBulkTicketBatch(batchId, csvText)
  })
}

export default defineBulkTicketIssuanceJob
