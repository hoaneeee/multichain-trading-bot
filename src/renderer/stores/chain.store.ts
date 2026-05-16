// ============================================================
// Chain Store — Zustand state management for chain connections
// ============================================================

import { create } from 'zustand'

interface ChainStatus {
  chainId: number
  name: string
  status: 'connected' | 'connecting' | 'disconnected' | 'error'
  latency: number | null
  blockNumber: number | null
  gasPrice: string | null
  rpcUrl?: string
}

interface ChainState {
  statuses: ChainStatus[]
  selectedChainId: number
  isLoading: boolean
  error: string | null

  // Actions
  fetchStatuses: () => Promise<void>
  connectChain: (chainId: number, customRpc?: string) => Promise<boolean>
  disconnectChain: (chainId: number) => Promise<void>
  setRpc: (chainId: number, url: string) => Promise<boolean>
  selectChain: (chainId: number) => void
  getGasPrice: (chainId: number) => Promise<string | null>
}

export const useChainStore = create<ChainState>((set, get) => ({
  statuses: [],
  selectedChainId: 1, // Ethereum by default
  isLoading: false,
  error: null,

  fetchStatuses: async () => {
    try {
      const result = await (window as any).api.chain.getStatus()
      if (result.success) {
        set({ statuses: result.statuses })
      }
    } catch (error: any) {
      set({ error: error.message })
    }
  },

  connectChain: async (chainId, customRpc) => {
    set({ isLoading: true })
    try {
      const result = await (window as any).api.chain.connect(chainId, customRpc)
      if (result.success) {
        await get().fetchStatuses()
        return true
      }
      set({ error: result.error })
      return false
    } catch (error: any) {
      set({ error: error.message })
      return false
    } finally {
      set({ isLoading: false })
    }
  },

  disconnectChain: async (chainId) => {
    await (window as any).api.chain.disconnect(chainId)
    await get().fetchStatuses()
  },

  setRpc: async (chainId, url) => {
    set({ isLoading: true })
    try {
      const result = await (window as any).api.chain.setRpc(chainId, url)
      if (result.success) {
        await get().fetchStatuses()
        return true
      }
      set({ error: result.error })
      return false
    } catch (error: any) {
      set({ error: error.message })
      return false
    } finally {
      set({ isLoading: false })
    }
  },

  selectChain: (chainId) => set({ selectedChainId: chainId }),

  getGasPrice: async (chainId) => {
    try {
      const result = await (window as any).api.chain.getGasPrice(chainId)
      return result.success ? result.gasPrice : null
    } catch {
      return null
    }
  },
}))
