// ============================================================
// Chain Types — Multi-chain configuration and state
// ============================================================

export enum ChainId {
  ETHEREUM = 1,
  BSC = 56,
  POLYGON = 137,
  BASE = 8453,
  SOLANA = -1, // Non-EVM, use sentinel value
}

export interface ChainConfig {
  chainId: ChainId
  name: string
  symbol: string
  decimals: number
  rpcUrl: string
  wssUrl?: string
  explorerUrl: string
  iconColor: string
  isEVM: boolean
}

export interface RPCConfig {
  chainId: ChainId
  defaultUrl: string
  customUrl?: string
  wssUrl?: string
  isConnected: boolean
  latency?: number // ms
  blockNumber?: number
}

export interface TokenInfo {
  address: string
  symbol: string
  name: string
  decimals: number
  chainId: ChainId
  logoUrl?: string
  balance?: string
  balanceUsd?: string
  price?: number
}

export interface ChainBalance {
  chainId: ChainId
  nativeBalance: string
  nativeBalanceUsd: string
  tokens: TokenInfo[]
}

export type ConnectionStatus = 'connected' | 'connecting' | 'disconnected' | 'error'

export interface ChainState {
  chainId: ChainId
  status: ConnectionStatus
  rpcConfig: RPCConfig
  balance?: ChainBalance
  gasPrice?: string
  blockNumber?: number
  error?: string
}
