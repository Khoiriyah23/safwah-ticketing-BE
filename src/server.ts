import { env } from './config/env'
import connectDB from './config/db'
import { startAgenda } from './services/agenda.service'
import app from './app'

const startServer = async (): Promise<void> => {
  await connectDB()
  await startAgenda()

  app.listen(env.port, () => {
    console.log(`Safwah Ticketing API running on port ${env.port}`)
  })
}

void startServer()
