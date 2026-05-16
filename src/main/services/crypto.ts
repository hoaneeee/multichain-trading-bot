// ============================================================
// Crypto Service — AES-256-GCM encryption with PBKDF2 key derivation
// Used for wallet private key and seed phrase encryption.
// ============================================================

import crypto from 'crypto'

const ALGORITHM = 'aes-256-gcm'
const KEY_LENGTH = 32           // 256 bits
const IV_LENGTH = 16            // 128 bits
const SALT_LENGTH = 32          // 256 bits
const AUTH_TAG_LENGTH = 16      // 128 bits
const PBKDF2_ITERATIONS = 100_000
const PBKDF2_DIGEST = 'sha512'

/**
 * Generate a random salt for key derivation.
 */
export function generateSalt(): string {
  return crypto.randomBytes(SALT_LENGTH).toString('hex')
}

/**
 * Derive a 256-bit AES key from password + salt using PBKDF2.
 */
export function deriveKey(password: string, salt: string): Buffer {
  return crypto.pbkdf2Sync(
    password,
    Buffer.from(salt, 'hex'),
    PBKDF2_ITERATIONS,
    KEY_LENGTH,
    PBKDF2_DIGEST
  )
}

/**
 * Hash a password for verification (stored in vault, NOT the AES key).
 */
export function hashPassword(password: string, salt: string): string {
  const hash = crypto.pbkdf2Sync(
    password,
    Buffer.from(salt, 'hex'),
    PBKDF2_ITERATIONS,
    64, // 512-bit hash
    PBKDF2_DIGEST
  )
  return hash.toString('hex')
}

/**
 * Verify a password against stored hash.
 */
export function verifyPassword(password: string, salt: string, storedHash: string): boolean {
  const hash = hashPassword(password, salt)
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(storedHash, 'hex'))
}

export interface EncryptionResult {
  encrypted: string  // hex-encoded ciphertext
  iv: string         // hex-encoded IV
  authTag: string    // hex-encoded GCM auth tag
}

/**
 * Encrypt plaintext with AES-256-GCM.
 */
export function encrypt(plaintext: string, key: Buffer): EncryptionResult {
  const iv = crypto.randomBytes(IV_LENGTH)
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH })

  let encrypted = cipher.update(plaintext, 'utf8', 'hex')
  encrypted += cipher.final('hex')

  const authTag = cipher.getAuthTag()

  return {
    encrypted,
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex'),
  }
}

/**
 * Decrypt ciphertext with AES-256-GCM.
 * Throws if auth tag verification fails (tampered data).
 */
export function decrypt(encryptedHex: string, key: Buffer, ivHex: string, authTagHex: string): string {
  const decipher = crypto.createDecipheriv(
    ALGORITHM,
    key,
    Buffer.from(ivHex, 'hex'),
    { authTagLength: AUTH_TAG_LENGTH }
  )
  decipher.setAuthTag(Buffer.from(authTagHex, 'hex'))

  let decrypted = decipher.update(encryptedHex, 'hex', 'utf8')
  decrypted += decipher.final('utf8')

  return decrypted
}

/**
 * Generate a random UUID for wallet IDs.
 */
export function generateId(): string {
  return crypto.randomUUID()
}
