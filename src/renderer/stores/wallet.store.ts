// ============================================================
// Wallet Store — Zustand state management for wallet
// ============================================================

import { create } from 'zustand'

interface WalletInfo {
  id: string
  label: string
  evmAddress: string
  solanaAddress?: string
  createdAt: number
  importMethod: string
}

interface WalletState {
  wallets: WalletInfo[]
  activeWalletId: string | null
  activeAddress: string | null
  activeSolanaAddress: string | null
  isUnlocked: boolean
  isLoading: boolean
  balances: Record<string, string> // chainId -> balance
  error: string | null

  // Actions
  fetchWallets: () => Promise<void>
  fetchBalances: () => Promise<void>
  createWallet: (data: {
    label: string
    password: string
    method: 'private-key' | 'seed-phrase' | 'generate'
    privateKey?: string
    seedPhrase?: string
  }) => Promise<{ success: boolean; error?: string; seedPhrase?: string }>
  unlockVault: (password: string) => Promise<boolean>
  lockVault: () => Promise<void>
  setActiveWallet: (id: string) => Promise<void>
  deleteWallet: (id: string) => Promise<void>
  exportPrivateKey: (id: string) => Promise<{ success: boolean; privateKey?: string; error?: string }>
  clearError: () => void
}

export const useWalletStore = create<WalletState>((set, get) => ({
  wallets: [],
  activeWalletId: null,
  activeAddress: null,
  activeSolanaAddress: null,
  isUnlocked: false,
  isLoading: false,
  balances: {},
  error: null,

  fetchWallets: async () => {
    try {
      const api = (window as any).api
      if (!api?.wallet) return // Bridge not ready yet
      const result = await api.wallet.getAll()
      if (result.success) {
        set({ wallets: result.wallets })
      }
      const active = await api.wallet.getActive()
      if (active.success) {
        set({ activeWalletId: active.activeId, activeAddress: active.address })
      }
      // Also fetch Solana address
      const solResult = await api.wallet.getSolanaAddress().catch(() => ({ success: false }))
      if (solResult?.success && solResult.solanaAddress) {
        set({ activeSolanaAddress: solResult.solanaAddress })
      }
    } catch (error: any) {
      set({ error: error.message })
    }
  },

  fetchBalances: async () => {
    try {
      const api = (window as any).api
      if (!api?.wallet) return // Bridge not ready yet
      const result = await api.wallet.getBalances()
      if (result.success) {
        set({ balances: result.balances, activeAddress: result.address })
        // Backend now also returns solanaAddress
        if (result.solanaAddress) {
          set({ activeSolanaAddress: result.solanaAddress })
        }
      }
    } catch (error: any) {
      set({ error: error.message })
    }
  },

  createWallet: async (data) => {
    set({ isLoading: true, error: null })
    try {
      const api = (window as any).api
      if (!api?.wallet) throw new Error('Wallet bridge not ready — please try again')
      const result = await api.wallet.create(data)
      if (result.success) {
        set({ isUnlocked: true })
        await get().fetchWallets()
        await get().fetchBalances()
        return { success: true }
      } else {
        set({ error: result.error })
        return { success: false, error: result.error }
      }
    } catch (error: any) {
      set({ error: error.message })
      return { success: false, error: error.message }
    } finally {
      set({ isLoading: false })
    }
  },

  unlockVault: async (password) => {
    set({ isLoading: true, error: null })
    try {
      const api = (window as any).api
      if (!api?.wallet) throw new Error('Wallet bridge not ready — please try again')
      const result = await api.wallet.unlock(password)
      if (result.success) {
        set({ isUnlocked: true })
        await get().fetchWallets()
        await get().fetchBalances()
        return true
      } else {
        set({ error: result.error || 'Invalid password' })
        return false
      }
    } catch (error: any) {
      set({ error: error.message })
      return false
    } finally {
      set({ isLoading: false })
    }
  },

  lockVault: async () => {
    await (window as any).api?.wallet?.lock()
    set({ isUnlocked: false, balances: {} })
  },

  setActiveWallet: async (id) => {
    const api = (window as any).api
    if (!api?.wallet) return
    const result = await api.wallet.setActive(id)
    if (result.success) {
      set({ activeWalletId: id })
      const active = await api.wallet.getActive()
      if (active.success) {
        set({ activeAddress: active.address })
      }
      await get().fetchBalances()
    }
  },

  deleteWallet: async (id) => {
    const api = (window as any).api
    if (!api?.wallet) return
    const result = await api.wallet.delete(id)
    if (result.success) {
      await get().fetchWallets()
    }
  },

  clearError: () => set({ error: null }),

  exportPrivateKey: async (id: string) => {
    try {
      const api = (window as any).api
      if (!api) return { success: false, error: 'API not ready' }
      const result = await api.invoke('wallet:export-private-key', id)
      return result
    } catch (err: any) {
      return { success: false, error: err.message }
    }
  },
}))
