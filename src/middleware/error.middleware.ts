import type { ErrorRequestHandler, RequestHandler } from 'express'
import { isDevelopment } from '../config/env'

// The loose error shape this handler inspects — covers our own thrown
// errors (statusCode), Mongoose cast/validation/duplicate-key errors,
// and JWT errors, all of which arrive here via next(err).
interface AppError extends Error {
  statusCode?: number
  code?: number
  keyValue?: Record<string, unknown>
  errors?: Record<string, { message: string }>
}

// Centralized error handler — every controller can just throw or call next(err)
export const errorHandler: ErrorRequestHandler = (err: AppError, _req, res, _next) => {
  console.error(err.stack)

  let statusCode = err.statusCode || 500
  let message = err.message || 'Something went wrong on our end'

  // Mongoose bad ObjectId
  if (err.name === 'CastError') {
    statusCode = 400
    message = 'Invalid ID format'
  }

  // Mongoose validation error
  if (err.name === 'ValidationError' && err.errors) {
    statusCode = 400
    message = Object.values(err.errors).map((val) => val.message).join(', ')
  }

  // Mongoose duplicate key error
  if (err.code === 11000 && err.keyValue) {
    statusCode = 400
    const field = Object.keys(err.keyValue)[0]
    message = `${field} already exists`
  }

  // JWT errors
  if (err.name === 'JsonWebTokenError') {
    statusCode = 401
    message = 'Invalid token, please log in again'
  }

  if (err.name === 'TokenExpiredError') {
    statusCode = 401
    message = 'Session expired, please log in again'
  }

  res.status(statusCode).json({
    success: false,
    message,
    ...(isDevelopment && { stack: err.stack }),
  })
}

// Catch routes that don't exist
export const notFound: RequestHandler = (req, res) => {
  res.status(404).json({
    success: false,
    message: `Route not found (HOST-PM2-${process.pid}): ${req.originalUrl}`,
  })
}
