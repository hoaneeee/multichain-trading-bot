// ============================================================
// Wallet Service — Create, import, encrypt, manage wallets
// Auto-lock after configurable timeout
// ============================================================

import { ethers } from 'ethers'
import { Keypair, SystemProgram, Transaction, PublicKey as SolPublicKey, LAMPORTS_PER_SOL as LSOL } from '@solana/web3.js'
import { chainManager } from './chain-adapters/index'
import * as bs58 from 'bs58'
import Store from 'electron-store'
import {
  encrypt,
  decrypt,
  deriveKey,
  generateSalt,
  hashPassword,
  verifyPassword,
  generateId,
} from './crypto'
import type {
  EncryptedVault,
  EncryptedWallet,
  WalletInfo,
  WalletCreateRequest,
} from '@shared/types/wallet.types'

const store = new Store<{ vault: EncryptedVault | null }>({
  name: 'wallet-vault',
  encryptionKey: 'vquant-store-key',
  defaults: { vault: null },
})

// In-memory derived key (cleared on lock)
let derivedKey: Buffer | null = null
let activeWalletId: string | null = null
let autoLockTimer: ReturnType<typeof setTimeout> | null = null
let autoLockMs: number = 5 * 60 * 1000 // default 5 minutes
let autoLockDisabled = false // Disabled when bot strategies are running
// Ref-count: multiple strategies (sniper + MEV + arbitrage) can run at once.
// Auto-lock must stay disabled until the LAST one stops, not the first.
let autoLockDisableCount = 0

/**
 * Reset auto-lock timer. Called on every wallet operation.
 */
function resetAutoLock(): void {
  if (autoLockTimer) clearTimeout(autoLockTimer)
  if (autoLockDisabled) return // Don't set timer when bots are trading
  if (derivedKey && autoLockMs > 0) {
    autoLockTimer = setTimeout(() => {
      lock()
      console.log('[Wallet] Auto-locked after inactivity')
    }, autoLockMs)
  }
}

/**
 * Keep wallet alive — call this from strategies to prevent auto-lock during trading.
 */
export function keepAlive(): void {
  resetAutoLock()
}

/**
 * Disable auto-lock entirely (when bot strategies are running).
 */
export function disableAutoLock(): void {
  autoLockDisableCount++
  autoLockDisabled = true
  if (autoLockTimer) { clearTimeout(autoLockTimer); autoLockTimer = null }
  console.log(`[Wallet] Auto-lock DISABLED (active strategies: ${autoLockDisableCount})`)
}

/**
 * Re-enable auto-lock — only when the LAST strategy stops (ref-counted).
 * Prevents one strategy's stop() from locking the wallet while others still trade.
 */
export function enableAutoLock(): void {
  autoLockDisableCount = Math.max(0, autoLockDisableCount - 1)
  if (autoLockDisableCount === 0) {
    autoLockDisabled = false
    resetAutoLock()
    console.log('[Wallet] Auto-lock re-enabled (all strategies stopped)')
  } else {
    console.log(`[Wallet] Auto-lock still disabled (${autoLockDisableCount} strategies running)`)
  }
}

/**
 * Set auto-lock timeout duration.
 */
export function setAutoLockTimeout(minutes: number): void {
  autoLockMs = minutes * 60 * 1000
  resetAutoLock()
}

/**
 * Check if a vault already exists.
 */
export function hasVault(): boolean {
  return store.get('vault') !== null
}

/**
 * Check if the wallet is currently unlocked.
 */
export function isUnlocked(): boolean {
  return derivedKey !== null
}

/**
 * Initialize vault with a master password (first-time setup).
 */
export function initVault(password: string): EncryptedVault {
  if (hasVault()) throw new Error('Vault already exists')

  const salt = generateSalt()
  const passwordHash = hashPassword(password, salt)

  const vault: EncryptedVault = {
    wallets: [],
    masterPasswordHash: passwordHash,
    salt,
    version: 1,
  }

  store.set('vault', vault)
  derivedKey = deriveKey(password, salt)
  resetAutoLock()
  return vault
}

