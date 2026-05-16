import { ipcMain, BrowserWindow, Notification } from 'electron'
import { IPC_CHANNELS } from '@shared/ipc-channels'
import * as walletService from '../services/wallet.service'
import { chainManager } from '../services/chain-adapters'
import { sniperStrategy } from '../services/strategies/sniper.strategy'
import { solanaSniperStrategy } from '../services/strategies/sniper-solana.strategy'
import { arbitrageStrategy } from '../services/strategies/arbitrage.strategy'
import { mevStrategy } from '../services/strategies/mev.strategy'
import type { WalletCreateRequest } from '@shared/types/wallet.types'
import type { SniperConfig } from '@shared/types/sniper.types'
import type { ArbConfig } from '@shared/types/arbitrage.types'
import type { MEVConfig } from '@shared/types/mev.types'

// Helper: pick the right sniper strategy based on DEX/chain
let activeSniperIsSolana = false
function getActiveSniper() {
  return activeSniperIsSolana ? solanaSniperStrategy : sniperStrategy
}

/** Send a native desktop notification */
function sendDesktopNotification(title: string, body: string): void {
  try {
    if (Notification.isSupported()) {
      new Notification({ title: `VQuant — ${title}`, body, silent: false }).show()
    }
  } catch {}
}

export function registerIPCHandlers(_mainWindow: BrowserWindow): void {
  // ---- Wallet Handlers ----

  ipcMain.handle(IPC_CHANNELS.WALLET.CREATE, async (_event, data: WalletCreateRequest) => {
    try {
      if (!walletService.hasVault()) {
        walletService.initVault(data.password)
      }
      if (!walletService.isUnlocked()) {
        walletService.unlock(data.password)
      }
      const wallet = walletService.createWallet(data)
      return { success: true, wallet }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.WALLET.GET_ALL, async () => {
    try {
      const wallets = walletService.getAllWallets()
      return { success: true, wallets }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.WALLET.GET_ACTIVE, async () => {
    try {
      const activeId = walletService.getActiveWalletId()
      const address = walletService.getActiveAddress()
      return { success: true, activeId, address }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.WALLET.SET_ACTIVE, async (_event, id: string) => {
    try {
      walletService.setActiveWallet(id)
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.WALLET.DELETE, async (_event, id: string) => {
    try {
      const result = walletService.deleteWallet(id)
      return { success: result }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.WALLET.UNLOCK, async (_event, password: string) => {
    try {
      if (!walletService.hasVault()) {
        return { success: false, error: 'No vault found. Create a wallet first.' }
      }
      const result = walletService.unlock(password)
      return { success: result, error: result ? undefined : 'Invalid password' }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.WALLET.LOCK, async () => {
    walletService.lock()
    return { success: true }
  })

  ipcMain.handle('wallet:export-private-key', async (_event, id: string) => {
    try {
      const privateKey = walletService.getPrivateKey(id)
      return { success: true, privateKey }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.WALLET.IMPORT_KEY, async (_event, data: { privateKey: string; password: string; label?: string }) => {
    try {
      if (!walletService.hasVault()) {
        walletService.initVault(data.password)
      }
      if (!walletService.isUnlocked()) {
        walletService.unlock(data.password)
      }
      const wallet = walletService.createWallet({ method: 'private-key', privateKey: data.privateKey, password: data.password, label: data.label || 'Imported Wallet' })
      return { success: true, wallet }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.WALLET.IMPORT_SEED, async (_event, data: { seedPhrase: string; password: string; label?: string }) => {
    try {
      if (!walletService.hasVault()) {
        walletService.initVault(data.password)
      }
      if (!walletService.isUnlocked()) {
        walletService.unlock(data.password)
      }
      const wallet = walletService.createWallet({ method: 'seed-phrase', seedPhrase: data.seedPhrase, password: data.password, label: data.label || 'Imported Wallet' })
      return { success: true, wallet }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.WALLET.EXPORT_KEY, async (_event, walletId: string) => {
    try {
      const privateKey = walletService.getPrivateKey(walletId)
      return { success: true, privateKey }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('wallet:is-locked', async () => {
    return { success: true, isLocked: !walletService.isUnlocked() }
  })

  ipcMain.handle(IPC_CHANNELS.WALLET.GET_BALANCES, async () => {
    try {
      const address = walletService.getActiveAddress()
      if (!address) return { success: false, error: 'No active wallet' }

      const solAddress = walletService.getActiveSolanaAddress()
      const balances: Record<string, string> = {}
      const statuses = await chainManager.getAllStatus()

      for (const chain of statuses) {
        if (chain.status === 'connected') {
          try {
            // Use Solana address for Solana chain, EVM address for others
            const queryAddress = chain.chainId === -1 && solAddress ? solAddress : address
            balances[chain.chainId.toString()] = await chainManager.getBalance(chain.chainId, queryAddress)
          } catch {
            balances[chain.chainId.toString()] = '0'
          }
        }
      }
      return { success: true, address, solanaAddress: solAddress, balances }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.WALLET.GET_SPL_BALANCES, async () => {
    try {
      const address = walletService.getActiveAddress()
      if (!address) return { success: false, error: 'No active wallet' }

      const solAdapter = chainManager.getSolanaAdapter()
      if (!solAdapter || solAdapter.getStatus() !== 'connected') {
        return { success: true, tokens: [] }
      }

      // Use the proper Solana address from wallet
      const solAddress = walletService.getActiveSolanaAddress() || address
      const tokens = await solAdapter.getSPLTokenBalances(solAddress).catch(() => [])
      return { success: true, tokens }
    } catch (error: any) {
      return { success: false, error: error.message, tokens: [] }
    }
  })

  ipcMain.handle(IPC_CHANNELS.WALLET.GET_SOLANA_ADDRESS, async () => {
    try {
      const solanaAddress = walletService.getActiveSolanaAddress()
      return { success: true, solanaAddress }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.WALLET.SEND_TX, async (_event, data: { chainId: number; toAddress: string; amount: string }) => {
    try {
      let result: { success: boolean; txHash?: string; error?: string }
      if (data.chainId === -1) {
        // Solana
        result = await walletService.sendSolanaTransaction(data.toAddress, parseFloat(data.amount))
      } else {
        // EVM
        result = await walletService.sendEvmTransaction(data.chainId, data.toAddress, data.amount)
      }
      if (result.success) {
        sendDesktopNotification('Transaction Sent', `TX: ${result.txHash?.slice(0, 16)}...`)
      }
      return result
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.WALLET.GET_ERC20_BALANCES, async () => {
    try {
      const address = walletService.getActiveAddress()
      if (!address) return { success: false, error: 'No active wallet' }

      const statuses = await chainManager.getAllStatus()
      const allTokens: Array<{
        chainId: number; chainName: string; address: string; symbol: string;
        name: string; decimals: number; balance: string; balanceFormatted: string;
      }> = []

      for (const chain of statuses) {
        if (chain.status === 'connected' && chain.chainId > 0) {
          try {
            const adapter = chainManager.getEVMAdapter(chain.chainId)
            if (adapter && typeof adapter.getERC20Balances === 'function') {
              const tokens = await adapter.getERC20Balances(address)
              for (const token of tokens) {
                allTokens.push({ ...token, chainId: chain.chainId, chainName: chain.name })
              }
            }
          } catch { /* skip chain */ }
        }
      }

      return { success: true, tokens: allTokens }
    } catch (error: any) {
      return { success: false, error: error.message, tokens: [] }
    }
  })

  // ---- Chain Handlers ----

  ipcMain.handle(IPC_CHANNELS.CHAIN.CONNECT, async (_event, chainId: number, customRpc?: string) => {
    try {
      await chainManager.connect(chainId, customRpc)
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.CHAIN.DISCONNECT, async (_event, chainId: number) => {
    try {
      await chainManager.disconnect(chainId)
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.CHAIN.GET_STATUS, async () => {
    try {
      const statuses = await chainManager.getAllStatus()
      return { success: true, statuses }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.CHAIN.SET_RPC, async (_event, chainId: number, url: string) => {
    try {
      await chainManager.disconnect(chainId)
      await chainManager.connect(chainId, url)
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.CHAIN.GET_GAS_PRICE, async (_event, chainId: number) => {
    try {
      const adapter = chainManager.getAdapter(chainId)
      if (!adapter) return { success: false, error: 'Chain not found' }
      const gasPrice = await adapter.getGasPrice()
      return { success: true, gasPrice }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  // ---- Sniper Handlers (auto-routes EVM vs Solana) ----

  sniperStrategy.setMainWindow(_mainWindow)
  solanaSniperStrategy.setMainWindow(_mainWindow)

  ipcMain.handle(IPC_CHANNELS.SNIPER.START, async (_event, config?: Partial<SniperConfig>) => {
    try {
      // Detect which strategy to use based on DEX
      const dex = config?.dex || 'pancakeswap'
      const isSolana = dex === 'raydium' || config?.chainId === -1
      activeSniperIsSolana = isSolana

      // 🔴 CRITICAL FIX: Stop both strategies before starting to prevent "ghost" snipers
      // running in the background and polluting logs/UI
      await sniperStrategy.stop()
      await solanaSniperStrategy.stop()

      const strategy = getActiveSniper()
      await strategy.start(config || undefined)
      sendDesktopNotification('Coin Sniper', `Sniper started on ${isSolana ? 'Solana (Raydium)' : dex} — scanning...`)
      return { success: true, status: strategy.getStatus() }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.SNIPER.STOP, async () => {
    try {
      await getActiveSniper().stop()
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.SNIPER.GET_STATUS, async () => {
    return { success: true, status: getActiveSniper().getStatus() }
  })

  ipcMain.handle(IPC_CHANNELS.SNIPER.GET_CONFIG, async () => {
    return { success: true, config: getActiveSniper().getConfig() }
  })

  ipcMain.handle(IPC_CHANNELS.SNIPER.SET_CONFIG, async (_event, config: Partial<SniperConfig>) => {
    // Check if switching to Solana
    if (config.dex === 'raydium' || config.chainId === -1) {
      activeSniperIsSolana = true
    } else if (config.dex && config.dex !== 'raydium') {
      activeSniperIsSolana = false
    }
    getActiveSniper().setConfig(config)
    return { success: true, config: getActiveSniper().getConfig() }
  })

  ipcMain.handle(IPC_CHANNELS.SNIPER.GET_HISTORY, async () => {
    return { success: true, history: getActiveSniper().getHistory() }
  })

  // ---- Arbitrage Handlers ----

  arbitrageStrategy.setMainWindow(_mainWindow)

  ipcMain.handle(IPC_CHANNELS.ARBITRAGE.START, async (_event, config?: Partial<ArbConfig>) => {
    try {
      await arbitrageStrategy.start(config || undefined)
      sendDesktopNotification('Arbitrage Engine', 'Scanner started — scanning for cross-DEX opportunities...')
      return { success: true, status: arbitrageStrategy.getStatus() }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.ARBITRAGE.STOP, async () => {
    try {
      await arbitrageStrategy.stop()
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.ARBITRAGE.GET_STATUS, async () => {
    return { success: true, status: arbitrageStrategy.getStatus() }
  })

  ipcMain.handle(IPC_CHANNELS.ARBITRAGE.GET_CONFIG, async () => {
    return { success: true, config: arbitrageStrategy.getConfig() }
  })

  ipcMain.handle(IPC_CHANNELS.ARBITRAGE.SET_CONFIG, async (_event, config: Partial<ArbConfig>) => {
    arbitrageStrategy.setConfig(config)
    return { success: true, config: arbitrageStrategy.getConfig() }
  })

  ipcMain.handle(IPC_CHANNELS.ARBITRAGE.GET_OPPORTUNITIES, async () => {
    return { success: true, opportunities: arbitrageStrategy.getOpportunities() }
  })

  ipcMain.handle(IPC_CHANNELS.ARBITRAGE.GET_HISTORY, async () => {
    return { success: true, history: arbitrageStrategy.getHistory() }
  })

  // ---- MEV Handlers ----

  mevStrategy.setMainWindow(_mainWindow)

  ipcMain.handle(IPC_CHANNELS.MEV.START, async (_event, config?: Partial<MEVConfig>) => {
    try {
      await mevStrategy.start(config || undefined)
      sendDesktopNotification('MEV Module', 'Monitoring started — watching mempool for targets...')
      return { success: true, status: mevStrategy.getStatus() }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.MEV.STOP, async () => {
    try {
      await mevStrategy.stop()
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle(IPC_CHANNELS.MEV.GET_STATUS, async () => {
    return { success: true, status: mevStrategy.getStatus() }
  })

  ipcMain.handle(IPC_CHANNELS.MEV.GET_CONFIG, async () => {
    return { success: true, config: mevStrategy.getConfig() }
  })

  ipcMain.handle(IPC_CHANNELS.MEV.SET_CONFIG, async (_event, config: Partial<MEVConfig>) => {
    mevStrategy.setConfig(config)
    return { success: true, config: mevStrategy.getConfig() }
  })

  ipcMain.handle(IPC_CHANNELS.MEV.GET_HISTORY, async () => {
    return { success: true, history: mevStrategy.getHistory() }
  })

  // ---- Notification Handler ----
  ipcMain.handle('app:send-notification', async (_event, title: string, body: string) => {
    sendDesktopNotification(title, body)
    return { success: true }
  })

  // ---- Price / Chart Handlers ----

  ipcMain.handle(IPC_CHANNELS.PRICE.GET_HISTORY, async (_event, _token: string, _timeframe: string) => {
    // Return empty data — charts use external DexScreener/TradingView widgets
    return { success: true, candles: [] }
  })

  ipcMain.handle(IPC_CHANNELS.PRICE.GET_INDICATORS, async (_event, _token: string) => {
    return { success: true, indicators: {} }
  })

  ipcMain.handle(IPC_CHANNELS.PRICE.SUBSCRIBE, async (_event, _token: string) => {
    return { success: true }
  })

  ipcMain.handle(IPC_CHANNELS.PRICE.UNSUBSCRIBE, async (_event, _token: string) => {
    return { success: true }
  })

  console.log('[IPC] All handlers registered (wallet + chain + sniper + arb + mev + price + notifications)')
}
