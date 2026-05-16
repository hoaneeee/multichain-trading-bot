// ============================================================
// MEV Store — Zustand state for MEV module
// ============================================================

import { create } from 'zustand'
import type { MEVConfig, MEVStatus, PendingTx, MEVResult, MEVStrategy } from '@shared/types/mev.types'

const api = (window as any).api

interface MEVState {
  config: MEVConfig
  status: MEVStatus
  pendingTxs: PendingTx[]
  history: MEVResult[]
  isLoading: boolean
  error: string | null

  start: (config?: Partial<MEVConfig>) => Promise<boolean>
  stop: () => Promise<void>
  fetchStatus: () => Promise<void>
  fetchConfig: () => Promise<void>
  fetchHistory: () => Promise<void>
  updateConfig: (config: Partial<MEVConfig>) => Promise<void>
  subscribeEvents: () => () => void
}

export const useMEVStore = create<MEVState>((set, get) => ({
  config: {
    enabled: false, chainId: 1, strategy: 'frontrun' as MEVStrategy,
    gasMultiplier: 1.5, minTargetValueUsd: 5000,
    autoExecute: false, maxGasCostUsd: 50, targetDexs: ['uniswap-v2'],
    mintAuthorityRenounced: true, freezeAuthorityRenounced: true,
    honeypotCheck: true, minTargetLiquidity: 5000,
    maxPriceImpact: 5, maxSlippage: 15,
  },
  status: {
    isRunning: false, strategy: 'frontrun' as MEVStrategy, chainId: 1,
    pendingTxsMonitored: 0, targetsDetected: 0,
    executionsAttempted: 0, executionsSuccessful: 0,
    totalProfit: 0, totalGasCost: 0, uptime: 0,
  },
  pendingTxs: [],
  history: [],
  isLoading: false,
  error: null,

  start: async (config) => {
    set({ isLoading: true, error: null })
    try {
      const r = await api.mev.start(config)
      if (r.success) {
        set({ status: r.status, isLoading: false })
        return true
      } else {
        set({ error: r.error, isLoading: false })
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
      await api.mev.stop()
      set(s => ({ status: { ...s.status, isRunning: false }, isLoading: false }))
    } catch (error: any) {
      set({ error: error.message, isLoading: false })
    }
  },

  fetchStatus: async () => {
    try {
      const r = await api.mev.getStatus()
      if (r.success) set({ status: r.status })
    } catch {}
  },

  fetchConfig: async () => {
    try {
      const r = await api.mev.getConfig()
      if (r.success) set({ config: r.config })
    } catch {}
  },

  fetchHistory: async () => {
    try {
      const r = await api.mev.getHistory()
      if (r.success) set({ history: r.history })
    } catch {}
  },

  updateConfig: async (config) => {
    try {
      const r = await api.mev.setConfig(config)
      if (r.success) set({ config: r.config })
    } catch {}
  },

  subscribeEvents: () => {
    // Live pending tx feed
    const unsubPending = api.mev.onPendingTx((tx: PendingTx) => {
      set(s => ({
        pendingTxs: [tx, ...s.pendingTxs].slice(0, 30),
        status: { ...s.status, pendingTxsMonitored: s.status.pendingTxsMonitored + 1 },
      }))
    })

    return () => { unsubPending() }
  },
}))