/**
 * Unlock vault with master password.
 */
export function unlock(password: string): boolean {
  const vault = store.get('vault')
  if (!vault) throw new Error('No vault found. Create one first.')

  const isValid = verifyPassword(password, vault.salt, vault.masterPasswordHash)
  if (!isValid) return false

  derivedKey = deriveKey(password, vault.salt)

  // Auto-restore active wallet after unlock/restart
  if (!activeWalletId && vault.wallets.length > 0) {
    activeWalletId = (vault as any).lastActiveWalletId || vault.wallets[0].id
  }

  resetAutoLock()
  return true
}

/**
 * Lock vault — wipe derived key from memory.
 */
export function lock(): void {
  if (autoLockTimer) {
    clearTimeout(autoLockTimer)
    autoLockTimer = null
  }
  if (derivedKey) {
    derivedKey.fill(0) // Secure wipe
  }
  derivedKey = null
}

/**
 * Get the active wallet ID.
 */
export function getActiveWalletId(): string | null {
  return activeWalletId
}

/**
 * Set the active wallet ID.
 */
export function setActiveWallet(id: string): void {
  const vault = store.get('vault')
  if (!vault) throw new Error('No vault found')
  const exists = vault.wallets.some(w => w.id === id)
  if (!exists) throw new Error(`Wallet ${id} not found`)
  activeWalletId = id
  // Persist so it survives app restarts
  store.set('vault', { ...vault, lastActiveWalletId: id } as any)
  resetAutoLock()
}

/**
 * Create or import a wallet.
 */
export function createWallet(request: WalletCreateRequest): WalletInfo {
  if (!derivedKey) throw new Error('Vault is locked')

  const vault = store.get('vault')
  if (!vault) throw new Error('No vault found')

  let wallet: ethers.HDNodeWallet | ethers.Wallet
  let seedPhrase: string | undefined

  switch (request.method) {
    case 'generate': {
      const mnemonic = ethers.Mnemonic.fromEntropy(ethers.randomBytes(16))
      wallet = ethers.HDNodeWallet.fromMnemonic(mnemonic)
      seedPhrase = mnemonic.phrase
      break
    }
    case 'seed-phrase': {
      if (!request.seedPhrase) throw new Error('Seed phrase is required')
      const mnemonic = ethers.Mnemonic.fromPhrase(request.seedPhrase)
      wallet = ethers.HDNodeWallet.fromMnemonic(mnemonic)
      seedPhrase = request.seedPhrase
      break
    }
    case 'private-key': {
      if (!request.privateKey) throw new Error('Private key is required')
      wallet = new ethers.Wallet(request.privateKey)
      break
    }
    default:
      throw new Error(`Invalid method: ${request.method}`)
  }

  const id = generateId()

  // Encrypt private key
  const pkEncrypted = encrypt(wallet.privateKey, derivedKey)

  // Encrypt seed phrase if available
  let seedEncrypted: { encrypted: string; iv: string; authTag: string } | undefined
  if (seedPhrase) {
    seedEncrypted = encrypt(seedPhrase, derivedKey)
  }

  // ── Derive Solana keypair from same private key ──
  // EVM private key is 32 bytes hex → use as Solana secret key seed
  let solanaAddress: string | undefined
  try {
    const pkHex = wallet.privateKey.startsWith('0x') ? wallet.privateKey.slice(2) : wallet.privateKey
    const pkBytes = Buffer.from(pkHex, 'hex')
    // Solana Keypair needs 64 bytes (secret key = 32-byte seed + 32-byte public key)
    const solKeypair = Keypair.fromSeed(pkBytes)
    solanaAddress = solKeypair.publicKey.toBase58()
  } catch (err) {
    console.warn('[Wallet] Failed to derive Solana address:', (err as Error).message)
  }

  const encryptedWallet: EncryptedWallet = {
    id,
    label: request.label || `Wallet ${vault.wallets.length + 1}`,
    evmAddress: wallet.address,
    solanaAddress,
    encryptedPrivateKey: pkEncrypted.encrypted,
    iv: pkEncrypted.iv,
    authTag: pkEncrypted.authTag,
    encryptedSeedPhrase: seedEncrypted?.encrypted,
    createdAt: Date.now(),
    importMethod: request.method,
  }

  vault.wallets.push(encryptedWallet)
  store.set('vault', vault)

  if (vault.wallets.length === 1) {
    activeWalletId = id
  }

  resetAutoLock()

  return {
    id,
    label: encryptedWallet.label,
    evmAddress: wallet.address,
    solanaAddress,
    createdAt: encryptedWallet.createdAt,
    importMethod: request.method,
  }
}

