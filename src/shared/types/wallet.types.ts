// ============================================================
// Wallet Types — Encrypted vault, import methods, wallet state
// ============================================================

export type ImportMethod = 'private-key' | 'seed-phrase' | 'generate'

export interface WalletInfo {
  id: string
  label: string
  evmAddress: string     // 0x... address for ETH/BSC/Polygon
  solanaAddress?: string  // base58 address for Solana
  createdAt: number       // timestamp
  importMethod: ImportMethod
}

export interface EncryptedVault {
  wallets: EncryptedWallet[]
  masterPasswordHash: string  // PBKDF2 hash for verification
  salt: string                // random salt for key derivation
  version: number
}

export interface EncryptedWallet {
  id: string
  label: string
  evmAddress: string
  solanaAddress?: string
  encryptedPrivateKey: string   // AES-256-GCM encrypted
  encryptedSeedPhrase?: string  // AES-256-GCM encrypted (if imported via seed)
  iv: string                    // initialization vector
  authTag: string               // GCM auth tag
  createdAt: number
  importMethod: ImportMethod
}

export interface WalletBalance {
  walletId: string
  evmAddress: string
  solanaAddress?: string
  totalUsd: number
  chains: {
    chainId: number
    nativeBalance: string
    nativeSymbol: string
    nativeUsd: number
    tokens: TokenBalance[]
  }[]
}

export interface TokenBalance {
  address: string
  symbol: string
  name: string
  balance: string
  decimals: number
  priceUsd: number
  valueUsd: number
}

export interface UnlockRequest {
  password: string
}

export interface WalletCreateRequest {
  label: string
  password: string
  method: ImportMethod
  privateKey?: string
  seedPhrase?: string
}
