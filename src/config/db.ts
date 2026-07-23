import mongoose from 'mongoose'
import { env } from './env'

const connectDB = async (): Promise<void> => {
  try {
    const conn = await mongoose.connect(env.mongoUri)
    console.log(`MongoDB connected: ${conn.connection.host}`)
  } catch (error) {
    console.error('MongoDB connection failed:', error instanceof Error ? error.message : error)
    process.exit(1) // stop the server if DB connection fails
  }
}

// Log connection events for visibility
mongoose.connection.on('disconnected', () => {
  console.warn('MongoDB disconnected')
})

mongoose.connection.on('reconnected', () => {
  console.log('MongoDB reconnected')
})

export default connectDB
