// ============================================================
// MEV Types — Front-running + Sandwich strategy types
// ============================================================

export type MEVStrategy = 'frontrun' | 'sandwich' | 'both'

export interface MEVConfig {
  enabled: boolean
  chainId: number
  strategy: MEVStrategy
  gasMultiplier: number         // 1.1 to 3.0
  minTargetValueUsd: number     // minimum target tx value to trigger
  autoExecute: boolean
  maxGasCostUsd: number         // abort if gas would exceed this
  targetDexs: string[]          // which DEXs to monitor
  // ── Safety settings (same as Sniper) ──
  mintAuthorityRenounced: boolean
  freezeAuthorityRenounced: boolean
  honeypotCheck: boolean
  minTargetLiquidity: number    // min liquidity USD for target token
  maxPriceImpact: number        // max price impact % allowed
  maxSlippage: number           // max slippage %
}

export interface PendingTx {
  id: string
  chainId: number
  txHash: string
  from: string
  to: string                    // DEX router address
  value: string                 // native token value
  gasPrice: string
  dex: string
  tokenIn: {
    address: string
    symbol: string
    amount: string
  }
  tokenOut: {
    address: string
    symbol: string
    expectedAmount: string
  }
  estimatedValueUsd: number
  timestamp: number
  isTarget: boolean             // meets our criteria
}

export interface SandwichPlan {
  targetTx: PendingTx
  frontrunTx: {
    tokenIn: string
    tokenOut: string
    amount: string
    gasPrice: string            // higher than target
  }
  backrunTx: {
    tokenIn: string
    tokenOut: string
    amount: string
    gasPrice: string            // slightly lower than target
  }
  estimatedProfit: number       // USD
  estimatedGasCost: number
  estimatedNetProfit: number
}

export interface MEVResult {
  success: boolean
  strategy: MEVStrategy
  targetTx: PendingTx
  ourTxHash?: string
  ourTxHash2?: string           // for sandwich: backrun tx
  txHash?: string               // primary execution tx hash
  actualProfit?: number
  actualGasCost?: number
  error?: string
  timestamp: number
}

export interface MEVStatus {
  isRunning: boolean
  strategy: MEVStrategy
  chainId: number
  pendingTxsMonitored: number
  targetsDetected: number
  executionsAttempted: number
  executionsSuccessful: number
  totalProfit: number
  totalGasCost: number
  uptime: number
}