/**
 * Get all wallets (public info only, no private keys).
 */
export function getAllWallets(): WalletInfo[] {
  const vault = store.get('vault')
  if (!vault) return []

  return vault.wallets.map(w => ({
    id: w.id,
    label: w.label,
    evmAddress: w.evmAddress,
    solanaAddress: w.solanaAddress,
    createdAt: w.createdAt,
    importMethod: w.importMethod,
  }))
}

/**
 * Get decrypted private key for a wallet (requires unlocked vault).
 */
export function getPrivateKey(walletId: string): string {
  if (!derivedKey) throw new Error('Vault is locked')

  const vault = store.get('vault')
  if (!vault) throw new Error('No vault found')

  const wallet = vault.wallets.find(w => w.id === walletId)
  if (!wallet) throw new Error(`Wallet ${walletId} not found`)

  resetAutoLock()
  return decrypt(wallet.encryptedPrivateKey, derivedKey, wallet.iv, wallet.authTag)
}

/**
 * Delete a wallet from vault.
 */
export function deleteWallet(walletId: string): boolean {
  const vault = store.get('vault')
  if (!vault) return false

  const index = vault.wallets.findIndex(w => w.id === walletId)
  if (index === -1) return false

  vault.wallets.splice(index, 1)
  store.set('vault', vault)

  if (activeWalletId === walletId) {
    activeWalletId = vault.wallets[0]?.id || null
  }

  return true
}

/**
 * Get the active wallet's EVM address.
 */
export function getActiveAddress(): string | null {
  if (!activeWalletId) return null

  const vault = store.get('vault')
  if (!vault) return null

  const wallet = vault.wallets.find(w => w.id === activeWalletId)
  return wallet?.evmAddress || null
}

/**
 * Get an ethers.Wallet signer for the active wallet on a specific chain.
 * Decrypts private key, attaches to chain provider.
 * Throws if vault is locked or no active wallet.
 */
export function getSignerForChain(chainId: number): ethers.Wallet {
  if (!derivedKey) throw new Error('Vault is locked — unlock before executing trades')
  if (!activeWalletId) throw new Error('No active wallet selected')

  const vault = store.get('vault')
  if (!vault) throw new Error('No vault found')

  const wallet = vault.wallets.find(w => w.id === activeWalletId)
  if (!wallet) throw new Error(`Active wallet ${activeWalletId} not found`)

  // Decrypt private key
  const privateKey = decrypt(wallet.encryptedPrivateKey, derivedKey, wallet.iv, wallet.authTag)

  // Get provider for chain
  const adapter = chainManager.getEVMAdapter(chainId)
  if (!adapter) throw new Error(`Chain ${chainId} not connected`)
  const provider = adapter.getProvider()
  if (!provider) throw new Error(`No provider for chain ${chainId}`)

  resetAutoLock()
  return new ethers.Wallet(privateKey, provider)
}

/**
 * Get the active wallet's Solana address.
 * Falls back to deriving from private key if not stored (legacy wallets).
 */
