// ============================================================
// Preload Script — Secure IPC Bridge via contextBridge
// ============================================================

import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS } from '@shared/ipc-channels'

// Expose a safe, typed API to the renderer process
const api = {
  // ---- Window Controls ----
  minimize: () => ipcRenderer.send(IPC_CHANNELS.APP.MINIMIZE),
  maximize: () => ipcRenderer.send(IPC_CHANNELS.APP.MAXIMIZE),
  close: () => ipcRenderer.send(IPC_CHANNELS.APP.CLOSE),

  // ---- Wallet ----
  wallet: {
    create: (data: unknown) => ipcRenderer.invoke(IPC_CHANNELS.WALLET.CREATE, data),
    importKey: (data: unknown) => ipcRenderer.invoke(IPC_CHANNELS.WALLET.IMPORT_KEY, data),
    importSeed: (data: unknown) => ipcRenderer.invoke(IPC_CHANNELS.WALLET.IMPORT_SEED, data),
    getAll: () => ipcRenderer.invoke(IPC_CHANNELS.WALLET.GET_ALL),
    getActive: () => ipcRenderer.invoke(IPC_CHANNELS.WALLET.GET_ACTIVE),
    setActive: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.WALLET.SET_ACTIVE, id),
    delete: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.WALLET.DELETE, id),
    unlock: (password: string) => ipcRenderer.invoke(IPC_CHANNELS.WALLET.UNLOCK, password),
    lock: () => ipcRenderer.invoke(IPC_CHANNELS.WALLET.LOCK),
    getBalances: () => ipcRenderer.invoke(IPC_CHANNELS.WALLET.GET_BALANCES),
    getSPLBalances: () => ipcRenderer.invoke(IPC_CHANNELS.WALLET.GET_SPL_BALANCES),
    sendTx: (data: { chainId: number; toAddress: string; amount: string }) =>
      ipcRenderer.invoke(IPC_CHANNELS.WALLET.SEND_TX, data),
    getSolanaAddress: () => ipcRenderer.invoke(IPC_CHANNELS.WALLET.GET_SOLANA_ADDRESS),
    getERC20Balances: () => ipcRenderer.invoke(IPC_CHANNELS.WALLET.GET_ERC20_BALANCES),
  },

  // ---- Generic event helpers ----
  invoke: (channel: string, ...args: any[]) => ipcRenderer.invoke(channel, ...args),
  on: (channel: string, cb: (...args: any[]) => void) => {
    ipcRenderer.on(channel, cb)
  },
  removeListener: (channel: string, cb: (...args: any[]) => void) => {
    ipcRenderer.removeListener(channel, cb)
  },

  // ---- Chain ----
  chain: {
    connect: (chainId: number, customRpc?: string) => ipcRenderer.invoke(IPC_CHANNELS.CHAIN.CONNECT, chainId, customRpc),
    disconnect: (chainId: number) => ipcRenderer.invoke(IPC_CHANNELS.CHAIN.DISCONNECT, chainId),
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.CHAIN.GET_STATUS),
    setRpc: (chainId: number, url: string) => ipcRenderer.invoke(IPC_CHANNELS.CHAIN.SET_RPC, chainId, url),
    getGasPrice: (chainId: number) => ipcRenderer.invoke(IPC_CHANNELS.CHAIN.GET_GAS_PRICE, chainId),
    onNewBlock: (cb: (data: unknown) => void) => {
      const listener = (_: unknown, data: unknown) => cb(data)
      ipcRenderer.on(IPC_CHANNELS.CHAIN.ON_NEW_BLOCK, listener)
      return () => ipcRenderer.removeListener(IPC_CHANNELS.CHAIN.ON_NEW_BLOCK, listener)
    },
  },

  // ---- Sniper ----
  sniper: {
    start: (config: unknown) => ipcRenderer.invoke(IPC_CHANNELS.SNIPER.START, config),
    stop: () => ipcRenderer.invoke(IPC_CHANNELS.SNIPER.STOP),
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.SNIPER.GET_STATUS),
    getConfig: () => ipcRenderer.invoke(IPC_CHANNELS.SNIPER.GET_CONFIG),
    setConfig: (config: unknown) => ipcRenderer.invoke(IPC_CHANNELS.SNIPER.SET_CONFIG, config),
    getHistory: () => ipcRenderer.invoke(IPC_CHANNELS.SNIPER.GET_HISTORY),
    onNewPool: (cb: (data: unknown) => void) => {
      const listener = (_: unknown, data: unknown) => cb(data)
      ipcRenderer.on(IPC_CHANNELS.SNIPER.ON_NEW_POOL, listener)
      return () => ipcRenderer.removeListener(IPC_CHANNELS.SNIPER.ON_NEW_POOL, listener)
    },
    onSnipeExecuted: (cb: (data: unknown) => void) => {
      const listener = (_: unknown, data: unknown) => cb(data)
      ipcRenderer.on(IPC_CHANNELS.SNIPER.ON_SNIPE_EXECUTED, listener)
      return () => ipcRenderer.removeListener(IPC_CHANNELS.SNIPER.ON_SNIPE_EXECUTED, listener)
    },
  },

  // ---- Arbitrage ----
  arbitrage: {
    start: (config: unknown) => ipcRenderer.invoke(IPC_CHANNELS.ARBITRAGE.START, config),
    stop: () => ipcRenderer.invoke(IPC_CHANNELS.ARBITRAGE.STOP),
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.ARBITRAGE.GET_STATUS),
    getConfig: () => ipcRenderer.invoke(IPC_CHANNELS.ARBITRAGE.GET_CONFIG),
    setConfig: (config: unknown) => ipcRenderer.invoke(IPC_CHANNELS.ARBITRAGE.SET_CONFIG, config),
    getOpportunities: () => ipcRenderer.invoke(IPC_CHANNELS.ARBITRAGE.GET_OPPORTUNITIES),
    getHistory: () => ipcRenderer.invoke(IPC_CHANNELS.ARBITRAGE.GET_HISTORY),
    onOpportunity: (cb: (data: unknown) => void) => {
      const listener = (_: unknown, data: unknown) => cb(data)
      ipcRenderer.on(IPC_CHANNELS.ARBITRAGE.ON_OPPORTUNITY, listener)
      return () => ipcRenderer.removeListener(IPC_CHANNELS.ARBITRAGE.ON_OPPORTUNITY, listener)
    },
  },

  // ---- MEV ----
  mev: {
    start: (config: unknown) => ipcRenderer.invoke(IPC_CHANNELS.MEV.START, config),
    stop: () => ipcRenderer.invoke(IPC_CHANNELS.MEV.STOP),
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.MEV.GET_STATUS),
    getConfig: () => ipcRenderer.invoke(IPC_CHANNELS.MEV.GET_CONFIG),
    setConfig: (config: unknown) => ipcRenderer.invoke(IPC_CHANNELS.MEV.SET_CONFIG, config),
    getHistory: () => ipcRenderer.invoke(IPC_CHANNELS.MEV.GET_HISTORY),
    onPendingTx: (cb: (data: unknown) => void) => {
      const listener = (_: unknown, data: unknown) => cb(data)
      ipcRenderer.on(IPC_CHANNELS.MEV.ON_PENDING_TX, listener)
      return () => ipcRenderer.removeListener(IPC_CHANNELS.MEV.ON_PENDING_TX, listener)
    },
  },

  // ---- Price ----
  price: {
    getHistory: (token: string, timeframe: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.PRICE.GET_HISTORY, token, timeframe),
    getIndicators: (token: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.PRICE.GET_INDICATORS, token),
    subscribe: (token: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.PRICE.SUBSCRIBE, token),
    unsubscribe: (token: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.PRICE.UNSUBSCRIBE, token),
    onPriceUpdate: (cb: (data: unknown) => void) => {
      const listener = (_: unknown, data: unknown) => cb(data)
      ipcRenderer.on(IPC_CHANNELS.PRICE.ON_PRICE_UPDATE, listener)
      return () => ipcRenderer.removeListener(IPC_CHANNELS.PRICE.ON_PRICE_UPDATE, listener)
    },
  },
}

contextBridge.exposeInMainWorld('api', api)

// Type declaration for renderer
export type ElectronAPI = typeof api
