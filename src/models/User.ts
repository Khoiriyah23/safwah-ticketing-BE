import { Schema, model, type HydratedDocument, type Model } from 'mongoose'
import bcrypt from 'bcryptjs'

export type UserRole = 'buyer' | 'organizer' | 'admin' | 'scanner'

export interface IUser {
  fullName: string
  email: string
  password: string
  phone?: string
  role: UserRole
  isVerified: boolean
   isGuest: boolean
  sessionsValidAfter?: Date
  emailCodeHash?: string
  emailCodeExpires?: Date
  emailCodeAttempts?: number
  emailVerificationToken?: string
  emailVerificationExpires?: Date
  passwordResetToken?: string
  passwordResetExpires?: Date
  avatar: string | null
  createdAt: Date
  updatedAt: Date
}

export interface IUserMethods {
  comparePassword(candidatePassword: string): Promise<boolean>
}

export type UserDocument = HydratedDocument<IUser, IUserMethods>

type UserModel = Model<IUser, object, IUserMethods>

const userSchema = new Schema<IUser, UserModel, IUserMethods>(
  {
    fullName: {
      type: String,
      required: [true, 'Full name is required'],
      trim: true,
    },

    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
    },

    password: {
      type: String,
      required: [true, 'Password is required'],
      minlength: 8,
      select: false, // never returned in queries by default
    },

    phone: {
      type: String,
      trim: true,
    },

       role: {
      type: String,
      enum: ['buyer', 'organizer', 'admin', 'scanner'],
      default: 'buyer',
    },

    isVerified: {
      type: Boolean,
      default: false,
    },

    // true while the account was auto-created at checkout/claim and the
    // owner hasn't set their own password yet
    isGuest: {
      type: Boolean,
      default: false,
    },

    // JWTs issued before this moment are rejected by `protect`
    sessionsValidAfter: Date,

    // 6-digit code that confirms a buyer's email inside checkout
    emailCodeHash: String,
    emailCodeExpires: Date,
    emailCodeAttempts: { type: Number, default: 0 },

    emailVerificationToken: String,
    emailVerificationExpires: Date,

    passwordResetToken: String,
    passwordResetExpires: Date,

    avatar: {
      type: String, // URL to profile image
      default: null,
    },
  },
  {
    timestamps: true, // createdAt, updatedAt
  }
)

// Hash password before saving
userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next()
  this.password = await bcrypt.hash(this.password, 12)
  next()
})

// Compare password method
userSchema.methods.comparePassword = async function (candidatePassword: string): Promise<boolean> {
  return bcrypt.compare(candidatePassword, this.password)
}

const User = model<IUser, UserModel>('User', userSchema)

export default User