export function getActiveSolanaAddress(): string | null {
  if (!activeWalletId) return null
  const vault = store.get('vault')
  if (!vault) return null
  const wallet = vault.wallets.find(w => w.id === activeWalletId)
  if (!wallet) return null

  // Return stored address if available
  if (wallet.solanaAddress) return wallet.solanaAddress

  // Fallback: derive from private key and save for future
  if (!derivedKey) return null
  try {
    const privateKey = decrypt(wallet.encryptedPrivateKey, derivedKey, wallet.iv, wallet.authTag)
    const pkHex = privateKey.startsWith('0x') ? privateKey.slice(2) : privateKey
    const pkBytes = Buffer.from(pkHex, 'hex')
    const solKeypair = Keypair.fromSeed(pkBytes)
    const solAddress = solKeypair.publicKey.toBase58()

    // Save back to vault so we don't derive again
    wallet.solanaAddress = solAddress
    store.set('vault', vault)
    console.log('[Wallet] Derived and saved Solana address:', solAddress)

    return solAddress
  } catch (err) {
    console.warn('[Wallet] Failed to derive Solana address:', (err as Error).message)
    return null
  }
}

/**
 * Get the active wallet's Solana Keypair for signing.
 */
export function getSolanaKeypair(): Keypair | null {
  if (!derivedKey) return null
  if (!activeWalletId) return null
  const vault = store.get('vault')
  if (!vault) return null
  const wallet = vault.wallets.find(w => w.id === activeWalletId)
  if (!wallet) return null
  try {
    const privateKey = decrypt(wallet.encryptedPrivateKey, derivedKey, wallet.iv, wallet.authTag)
    const pkHex = privateKey.startsWith('0x') ? privateKey.slice(2) : privateKey
    const pkBytes = Buffer.from(pkHex, 'hex')
    return Keypair.fromSeed(pkBytes)
  } catch {
    return null
  }
}

/**
 * Send a native token transaction on EVM chains.
 */
export async function sendEvmTransaction(chainId: number, toAddress: string, amountEther: string): Promise<{ success: boolean; txHash?: string; error?: string }> {
  try {
    const value = ethers.parseEther(amountEther)
    if (value === 0n) return { success: false, error: 'Amount must be greater than 0' }
    if (!ethers.isAddress(toAddress)) return { success: false, error: 'Invalid recipient address' }

    const signer = getSignerForChain(chainId)
    const tx = await signer.sendTransaction({
      to: toAddress,
      value,
    })
    // Wait with 60s timeout to avoid infinite hang
    const receipt = await Promise.race([
      tx.wait(),
      new Promise<null>((_, reject) => setTimeout(() => reject(new Error('Transaction confirmation timeout')), 60_000)),
    ])
    return { success: true, txHash: receipt?.hash || tx.hash }
  } catch (err: any) {
    return { success: false, error: err.message?.slice(0, 100) }
  }
}

/**
 * Send SOL on Solana.
 */
export async function sendSolanaTransaction(toAddress: string, amountSol: number): Promise<{ success: boolean; txHash?: string; error?: string }> {
  try {
    if (!amountSol || isNaN(amountSol) || amountSol <= 0) {
      return { success: false, error: 'Amount must be greater than 0' }
    }
    const keypair = getSolanaKeypair()
    if (!keypair) return { success: false, error: 'Wallet is locked or no active wallet' }

    const solAdapter = chainManager.getSolanaAdapter?.()
    const connection = solAdapter?.getConnection()
    if (!connection) return { success: false, error: 'Solana not connected' }

    let toPubkey: SolPublicKey
    try {
      toPubkey = new SolPublicKey(toAddress)
    } catch {
      return { success: false, error: 'Invalid Solana recipient address' }
    }

    const lamports = Math.floor(amountSol * LSOL)
    if (lamports <= 0) return { success: false, error: 'Amount too small' }

    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: keypair.publicKey,
        toPubkey,
        lamports,
      })
    )
    tx.feePayer = keypair.publicKey
    tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash
    tx.sign(keypair)

    const txHash = await connection.sendRawTransaction(tx.serialize())
    // Confirm with timeout
    await Promise.race([
      connection.confirmTransaction(txHash),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Confirmation timeout')), 60_000)),
    ])
    return { success: true, txHash }
  } catch (err: any) {
    return { success: false, error: err.message?.slice(0, 100) }
  }
}
