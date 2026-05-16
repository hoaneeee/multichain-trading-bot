// ============================================================
// Transaction Manager — Nonce tracking, EIP-1559 gas, approval,
// retry/speedup, receipt waiting. Required for ALL real execution.
// ============================================================

import { ethers } from 'ethers'
import { chainManager } from './chain-adapters'

const ERC20_ABI = [
  'function approve(address spender, uint256 amount) returns (bool)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function balanceOf(address account) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
]

export interface TxResult {
  success: boolean
  txHash?: string
  receipt?: ethers.TransactionReceipt
  gasUsed?: bigint
  error?: string
}

export interface GasParams {
  maxFeePerGas?: bigint
  maxPriorityFeePerGas?: bigint
  gasPrice?: bigint
  gasLimit?: bigint
}

type GasPriority = 'standard' | 'fast' | 'aggressive'

const PRIORITY_MULTIPLIERS: Record<GasPriority, number> = {
  standard: 1.0,
  fast: 1.3,
  aggressive: 1.8,
}

// Track nonces per address per chain to avoid nonce collisions
const nonceCache = new Map<string, number>()

function nonceKey(chainId: number, address: string): string {
  return `${chainId}:${address.toLowerCase()}`
}

/**
 * Get next usable nonce — max(pending count, cached nonce + 1)
 */
export async function getNextNonce(chainId: number, address: string): Promise<number> {
  const adapter = chainManager.getEVMAdapter(chainId)
  if (!adapter) throw new Error(`Chain ${chainId} not connected`)
  const provider = adapter.getProvider()
  if (!provider) throw new Error(`No provider for chain ${chainId}`)

  const key = nonceKey(chainId, address)
  const pendingCount = await provider.getTransactionCount(address, 'pending')
  const cached = nonceCache.get(key)

  const nonce = cached !== undefined ? Math.max(pendingCount, cached + 1) : pendingCount
  nonceCache.set(key, nonce)
  return nonce
}

/**
 * Reset nonce cache for an address (call after tx confirmed or error)
 */
export function resetNonce(chainId: number, address: string): void {
  nonceCache.delete(nonceKey(chainId, address))
}

/**
 * Get EIP-1559 gas parameters with priority multiplier.
 * Falls back to legacy gasPrice for chains that don't support EIP-1559 (BSC).
 */
export async function getGasParams(chainId: number, priority: GasPriority = 'fast'): Promise<GasParams> {
  const adapter = chainManager.getEVMAdapter(chainId)
  if (!adapter) throw new Error(`Chain ${chainId} not connected`)
  const provider = adapter.getProvider()
  if (!provider) throw new Error(`No provider for chain ${chainId}`)

  const feeData = await provider.getFeeData()
  const multiplier = PRIORITY_MULTIPLIERS[priority]

  // EIP-1559 chains (ETH, Polygon)
  if (feeData.maxFeePerGas && feeData.maxPriorityFeePerGas) {
    return {
      maxFeePerGas: BigInt(Math.round(Number(feeData.maxFeePerGas) * multiplier)),
      maxPriorityFeePerGas: BigInt(Math.round(Number(feeData.maxPriorityFeePerGas) * multiplier)),
    }
  }

  // Legacy chains (BSC)
  if (feeData.gasPrice) {
    return {
      gasPrice: BigInt(Math.round(Number(feeData.gasPrice) * multiplier)),
    }
  }

  throw new Error('Cannot determine gas params')
}

/**
 * Execute a transaction with proper nonce, gas, receipt waiting, and error handling.
 */
export async function executeTransaction(
  chainId: number,
  txRequest: ethers.TransactionRequest,
  signer: ethers.Wallet,
  timeoutMs: number = 60_000
): Promise<TxResult> {
  try {
    const nonce = await getNextNonce(chainId, signer.address)
    const tx = await signer.sendTransaction({
      ...txRequest,
      nonce,
    })

    console.log(`[TxManager] Sent tx ${tx.hash} (nonce=${nonce})`)

    // Wait for confirmation with timeout
    const receipt = await Promise.race([
      tx.wait(1),
      new Promise<null>((_, reject) =>
        setTimeout(() => reject(new Error('Transaction timeout')), timeoutMs)
      ),
    ])

    if (!receipt || receipt.status === 0) {
      resetNonce(chainId, signer.address)
      return { success: false, txHash: tx.hash, error: 'Transaction reverted' }
    }

    console.log(`[TxManager] ✅ Confirmed: ${tx.hash} | Gas: ${receipt.gasUsed}`)
    return {
      success: true,
      txHash: tx.hash,
      receipt,
      gasUsed: receipt.gasUsed,
    }
  } catch (error: any) {
    resetNonce(chainId, signer.address)
    const msg = error.message?.slice(0, 200) || String(error)
    console.error(`[TxManager] ❌ Failed:`, msg)
    return { success: false, error: msg }
  }
}

