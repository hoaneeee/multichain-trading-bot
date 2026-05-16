// ============================================================
// Trading Types — Shared trade record schema across all strategies
// ============================================================

export type OrderSide = 'buy' | 'sell'
export type OrderStatus = 'pending' | 'submitted' | 'confirmed' | 'failed' | 'cancelled'
export type StrategyType = 'sniper' | 'arbitrage' | 'mev-frontrun' | 'mev-sandwich' | 'manual'

export interface TradeRecord {
  id: string
  strategy: StrategyType
  chainId: number
  dex: string
  tokenIn: {
    address: string
    symbol: string
    amount: string
  }
  tokenOut: {
    address: string
    symbol: string
    amount: string
    expectedAmount?: string
  }
  side: OrderSide
  status: OrderStatus
  txHash?: string
  gasUsed?: string
  gasPrice?: string
  gasCostUsd?: number
  profitLoss?: number       // USD
  profitLossPercent?: number
  slippage?: number         // actual slippage %
  timestamp: number
  blockNumber?: number
  error?: string
}

export interface TradeResult {
  success: boolean
  trade?: TradeRecord
  error?: string
}

export interface PortfolioSummary {
  totalValueUsd: number
  totalPnl: number
  totalPnlPercent: number
  todayPnl: number
  totalTrades: number
  winRate: number
  activeBots: {
    sniper: boolean
    arbitrage: boolean
    mev: boolean
  }
  recentTrades: TradeRecord[]
}

export type GasPriority = 'standard' | 'fast' | 'aggressive'

export interface GasSettings {
  priority: GasPriority
  maxGasPrice?: string     // gwei
  gasLimit?: string
  customGasPrice?: string  // gwei, used when priority is custom
}
