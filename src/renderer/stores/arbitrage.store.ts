// ============================================================
// Arbitrage Store — Zustand state for arbitrage module
// ============================================================

import { create } from 'zustand'
import type { ArbConfig, ArbStatus, ArbOpportunity, ArbResult } from '@shared/types/arbitrage.types'

const api = (window as any).api

interface ArbState {
  config: ArbConfig
  status: ArbStatus
  opportunities: ArbOpportunity[]
  history: ArbResult[]
  isLoading: boolean
  error: string | null

  start: (config?: Partial<ArbConfig>) => Promise<boolean>
  stop: () => Promise<void>
  fetchStatus: () => Promise<void>
  fetchConfig: () => Promise<void>
  fetchOpportunities: () => Promise<void>
  fetchHistory: () => Promise<void>
  updateConfig: (config: Partial<ArbConfig>) => Promise<void>
  subscribeEvents: () => () => void
}

export const useArbStore = create<ArbState>((set, get) => ({
  config: {
    enabled: false, chainId: 56, dexPair: ['pancakeswap', 'biswap'] as [string, string],
    scanInterval: 10000, minProfitPercent: 0.3, minProfitUsd: 1.0,
    autoExecute: false, maxTradeSize: '0.5',
  },
  status: {
    isRunning: false, chainId: 56, dexPair: ['pancakeswap', 'biswap'] as [string, string],
    opportunitiesFound: 0, tradesExecuted: 0, tradesSuccessful: 0,
    totalProfit: 0, totalGasCost: 0, uptime: 0,
  },
  opportunities: [],
  history: [],
  isLoading: false,
  error: null,

  start: async (config) => {
    set({ isLoading: true, error: null, opportunities: [] })
    try {
      const result = await api.arbitrage.start(config)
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
      await api.arbitrage.stop()
      set(s => ({ status: { ...s.status, isRunning: false }, isLoading: false }))
    } catch (error: any) {
      set({ error: error.message, isLoading: false })
    }
  },

  fetchStatus: async () => {
    try {
      const r = await api.arbitrage.getStatus()
      if (r.success) set({ status: r.status })
    } catch {}
  },

  fetchConfig: async () => {
    try {
      const r = await api.arbitrage.getConfig()
      if (r.success) set({ config: r.config })
    } catch {}
  },

  fetchOpportunities: async () => {
    try {
      const r = await api.arbitrage.getOpportunities()
      if (r.success) set({ opportunities: r.opportunities })
    } catch {}
  },

  fetchHistory: async () => {
    try {
      const r = await api.arbitrage.getHistory()
      if (r.success) set({ history: r.history })
    } catch {}
  },

  updateConfig: async (config) => {
    try {
      const r = await api.arbitrage.setConfig(config)
      if (r.success) set({ config: r.config })
    } catch {}
  },

  subscribeEvents: () => {
    const unsubOpp = api.arbitrage.onOpportunity((opp: ArbOpportunity) => {
      set(s => {
        const existing = s.opportunities.findIndex(o => o.tokenSymbol === opp.tokenSymbol)
        const updated = [...s.opportunities]
        if (existing >= 0) updated[existing] = opp
        else updated.unshift(opp)
        return {
          opportunities: updated.slice(0, 50),
          status: { ...s.status, opportunitiesFound: s.status.opportunitiesFound + 1 },
        }
      })
    })

    return () => { unsubOpp() }
  },
}))
