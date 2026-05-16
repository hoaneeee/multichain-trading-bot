// ============================================================
// Sniper Store — Zustand state for sniper module
// ============================================================

import { create } from 'zustand'
import type { SniperConfig, SniperStatus, NewPoolEvent, SnipeResult } from '@shared/types/sniper.types'

const api = (window as any).api

interface SniperState {
  config: SniperConfig
  status: SniperStatus
  detectedPools: NewPoolEvent[]
  history: SnipeResult[]
  isLoading: boolean
  error: string | null

  // Actions
  start: (config?: Partial<SniperConfig>) => Promise<boolean>
  stop: () => Promise<void>
  fetchStatus: () => Promise<void>
  fetchConfig: () => Promise<void>
  fetchHistory: () => Promise<void>
  updateConfig: (config: Partial<SniperConfig>) => Promise<void>
  subscribeEvents: () => () => void
}

export const useSniperStore = create<SniperState>((set, get) => ({
  config: {
    enabled: false, chainId: 56, dex: 'pancakeswap', buyAmount: '0.05',
    slippageTolerance: 15, gasPriority: 'fast' as const, autoSellTarget: 2, stopLoss: 50,
    maxBuyTax: 10, maxSellTax: 10, honeypotCheck: true, autoExecute: false,
    priorityFee: 0.001, sellSlippage: 40, sellTimeout: 1000, trailingStopLoss: false,
    mintAuthorityRenounced: true, freezeAuthorityRenounced: true,
    lpBurnedRequired: false, immutableMetadata: false, socialsRequired: false,
    onlyPumpfunGraduated: false, top10HoldersMax: 100, bundledMax: 100,
    maxSameBlockBuys: 100, safetyCheckPeriod: 5, checkPoolSize: true, minPoolLiquidity: 5000,
  },
  status: {
    isRunning: false, chainId: 56, dex: 'pancakeswap',
    poolsDetected: 0, poolsScanned: 0, snipesExecuted: 0, snipesSuccessful: 0, totalPnl: 0, uptime: 0,
  },
  detectedPools: [],
  history: [],
  isLoading: false,
  error: null,

  start: async (config) => {
    set({ isLoading: true, error: null, detectedPools: [] })
    try {
      const result = await api.sniper.start(config)
      if (result.success) {
        set({ status: result.status, isLoading: false })
        return true
      } else {
        set({ error: result.error, isLoading: false })
        return false
      }
    } catch (error: any) {
      set({ error: error.message, isLoading: false })
      return false
    }
  },

  stop: async () => {
    set({ isLoading: true })
    try {
      await api.sniper.stop()
      set(state => ({ status: { ...state.status, isRunning: false }, isLoading: false }))
    } catch (error: any) {
      set({ error: error.message, isLoading: false })
    }
  },

  fetchStatus: async () => {
    try {
      const result = await api.sniper.getStatus()
      if (result.success) set({ status: result.status })
    } catch {}
  },

  fetchConfig: async () => {
    try {
      const result = await api.sniper.getConfig()
      if (result.success) set({ config: result.config })
    } catch {}
  },

  fetchHistory: async () => {
    try {
      const result = await api.sniper.getHistory()
      if (result.success) set({ history: result.history })
    } catch {}
  },

  updateConfig: async (config) => {
    try {
      const result = await api.sniper.setConfig(config)
      if (result.success) set({ config: result.config })
    } catch {}
  },

  subscribeEvents: () => {
    const unsubPool = api.sniper.onNewPool((pool: NewPoolEvent) => {
      // Only show pools from the currently selected chain
      const currentChain = get().config.chainId
      const poolChain = pool.chainId
      // Skip if pool is from a different chain (prevents BSC/Solana data mixing)
      if (poolChain !== undefined && currentChain !== undefined && poolChain !== currentChain) {
        return
      }
      set(state => ({
        detectedPools: [pool, ...state.detectedPools].slice(0, 100),
        status: { ...state.status, poolsDetected: state.status.poolsDetected + 1 },
      }))
    })

    const unsubSnipe = api.sniper.onSnipeExecuted((result: SnipeResult) => {
      set(state => ({
        history: [result, ...state.history].slice(0, 50),
        status: {
          ...state.status,
          snipesExecuted: state.status.snipesExecuted + 1,
          snipesSuccessful: result.success ? state.status.snipesSuccessful + 1 : state.status.snipesSuccessful,
        },
      }))
    })

    return () => { unsubPool(); unsubSnipe() }
  },
}))
