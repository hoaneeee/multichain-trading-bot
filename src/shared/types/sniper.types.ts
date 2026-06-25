// ============================================================
// Sniper Types — Coin Sniper module configuration and events
// ============================================================

import { GasPriority } from './trading.types'

export interface SniperConfig {
  enabled: boolean
  chainId: number
  dex: string

  // ── Buy Settings ──
  buyAmount: string            // amount in native token (e.g., "0.1" ETH/SOL)
  slippageTolerance: number    // percentage, e.g., 15 for 15%
  gasPriority: GasPriority
  priorityFee: number          // SOL priority fee for Jito (e.g., 0.001)

  // ── Sell Settings ──
  autoSellTarget?: number      // multiplier, e.g., 2 for 2x, 5 for 5x
  stopLoss?: number            // percentage, e.g., 50 for -50%
  sellSlippage: number         // sell slippage %, e.g., 40
  sellTimeout: number          // seconds before force-selling, e.g., 1000
  trailingStopLoss: boolean    // enable trailing stop loss

  // ── Safety Settings ──
  honeypotCheck: boolean       // simulate buy/sell before commit
  autoExecute: boolean         // auto-buy when pool detected
  maxBuyTax?: number           // skip tokens with buy tax above this %
  maxSellTax?: number          // skip tokens with sell tax above this %

  // Solana-specific safety toggles
  mintAuthorityRenounced: boolean   // skip if mint authority NOT renounced
  freezeAuthorityRenounced: boolean // skip if freeze authority NOT renounced
  lpBurnedRequired: boolean         // only buy if LP tokens burned/locked
  immutableMetadata: boolean         // skip if metadata is mutable
  socialsRequired: boolean           // only buy if socials (Twitter/TG/Website) exist
  onlyPumpfunGraduated: boolean      // only snipe tokens graduated from pump.fun
  top10HoldersMax: number            // skip if top 10 holders own more than X% (e.g., 100 = no limit)
  bundledMax: number                 // max % of supply in bundled transactions
  maxSameBlockBuys: number           // skip if too many buys in creation block
  safetyCheckPeriod: number          // seconds to wait/verify before buying
  checkPoolSize: boolean             // verify minimum pool liquidity
  minPoolLiquidity: number           // minimum USD liquidity to consider
}

export interface NewPoolEvent {
  id: string
  chainId: number
  dex: string
  pairAddress: string
  token0: {
    address: string
    symbol: string
    name: string
  }
  token1: {
    address: string
    symbol: string
    name: string
  }
  liquidity: string         // USD value
  timestamp: number
  blockNumber: number
  txHash: string
  isHoneypot?: boolean
  buyTax?: number
  sellTax?: number
  safetyScore?: number       // 0-100

  // Extended safety data
  mintAuthority?: string | null
  freezeAuthority?: string | null
  lpBurned?: boolean
  lpBurnedPercent?: number
  metadataImmutable?: boolean
  hasSocials?: boolean
  isPumpfunGraduated?: boolean
  top10HoldersPercent?: number
  devWallet?: string
  skipReason?: string         // why this pool was skipped
}

export interface SnipeResult {
  success: boolean
  poolEvent: NewPoolEvent | any
  buyTxHash?: string
  txHash?: string
  buyPrice?: string
  currentPrice?: string
  profitLoss?: number
  error?: string
  timestamp: number
  side?: 'buy' | 'sell'   // distinguishes buy vs sell records in history/Recent Activity
}

export interface SniperStatus {
  isRunning: boolean
  chainId: number
  dex: string
  poolsDetected: number
  poolsScanned: number      // total pools checked (including skipped)
  snipesExecuted: number
  snipesSuccessful: number
  totalPnl: number
  uptime: number  // seconds
  lastScanTime?: number     // timestamp of last API poll
}