/**
 * Speed up a pending transaction by re-submitting with same nonce + higher gas.
 */
export async function speedUpTransaction(
  chainId: number,
  originalTxHash: string,
  signer: ethers.Wallet,
  gasBoostPercent: number = 20
): Promise<TxResult> {
  const adapter = chainManager.getEVMAdapter(chainId)
  if (!adapter) return { success: false, error: 'Chain not connected' }
  const provider = adapter.getProvider()
  if (!provider) return { success: false, error: 'No provider' }

  try {
    const originalTx = await provider.getTransaction(originalTxHash)
    if (!originalTx) return { success: false, error: 'Original tx not found' }

    const boostMultiplier = 1 + gasBoostPercent / 100
    const newTxRequest: ethers.TransactionRequest = {
      to: originalTx.to,
      value: originalTx.value,
      data: originalTx.data,
      nonce: originalTx.nonce,
      gasLimit: originalTx.gasLimit,
    }

    // Boost gas
    if (originalTx.maxFeePerGas) {
      newTxRequest.maxFeePerGas = BigInt(Math.round(Number(originalTx.maxFeePerGas) * boostMultiplier))
      newTxRequest.maxPriorityFeePerGas = BigInt(Math.round(Number(originalTx.maxPriorityFeePerGas || 0n) * boostMultiplier))
    } else if (originalTx.gasPrice) {
      newTxRequest.gasPrice = BigInt(Math.round(Number(originalTx.gasPrice) * boostMultiplier))
    }

    const tx = await signer.sendTransaction(newTxRequest)
    console.log(`[TxManager] ⏩ Speed-up sent: ${tx.hash} (replacing ${originalTxHash})`)

    const receipt = await tx.wait(1)
    return {
      success: receipt !== null && receipt.status === 1,
      txHash: tx.hash,
      receipt: receipt || undefined,
      gasUsed: receipt?.gasUsed,
    }
  } catch (error: any) {
    return { success: false, error: error.message?.slice(0, 200) }
  }
}

/**
 * Ensure ERC-20 token approval for a spender (router).
 * Checks current allowance → approves MaxUint256 if insufficient.
 */
export async function ensureApproval(
  chainId: number,
  tokenAddress: string,
  spenderAddress: string,
  requiredAmount: bigint,
  signer: ethers.Wallet
): Promise<TxResult> {
  try {
    const token = new ethers.Contract(tokenAddress, ERC20_ABI, signer)
    const currentAllowance = await token.allowance(signer.address, spenderAddress)

    if (currentAllowance >= requiredAmount) {
      console.log(`[TxManager] ✅ Allowance sufficient: ${currentAllowance}`)
      return { success: true }
    }

    console.log(`[TxManager] Approving ${tokenAddress} for ${spenderAddress}...`)
    const gasParams = await getGasParams(chainId, 'fast')
    const nonce = await getNextNonce(chainId, signer.address)

    const tx = await token.approve(spenderAddress, ethers.MaxUint256, {
      ...gasParams,
      nonce,
    })
    const receipt = await tx.wait(1)

    if (!receipt || receipt.status === 0) {
      resetNonce(chainId, signer.address)
      return { success: false, error: 'Approval reverted' }
    }

    console.log(`[TxManager] ✅ Approved: ${tx.hash}`)
    return { success: true, txHash: tx.hash, receipt, gasUsed: receipt.gasUsed }
  } catch (error: any) {
    resetNonce(chainId, signer.address)
    return { success: false, error: `Approval failed: ${error.message?.slice(0, 150)}` }
  }
}

/**
 * Get ERC-20 token balance for an address.
 */
export async function getTokenBalance(
  chainId: number,
  tokenAddress: string,
  walletAddress: string
): Promise<{ balance: bigint; decimals: number; symbol: string }> {
  const adapter = chainManager.getEVMAdapter(chainId)
  if (!adapter) throw new Error(`Chain ${chainId} not connected`)
  const provider = adapter.getProvider()
  if (!provider) throw new Error(`No provider`)

  const token = new ethers.Contract(tokenAddress, ERC20_ABI, provider)
  const [balance, decimals, symbol] = await Promise.all([
    token.balanceOf(walletAddress),
    token.decimals().catch(() => 18),
    token.symbol().catch(() => '???'),
  ])
  return { balance, decimals, symbol }
}

export const txManager = {
  getNextNonce,
  resetNonce,
  getGasParams,
  executeTransaction,
  speedUpTransaction,
  ensureApproval,
  getTokenBalance,
}
