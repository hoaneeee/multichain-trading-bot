// ============================================================
// Arbitrage Types — Cross-DEX arbitrage configuration and results
// ============================================================

export interface ArbConfig {
  enabled: boolean
  chainId: number
  dexPair: [string, string]       // two DEXs to compare
  scanInterval: number            // ms between scans
  minProfitPercent: number        // minimum spread % to trigger
  minProfitUsd: number            // minimum absolute profit in USD
  autoExecute: boolean
  maxTradeSize: string            // max amount in native token
  tokenWhitelist?: string[]       // only scan these tokens (addresses)
}

export interface ArbOpportunity {
  id: string
  chainId: number
  tokenAddress: string
  tokenSymbol: string
  dexA: {
    name: string
    price: number
    liquidity: number
  }
  dexB: {
    name: string
    price: number
    liquidity: number
  }
  spreadPercent: number
  grossProfit: number       // USD
  estimatedGas: number      // USD
  netProfit: number         // USD
  profitPercent: number
  timestamp: number
  isExecutable: boolean     // enough liquidity + profit > gas
}

export interface ArbResult {
  success: boolean
  opportunity: ArbOpportunity
  buyTxHash?: string
  sellTxHash?: string
  txHashLeg1?: string
  txHashLeg2?: string
  actualProfit?: number
  actualGas?: number
  error?: string
  timestamp: number
}

export interface ArbStatus {
  isRunning: boolean
  chainId: number
  dexPair: [string, string]
  opportunitiesFound: number
  tradesExecuted: number
  tradesSuccessful: number
  totalProfit: number
  totalGasCost: number
  uptime: number
}
