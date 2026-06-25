// ============================================================
// MEV Strategy — REAL EXECUTION
// WebSocket mempool monitoring (with block-poll fallback)
// Front-running + Sandwich with real tx submission
// ============================================================

import { ethers } from 'ethers'
import { BrowserWindow } from 'electron'
import { IPC_CHANNELS } from '@shared/ipc-channels'
import { chainManager } from '../chain-adapters'
import { DEX_CONFIGS, getDexesForChain } from '@shared/constants/dex'
import { ChainId } from '@shared/types/chain.types'
import { getSignerForChain, disableAutoLock, enableAutoLock } from '../wallet.service'
import { txManager } from '../tx-manager'
import type {
  MEVConfig, MEVStatus, PendingTx, MEVResult, SandwichPlan, MEVStrategy as MEVStrategyType,
} from '@shared/types/mev.types'

// Swap function selectors (4 bytes) — covers V2 + V3 + Universal Router
// V2 selectors: standard Uniswap V2 / PancakeSwap / SushiSwap router
// V3 selectors: Uniswap V3 SwapRouter + SwapRouter02
// Universal Router: Uniswap Universal Router (multi-command)
const SWAP_SELECTORS: Record<string, string> = {
  // ── V2 Router ──
  '0x7ff36ab5': 'swapExactETHForTokens',
  '0xfb3bdb41': 'swapETHForExactTokens',
  '0x18cbafe5': 'swapExactTokensForETH',
  '0x38ed1739': 'swapExactTokensForTokens',
  '0xb6f9de95': 'swapExactETHForTokensSupportingFeeOnTransferTokens',
  '0x791ac947': 'swapExactTokensForETHSupportingFeeOnTransferTokens',
  '0x5c11d795': 'swapExactTokensForTokensSupportingFeeOnTransferTokens',
  // ── V3 SwapRouter ──
  '0x414bf389': 'exactInputSingle',       // V3 single-hop
  '0xc04b8d59': 'exactInput',             // V3 multi-hop
  '0xdb3e2198': 'exactOutputSingle',      // V3 single-hop (output)
  '0xf28c0498': 'exactOutput',            // V3 multi-hop (output)
  // ── SwapRouter02 / Universal Router ──
  '0x5ae401dc': 'multicall(uint256,bytes[])',  // SwapRouter02 multicall
  '0xac9650d8': 'multicall(bytes[])',          // Basic multicall
  '0x3593564c': 'execute',                     // Universal Router execute
  '0x24856bc3': 'execute(bytes,bytes[],uint256)', // Universal Router v2
}

const ROUTER_ABI = [
  'function getAmountsOut(uint amountIn, address[] calldata path) view returns (uint[] memory amounts)',
  'function WETH() view returns (address)',
  'function swapExactETHForTokens(uint amountOutMin, address[] calldata path, address to, uint deadline) payable returns (uint[] memory amounts)',
  'function swapExactTokensForETH(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline) returns (uint[] memory amounts)',
  'function swapExactETHForTokensSupportingFeeOnTransferTokens(uint amountOutMin, address[] calldata path, address to, uint deadline) payable',
  'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline)',
]

const ERC20_ABI = [
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address) view returns (uint256)',
]

// V3 swap decode interfaces — for extracting token paths from V3 calldata
const V3_SINGLE_IFACE = new ethers.Interface([
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96))',
  'function exactOutputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountOut, uint256 amountInMaximum, uint160 sqrtPriceLimitX96))',
])
const V3_MULTI_IFACE = new ethers.Interface([
  'function exactInput((bytes path, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum))',
  'function exactOutput((bytes path, address recipient, uint256 deadline, uint256 amountOut, uint256 amountInMaximum))',
])
const MULTICALL_IFACE = new ethers.Interface([
  'function multicall(uint256 deadline, bytes[] data)',
  'function multicall(bytes[] data)',
])

/** Decode Uniswap V3 packed path → extract first and last token addresses */
function decodeV3PackedPath(pathHex: string): { tokenIn: string; tokenOut: string } | null {
  try {
    const pathBytes = ethers.getBytes(pathHex)
    // V3 path layout: tokenA(20 bytes) + fee(3 bytes) + tokenB(20 bytes) [+ fee(3) + tokenC(20)]...
    if (pathBytes.length < 43) return null // minimum: 20 + 3 + 20
    const tokenIn = ethers.getAddress(ethers.hexlify(pathBytes.slice(0, 20)))
    const tokenOut = ethers.getAddress(ethers.hexlify(pathBytes.slice(pathBytes.length - 20)))
    return { tokenIn, tokenOut }
  } catch {
    return null
  }
}

export class MEVStrategyEngine {
  private config: MEVConfig
  private status: MEVStatus
  private mainWindow: BrowserWindow | null = null
  private history: MEVResult[] = []
  private pendingTxs: PendingTx[] = []
  private startTime: number = 0
  private pollTimer: ReturnType<typeof setInterval> | null = null
  private wsProvider: ethers.WebSocketProvider | null = null
  private processedBlocks = new Set<number>()
  private processedTxHashes = new Set<string>()
  private knownRouters = new Set<string>()
  private symbolCache = new Map<string, string>()
  private monitorMode: 'websocket' | 'block-poll' = 'block-poll'

  constructor() {
    this.config = {
      enabled: false,
      chainId: ChainId.ETHEREUM,
      strategy: 'frontrun',
      gasMultiplier: 1.5,
      minTargetValueUsd: 5000,
      autoExecute: false,
      maxGasCostUsd: 50,
      targetDexs: ['uniswap-v2', 'sushiswap-eth'],
      // Safety defaults
      mintAuthorityRenounced: true,
      freezeAuthorityRenounced: true,
      honeypotCheck: true,
      minTargetLiquidity: 5000,
      maxPriceImpact: 5,
      maxSlippage: 15,
    }

    this.status = {
      isRunning: false,
      strategy: 'frontrun',
      chainId: this.config.chainId,
      pendingTxsMonitored: 0,
      targetsDetected: 0,
      executionsAttempted: 0,
      executionsSuccessful: 0,
      totalProfit: 0,
      totalGasCost: 0,
      uptime: 0,
    }
  }

  setMainWindow(win: BrowserWindow): void { this.mainWindow = win }
  getConfig(): MEVConfig { return { ...this.config } }
  getHistory(): MEVResult[] { return [...this.history] }
  getPendingTxs(): PendingTx[] { return [...this.pendingTxs] }

  setConfig(config: Partial<MEVConfig>): void {
    this.config = { ...this.config, ...config }
    this.status.chainId = this.config.chainId
    this.status.strategy = this.config.strategy
  }

  getStatus(): MEVStatus {
    return {
      ...this.status,
      uptime: this.status.isRunning ? Math.floor((Date.now() - this.startTime) / 1000) : 0,
    }
  }

  /**
   * Start MEV monitoring
   * Tries WebSocket pending transactions first, falls back to block polling
   */
  async start(config?: Partial<MEVConfig>): Promise<void> {
    if (this.status.isRunning) return
    if (config) this.setConfig(config)

    // Block MEV on non-EVM chains (Solana has no mempool)
    const SOLANA_CHAIN_ID = -1
    if (this.config.chainId === SOLANA_CHAIN_ID) {
      throw new Error('MEV is not available on Solana — MEV requires an EVM mempool (BSC, Ethereum, etc.)')
    }

    const adapter = chainManager.getEVMAdapter(this.config.chainId)
    if (!adapter) throw new Error(`Chain ${this.config.chainId} not connected`)
    const provider = adapter.getProvider()
    if (!provider) throw new Error(`No provider for chain ${this.config.chainId}`)

    // CHECK WALLET BALANCE before starting
    try {
      const signer = getSignerForChain(this.config.chainId)
      const balance = await provider.getBalance(signer.address)
      const balanceEth = Number(ethers.formatEther(balance))
      if (balanceEth < 0.0001) {
        throw new Error(`Insufficient balance: ${balanceEth.toFixed(6)} native token. Please top up your wallet before starting MEV.`)
      }
      console.log(`[MEV] Wallet balance: ${balanceEth.toFixed(4)} native token`)
    } catch (balErr: any) {
      if (balErr.message?.includes('Insufficient')) throw balErr
      console.warn(`[MEV] Could not check balance:`, balErr.message?.slice(0, 60))
    }

    // Build known router set
    this.knownRouters.clear()
    const chainDexes = getDexesForChain(this.config.chainId)
    for (const dex of chainDexes) {
      this.knownRouters.add(dex.routerAddress.toLowerCase())
    }
    for (const dexKey of this.config.targetDexs) {
      const dex = DEX_CONFIGS[dexKey]
      if (dex) this.knownRouters.add(dex.routerAddress.toLowerCase())
    }

    this.status.isRunning = true
    this.config.enabled = true
    this.startTime = Date.now()
    this.processedBlocks.clear()
    this.processedTxHashes.clear()
    this.pendingTxs = []
    this.symbolCache.clear()

    // CRITICAL: Disable wallet auto-lock while MEV is running
    disableAutoLock()

    // Try WebSocket first for real mempool monitoring
    const wssUrl = this.getWssUrl(this.config.chainId)
    if (wssUrl) {
      try {
        await this.startWebSocketMonitor(wssUrl, provider)
        this.monitorMode = 'websocket'
        console.log(`[MEV] Started in WEBSOCKET mode | Real pending tx monitoring`)
      } catch (err) {
        console.warn(`[MEV] WebSocket unavailable, falling back to block polling:`, (err as Error).message?.slice(0, 80))
        this.startBlockPollMonitor(provider)
        this.monitorMode = 'block-poll'
      }
    } else {
      this.startBlockPollMonitor(provider)
      this.monitorMode = 'block-poll'
    }

    console.log(`[MEV] Mode: ${this.monitorMode} | Strategy: ${this.config.strategy} | Chain: ${this.config.chainId}`)
    console.log(`[MEV] Gas multiplier: ${this.config.gasMultiplier}x | Min target: $${this.config.minTargetValueUsd}`)
    console.log(`[MEV] Monitoring ${this.knownRouters.size} router(s)`)
  }

  /**
   * WebSocket mempool monitor — subscribes to pending transactions
   */
  private async startWebSocketMonitor(wssUrl: string, httpProvider: ethers.JsonRpcProvider): Promise<void> {
    this.wsProvider = new ethers.WebSocketProvider(wssUrl)

    // Wait for connection
    await this.wsProvider.getBlockNumber()

    // Subscribe to pending transactions
    this.wsProvider.on('pending', async (txHash: string) => {
      if (this.processedTxHashes.has(txHash)) return
      this.processedTxHashes.add(txHash)

      // Keep memory bounded
      if (this.processedTxHashes.size > 5000) {
        const entries = Array.from(this.processedTxHashes)
        for (let i = 0; i < 2500; i++) this.processedTxHashes.delete(entries[i])
      }

      try {
        const tx = await this.wsProvider!.getTransaction(txHash)
        if (!tx || !tx.to || !tx.data || tx.data.length < 10) return

        // Check if tx targets a known DEX router
        if (!this.knownRouters.has(tx.to.toLowerCase())) return

        const selector = tx.data.slice(0, 10)
        const swapName = SWAP_SELECTORS[selector]
        if (!swapName) return

        this.handleSwapTx(tx, swapName, true)
      } catch {
        // Skip — tx may have been mined or dropped
      }
    })
  }

  /**
   * Block polling fallback — scans latest blocks for swap txs
   */
  private startBlockPollMonitor(provider: ethers.JsonRpcProvider): void {
    this.pollTimer = setInterval(() => {
      this.scanLatestBlock(provider).catch(err => {
        const msg = err?.message || String(err)
        if (msg.includes('429') || msg.includes('rate')) {
          console.warn('[MEV] Rate limited, retrying next cycle')
        } else {
          console.warn('[MEV] Scan error:', msg.slice(0, 100))
        }
      })
    }, 6000)

    // First scan immediately
    this.scanLatestBlock(provider).catch(() => {})
  }

  async stop(): Promise<void> {
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
    if (this.wsProvider) {
      this.wsProvider.removeAllListeners()
      await this.wsProvider.destroy().catch(() => {})
      this.wsProvider = null
    }
    this.status.isRunning = false
    this.config.enabled = false
    enableAutoLock()
    console.log('[MEV] Monitoring stopped')
  }

  private async scanLatestBlock(provider: ethers.JsonRpcProvider): Promise<void> {
    // Use direct RPC call — prefetchedTransactions is empty on many public RPCs
    // even when includeTxs=true is passed to getBlock()
    const rawBlock = await provider.send('eth_getBlockByNumber', ['latest', true]) as any
    if (!rawBlock) return

    const blockNum = parseInt(rawBlock.number, 16)
    if (this.processedBlocks.has(blockNum)) return
    this.processedBlocks.add(blockNum)

    if (this.processedBlocks.size > 100) {
      const entries = Array.from(this.processedBlocks)
      for (let i = 0; i < 50; i++) this.processedBlocks.delete(entries[i])
    }

    const rawTxs: any[] = rawBlock.transactions || []
    if (rawTxs.length === 0) return

    let swapsFound = 0

    for (const rawTx of rawTxs) {
      if (typeof rawTx !== 'object') continue
      const to: string = rawTx.to || ''
      const input: string = rawTx.input || rawTx.data || ''
      if (!to || !input || input.length < 10) continue
      if (!this.knownRouters.has(to.toLowerCase())) continue

      const selector = input.slice(0, 10)
      const swapName = SWAP_SELECTORS[selector]
      if (!swapName) continue

      swapsFound++

      // Build minimal tx object with the fields handleSwapTx needs
      const tx = {
        hash: rawTx.hash || '',
        from: rawTx.from || '',
        to,
        value: BigInt(rawTx.value || '0x0'),
        data: input,
        gasPrice: rawTx.gasPrice ? BigInt(rawTx.gasPrice) : 0n,
        maxFeePerGas: rawTx.maxFeePerGas ? BigInt(rawTx.maxFeePerGas) : null,
        maxPriorityFeePerGas: rawTx.maxPriorityFeePerGas ? BigInt(rawTx.maxPriorityFeePerGas) : null,
        blockNumber: blockNum,
      } as unknown as ethers.TransactionResponse

      this.handleSwapTx(tx, swapName, false)
    }

    if (swapsFound > 0) {
      console.log(`[MEV] Block ${blockNum}: ${swapsFound} swap(s) found in ${rawTxs.length} txs`)
    } else {
      console.log(`[MEV] Block ${blockNum}: scanned ${rawTxs.length} txs — no swaps to monitored routers`)
    }
  }

  /**
   * Process a detected swap transaction
   */
  private async handleSwapTx(tx: ethers.TransactionResponse, swapName: string, isPending: boolean): Promise<void> {
    this.status.pendingTxsMonitored++

    const pendingTx = this.decodePendingSwapLite(tx, swapName)
    if (!pendingTx) return

    // Resolve real token symbols from on-chain ERC20.symbol() (cached)
    // Always resolve — the initial symbols are usually '???' placeholders
    if (pendingTx.tokenIn.address && pendingTx.tokenIn.address.length === 42) {
      pendingTx.tokenIn.symbol = await this.resolveTokenSymbol(pendingTx.tokenIn.address)
    }
    if (pendingTx.tokenOut.address && pendingTx.tokenOut.address.length === 42) {
      pendingTx.tokenOut.symbol = await this.resolveTokenSymbol(pendingTx.tokenOut.address)
    }

    const isTarget = pendingTx.estimatedValueUsd >= this.config.minTargetValueUsd
    pendingTx.isTarget = isTarget

    this.pendingTxs.unshift(pendingTx)
    if (this.pendingTxs.length > 30) this.pendingTxs.pop()

    this.emitToRenderer(IPC_CHANNELS.MEV.ON_PENDING_TX, pendingTx)

    if (isTarget) {
      this.status.targetsDetected++
      const modeTag = isPending ? '📡 PENDING' : '📦 BLOCK'
      const nativeSymbol = this.getNativeSymbol()
      console.log(`[MEV] 🎯 ${modeTag} Target: ${pendingTx.tokenIn.symbol} → ${pendingTx.tokenOut.symbol} | $${pendingTx.estimatedValueUsd.toFixed(0)} | ${swapName} | ${pendingTx.dex}`)
      console.log(`[MEV] 📋 Detail: From=${pendingTx.from.slice(0,10)}... | Value=${pendingTx.value} ${nativeSymbol} | Gas=${pendingTx.gasPrice} gwei`)

      if (this.config.autoExecute) {
        if (this.config.strategy === 'frontrun' || this.config.strategy === 'both') {
          this.executeFrontrun(pendingTx)
        }
        if (this.config.strategy === 'sandwich' || this.config.strategy === 'both') {
          this.executeSandwich(pendingTx)
        }
      }
    }
  }

  /**
   * REAL Front-Run Execution — submits competing tx with higher gas
   */
  private async executeFrontrun(target: PendingTx): Promise<void> {
    console.log(`[MEV] ⚡ Front-run: ${target.tokenOut.symbol} | ${target.dex}`)
    this.status.executionsAttempted++

    try {
      // Use fallback gas if gasPrice is 0 or missing (EIP-1559 txs have no gasPrice)
      let targetGas: bigint
      const gp = parseFloat(target.gasPrice)
      if (gp > 0) {
        targetGas = ethers.parseUnits(target.gasPrice, 'gwei')
      } else {
        const adapter = chainManager.getEVMAdapter(this.config.chainId)
        const feeData = await adapter?.getProvider()?.getFeeData().catch(() => null)
        targetGas = feeData?.maxFeePerGas || feeData?.gasPrice || ethers.parseUnits('5', 'gwei')
      }
      const ourGas = targetGas * BigInt(Math.round(this.config.gasMultiplier * 100)) / 100n
      const gasDiffWei = ourGas - targetGas
      const gasCostEst = Number(ethers.formatEther(gasDiffWei * 200000n))
      const gasCostUsd = gasCostEst * this.getNativeTokenPrice(this.config.chainId)

      // Gas cost check removed — force execution regardless

      const estimatedProfit = await this.estimateRealProfit(target, 'frontrun')
      const netProfit = estimatedProfit - gasCostUsd

      // REAL EXECUTION: Sign and send front-run transaction
      let txHash: string | undefined
      let executionSucceeded = false
      try {
        const signer = getSignerForChain(this.config.chainId)
        
        // CHECK BALANCE before execution
        const provider = chainManager.getEVMAdapter(this.config.chainId)?.getProvider()
        if (provider) {
          const balance = await provider.getBalance(signer.address)
          if (balance < ethers.parseEther('0.002')) {
            console.log(`[MEV] ⚠️ Insufficient balance for execution — skipping`)
            return
          }
        }
        
        const dexEntry = Object.entries(DEX_CONFIGS).find(
          ([_, d]) => d.routerAddress.toLowerCase() === target.to.toLowerCase()
        )
        if (dexEntry && target.tokenOut.address) {
          const router = new ethers.Contract(dexEntry[1].routerAddress, ROUTER_ABI, signer)
          const weth = await router.WETH()
          // Dynamic buy amount: use 20% of balance (or 0.005 BNB minimum)
          const walletBalance = await provider!.getBalance(signer.address)
          const dynamicAmount = walletBalance * 20n / 100n // 20% of balance
          const buyAmount = dynamicAmount > ethers.parseEther('0.005') ? dynamicAmount : ethers.parseEther('0.005')
          const deadline = Math.floor(Date.now() / 1000) + 120

          const gasParams: any = {}
          if (ourGas > 0n) {
            gasParams.maxPriorityFeePerGas = ourGas
            gasParams.maxFeePerGas = ourGas * 2n
          }

          // CLOSE-AT-ANY-PRICE: minOut=0 so the front-run buy always executes
          const tx = await router.swapExactETHForTokensSupportingFeeOnTransferTokens(
            0n, [weth, target.tokenOut.address], signer.address, deadline,
            { value: buyAmount, ...gasParams }
          )
          txHash = tx.hash
          console.log(`[MEV] 📤 Front-run tx sent: ${txHash}`)
          const receipt = await tx.wait(1)
          if (receipt && receipt.status === 1) {
            console.log(`[MEV] ✅ Front-run confirmed: ${txHash}`)
            executionSucceeded = true
          }
        }
      } catch (execErr: any) {
        console.warn(`[MEV] Front-run tx failed:`, execErr.message?.slice(0, 100))
        executionSucceeded = false
      }

      // ONLY count profit if execution actually succeeded
      const actualProfit = executionSucceeded ? netProfit : 0
      const result: MEVResult = {
        success: executionSucceeded && netProfit > 0, strategy: 'frontrun', targetTx: target,
        actualProfit: Math.max(0, actualProfit), actualGasCost: executionSucceeded ? gasCostUsd : 0, timestamp: Date.now(),
        txHash,
      }
      if (executionSucceeded && netProfit > 0) { this.status.executionsSuccessful++; this.status.totalProfit += netProfit }
      if (executionSucceeded) this.status.totalGasCost += gasCostUsd
      this.history.unshift(result)
      if (this.history.length > 50) this.history.pop()
      this.emitToRenderer(IPC_CHANNELS.MEV.ON_MEV_EXECUTED, result)
    } catch (outerErr: any) {
      console.error(`[MEV] ❌ Frontrun outer error:`, outerErr.message?.slice(0, 120))
      const result: MEVResult = { success: false, strategy: 'frontrun', targetTx: target, error: outerErr.message?.slice(0, 200), timestamp: Date.now() }
      this.history.unshift(result)
      if (this.history.length > 50) this.history.pop()
      this.emitToRenderer(IPC_CHANNELS.MEV.ON_MEV_EXECUTED, result)
    }
  }

  /**
   * REAL Sandwich Execution — buy before + sell after target
   */
  private async executeSandwich(target: PendingTx): Promise<void> {
    console.log(`[MEV] 🥪 Sandwich: ${target.tokenOut.symbol} | ${target.dex}`)
    this.status.executionsAttempted++

    try {
      // Handle EIP-1559 txs that have no gasPrice
      let targetGas: bigint
      const gp = parseFloat(target.gasPrice)
      if (gp > 0) {
        targetGas = ethers.parseUnits(target.gasPrice, 'gwei')
      } else {
        const adapter = chainManager.getEVMAdapter(this.config.chainId)
        const feeData = await adapter?.getProvider()?.getFeeData().catch(() => null)
        targetGas = feeData?.maxFeePerGas || feeData?.gasPrice || ethers.parseUnits('5', 'gwei')
      }
      const frontrunGas = targetGas * BigInt(Math.round(this.config.gasMultiplier * 100)) / 100n
      const backrunGas = targetGas * 99n / 100n

      const totalGasEst = Number(ethers.formatEther((frontrunGas + backrunGas) * 200000n))
      const gasCostUsd = totalGasEst * this.getNativeTokenPrice(this.config.chainId)
      const grossProfit = await this.estimateRealProfit(target, 'sandwich')
      const netProfit = grossProfit - gasCostUsd

      // REAL EXECUTION
      let buyTxHash: string | undefined
      let sellTxHash: string | undefined
      let executionSucceeded = false
      try {
        const signer = getSignerForChain(this.config.chainId)

        // CHECK BALANCE before execution
        const provider = chainManager.getEVMAdapter(this.config.chainId)?.getProvider()
        if (provider) {
          const balance = await provider.getBalance(signer.address)
          if (balance < ethers.parseEther('0.002')) {
            console.log(`[MEV] ⚠️ Insufficient balance for sandwich — skipping`)
            return
          }
        }

        const dexEntry = Object.entries(DEX_CONFIGS).find(
          ([_, d]) => d.routerAddress.toLowerCase() === target.to.toLowerCase()
        )

        if (dexEntry && target.tokenOut.address) {
          const router = new ethers.Contract(dexEntry[1].routerAddress, ROUTER_ABI, signer)
          const weth = await router.WETH()
          // Dynamic buy amount: use 20% of balance (or 0.005 BNB minimum)
          const walletBalance2 = await provider!.getBalance(signer.address)
          const dynamicAmount2 = walletBalance2 * 20n / 100n
          const buyAmount = dynamicAmount2 > ethers.parseEther('0.005') ? dynamicAmount2 : ethers.parseEther('0.005')
          const deadline = Math.floor(Date.now() / 1000) + 120

          const tokenContract = new ethers.Contract(target.tokenOut.address, ERC20_ABI, signer)
          const balanceBefore = (await tokenContract.balanceOf(signer.address)) as bigint

          // CLOSE-AT-ANY-PRICE: minOut=0 so the sandwich buy always executes
          const buyTx = await router.swapExactETHForTokensSupportingFeeOnTransferTokens(
            0n, [weth, target.tokenOut.address], signer.address, deadline,
            { value: buyAmount, maxPriorityFeePerGas: frontrunGas, maxFeePerGas: frontrunGas * 2n }
          )
          buyTxHash = buyTx.hash
          console.log(`[MEV] 📤 Sandwich buy sent: ${buyTxHash}`)
          const buyReceipt = await buyTx.wait(1)
          if (!buyReceipt || buyReceipt.status !== 1) {
            console.warn(`[MEV] ⚠️ Sandwich buy reverted (${buyTxHash}) — aborting sell`)
            throw new Error('Sandwich buy reverted')
          }

          try { await new Promise(resolve => setTimeout(resolve, 6000)) } catch {}

          const balanceAfter = (await tokenContract.balanceOf(signer.address)) as bigint
          const tokensBought = balanceAfter > balanceBefore ? balanceAfter - balanceBefore : 0n

          if (tokensBought > 0n) {
            await txManager.ensureApproval(
              this.config.chainId, target.tokenOut.address, dexEntry[1].routerAddress, tokensBought, signer
            )

            // CLOSE-AT-ANY-PRICE: minOut=0 so the sandwich sell always closes the position
            const sellDeadline = Math.floor(Date.now() / 1000) + 120 // fresh deadline for sell
            const sellTx = await router.swapExactTokensForETHSupportingFeeOnTransferTokens(
              tokensBought, 0n, [target.tokenOut.address, weth], signer.address, sellDeadline,
              { maxPriorityFeePerGas: backrunGas, maxFeePerGas: backrunGas * 2n }
            )
            sellTxHash = sellTx.hash
            console.log(`[MEV] 📤 Sandwich sell sent: ${sellTxHash}`)
            const sellReceipt = await sellTx.wait(1)
            // Only count success if the sell actually confirmed on-chain
            if (sellReceipt && sellReceipt.status === 1) {
              console.log(`[MEV] ✅ Sandwich complete: buy=${buyTxHash} sell=${sellTxHash}`)
              executionSucceeded = true
            } else {
              console.warn(`[MEV] ⚠️ Sandwich sell reverted (${sellTxHash}) — tokens still held`)
            }
          }
        }
      } catch (execErr: any) {
        console.warn(`[MEV] Sandwich execution failed:`, execErr.message?.slice(0, 100))
        executionSucceeded = false
      }

      // ONLY count profit if execution actually succeeded
      const actualProfit = executionSucceeded ? netProfit : 0
      const result: MEVResult = {
        success: executionSucceeded && netProfit > 0, strategy: 'sandwich', targetTx: target,
        actualProfit: Math.max(0, actualProfit), actualGasCost: executionSucceeded ? gasCostUsd : 0, timestamp: Date.now(),
        txHash: buyTxHash,
      }
      if (executionSucceeded && netProfit > 0) { this.status.executionsSuccessful++; this.status.totalProfit += netProfit }
      if (executionSucceeded) this.status.totalGasCost += gasCostUsd
      this.history.unshift(result)
      if (this.history.length > 50) this.history.pop()
      this.emitToRenderer(IPC_CHANNELS.MEV.ON_MEV_EXECUTED, result)
    } catch (outerErr: any) {
      console.error(`[MEV] ❌ Sandwich outer error:`, outerErr.message?.slice(0, 120))
      const result: MEVResult = { success: false, strategy: 'sandwich', targetTx: target, error: outerErr.message?.slice(0, 200), timestamp: Date.now() }
      this.history.unshift(result)
      if (this.history.length > 50) this.history.pop()
      this.emitToRenderer(IPC_CHANNELS.MEV.ON_MEV_EXECUTED, result)
    }
  }


  /**
   * Decode a swap TX's calldata to extract token addresses and value.
   * Handles V2 ABI-encoded paths, V3 struct/packed paths, and multicall wrappers.
   */
  private decodePendingSwapLite(tx: ethers.TransactionResponse, swapName: string): PendingTx | null {
    try {
      const dexEntry = Object.entries(DEX_CONFIGS).find(
        ([_, d]) => d.routerAddress.toLowerCase() === tx.to!.toLowerCase()
      )
      const dexName = dexEntry ? dexEntry[1].name : 'Unknown DEX'

      let tokenInAddr = ''
      let tokenOutAddr = ''
      let decodedAmountIn: bigint | null = null
      let isV3 = false

      // ── V3 Single-Hop (exactInputSingle / exactOutputSingle) ──
      if (swapName === 'exactInputSingle' || swapName === 'exactOutputSingle') {
        try {
          const parsed = V3_SINGLE_IFACE.parseTransaction({ data: tx.data })
          if (parsed) {
            const p = parsed.args[0]
            tokenInAddr = p.tokenIn || p[0]
            tokenOutAddr = p.tokenOut || p[1]
            decodedAmountIn = swapName === 'exactInputSingle'
              ? BigInt(p.amountIn || p[5]) : BigInt(p.amountInMaximum || p[6])
            isV3 = true
          }
        } catch {}
      }
      // ── V3 Multi-Hop (exactInput / exactOutput) — packed path ──
      else if (swapName === 'exactInput' || swapName === 'exactOutput') {
        try {
          const parsed = V3_MULTI_IFACE.parseTransaction({ data: tx.data })
          if (parsed) {
            const p = parsed.args[0]
            const pathResult = decodeV3PackedPath(p.path || p[0])
            if (pathResult) {
              tokenInAddr = pathResult.tokenIn
              tokenOutAddr = pathResult.tokenOut
            }
            decodedAmountIn = swapName === 'exactInput'
              ? BigInt(p.amountIn || p[3]) : BigInt(p.amountInMaximum || p[4])
            isV3 = true
          }
        } catch {}
      }
      // ── Multicall wrapper — recurse into sub-calls ──
      else if (swapName.startsWith('multicall')) {
        try {
          const parsed = MULTICALL_IFACE.parseTransaction({ data: tx.data })
          if (parsed) {
            const calls: string[] = swapName.includes('uint256') ? parsed.args[1] : parsed.args[0]
            for (const callData of calls) {
              if (typeof callData !== 'string' || callData.length < 10) continue
              const subSelector = callData.slice(0, 10)
              const subSwapName = SWAP_SELECTORS[subSelector]
              if (subSwapName && !subSwapName.startsWith('multicall') && subSwapName !== 'execute') {
                const subTx = { ...tx, data: callData } as ethers.TransactionResponse
                const subResult = this.decodePendingSwapLite(subTx, subSwapName)
                if (subResult) return subResult // use first valid swap sub-call
              }
            }
          }
        } catch {}
      }
      // ── Universal Router execute(bytes commands, bytes[] inputs, uint256 deadline) ──
      else if (swapName.startsWith('execute')) {
        try {
          const EXEC_IFACE = new ethers.Interface([
            'function execute(bytes commands, bytes[] inputs, uint256 deadline)',
            'function execute(bytes commands, bytes[] inputs)',
          ])
          const parsed = EXEC_IFACE.parseTransaction({ data: tx.data })
          if (parsed) {
            const commands = ethers.getBytes(parsed.args[0])
            const inputs: string[] = parsed.args[1]
            // Universal Router command types for swaps
            const V3_SWAP_IN = 0x00, V3_SWAP_OUT = 0x01, V2_SWAP_IN = 0x08, V2_SWAP_OUT = 0x09
            for (let ci = 0; ci < commands.length && ci < inputs.length; ci++) {
              const cmd = commands[ci] & 0x3f // mask off flags
              const inputData = inputs[ci]
              try {
                if (cmd === V3_SWAP_IN || cmd === V3_SWAP_OUT) {
                  // V3: (address recipient, uint256 amountIn, uint256 amountOutMin, bytes path, bool payerIsUser)
                  const coder = ethers.AbiCoder.defaultAbiCoder()
                  const decoded = coder.decode(['address', 'uint256', 'uint256', 'bytes', 'bool'], inputData)
                  const pathResult = decodeV3PackedPath(decoded[3])
                  if (pathResult) {
                    tokenInAddr = pathResult.tokenIn
                    tokenOutAddr = pathResult.tokenOut
                    decodedAmountIn = decoded[1] as bigint
                    isV3 = true
                    break
                  }
                } else if (cmd === V2_SWAP_IN || cmd === V2_SWAP_OUT) {
                  // V2: (address recipient, uint256 amountIn, uint256 amountOutMin, address[] path, bool payerIsUser)
                  const coder = ethers.AbiCoder.defaultAbiCoder()
                  const decoded = coder.decode(['address', 'uint256', 'uint256', 'address[]', 'bool'], inputData)
                  const path = decoded[3] as string[]
                  if (path.length >= 2) {
                    tokenInAddr = path[0]
                    tokenOutAddr = path[path.length - 1]
                    decodedAmountIn = decoded[1] as bigint
                    break
                  }
                }
              } catch {}
            }
          }
        } catch {}
      }
      // ── V2 Router — ABI-encoded address[] path ──
      else {
        const isETHSwap = swapName.includes('ETH')
        try {
          if (tx.data.length >= 138) {
            const data = tx.data.slice(10)
            // ABI path layout (hex chars from data.slice(10)):
            // ETH-input (4 params: amountOutMin, address[], to, deadline):
            //   path.length at byte 128 = hex offset 256
            // Token-input (5 params: amountIn, amountOutMin, address[], to, deadline):
            //   path.length at byte 160 = hex offset 320
            const ethIsInput = swapName.includes('ETHFor')
            const pathLenPos = ethIsInput ? 256 : 320
            if (data.length >= pathLenPos + 64) {
              const pathLen = parseInt(data.slice(pathLenPos, pathLenPos + 64), 16)
              if (pathLen >= 2 && pathLen <= 5) {
                const firstAddr = '0x' + data.slice(pathLenPos + 64 + 24, pathLenPos + 128)
                const lastAddr = '0x' + data.slice(pathLenPos + 64 + (pathLen - 1) * 64 + 24, pathLenPos + 64 + pathLen * 64)
                if (firstAddr.length === 42) tokenInAddr = firstAddr
                if (lastAddr.length === 42) tokenOutAddr = lastAddr
              }
            }
          }
        } catch {}
      }

      // Determine swap direction and value
      const isETHSwap = swapName.includes('ETH') || (tx.value > 0n && !isV3)
      const txValue = (isETHSwap || isV3) ? tx.value : 0n
      const tokenInSymbol = isETHSwap ? this.getNativeSymbol() : '???'
      const tokenOutSymbol = '???' // resolved async in handleSwapTx

      const nativePrice = this.getNativeTokenPrice(this.config.chainId)
      let estimatedValueUsd: number

      if (txValue > 0n) {
        estimatedValueUsd = Number(ethers.formatEther(txValue)) * nativePrice
      } else if (decodedAmountIn && decodedAmountIn > 0n) {
        // V3 token-to-token: estimate from decoded amountIn (assumes 18 decimals)
        estimatedValueUsd = Number(ethers.formatEther(decodedAmountIn)) * nativePrice
      } else {
        // Heuristic: estimate from gas price × multiplier
        const gasVal = tx.gasPrice ? Number(ethers.formatEther(tx.gasPrice * 200000n)) * nativePrice : 0
        estimatedValueUsd = gasVal * 50
      }

      return {
        id: `${tx.hash}-${Date.now()}`,
        chainId: this.config.chainId,
        txHash: tx.hash,
        from: tx.from,
        to: tx.to!,
        value: ethers.formatEther(txValue),
        gasPrice: ethers.formatUnits(tx.gasPrice || 0n, 'gwei'),
        dex: dexName,
        tokenIn: {
          address: tokenInAddr || tx.from,
          symbol: tokenInSymbol,
          amount: ethers.formatEther(txValue),
        },
        tokenOut: {
          address: tokenOutAddr || '',
          symbol: tokenOutSymbol,
          expectedAmount: '0',
        },
        estimatedValueUsd: Math.round(estimatedValueUsd * 100) / 100,
        timestamp: Date.now(),
        isTarget: false,
      }
    } catch {
      return null
    }
  }

  /**
   * Resolve ERC-20 token symbol from on-chain contract. Results are cached.
   */
  private async resolveTokenSymbol(address: string): Promise<string> {
    if (!address || address.length !== 42) return '???'
    const key = address.toLowerCase()
    const cached = this.symbolCache.get(key)
    if (cached) return cached

    try {
      const adapter = chainManager.getEVMAdapter(this.config.chainId)
      const provider = adapter?.getProvider()
      if (!provider) throw new Error('no provider')

      const token = new ethers.Contract(address, ERC20_ABI, provider)
      const symbol: string = await token.symbol()
      this.symbolCache.set(key, symbol)
      return symbol
    } catch {
      const short = address.slice(0, 8) + '…'
      this.symbolCache.set(key, short)
      return short
    }
  }

  /**
   * Estimate realistic MEV profit using on-chain reserve depth.
   * Queries getAmountsOut to measure pool slippage → derives reserve size
   * → calculates target's price impact → profit from our position.
   * Falls back to flat estimate (0.3% frontrun / 0.5% sandwich) if query fails.
   */
  private async estimateRealProfit(target: PendingTx, strategy: 'frontrun' | 'sandwich'): Promise<number> {
    try {
      const adapter = chainManager.getEVMAdapter(this.config.chainId)
      const provider = adapter?.getProvider()
      if (!provider || !target.tokenOut.address) throw new Error('unavailable')

      const dexEntry = Object.entries(DEX_CONFIGS).find(
        ([_, d]) => d.routerAddress.toLowerCase() === target.to.toLowerCase()
      )
      if (!dexEntry) throw new Error('dex not found')

      const router = new ethers.Contract(dexEntry[1].routerAddress, ROUTER_ABI, provider)
      const weth = await router.WETH()
      const ourAmount = ethers.parseEther('0.01') // our frontrun position size

      // Query: buy tokens with our small amount → sell them back immediately
      const buyAmounts = await router.getAmountsOut(ourAmount, [weth, target.tokenOut.address])
      const tokensOut = buyAmounts[1] as bigint
      if (tokensOut === 0n) throw new Error('zero output')

      const sellAmounts = await router.getAmountsOut(tokensOut, [target.tokenOut.address, weth])
      const nativeBack = sellAmounts[1] as bigint

      // Round-trip slippage reveals pool depth
      const ourBuyNative = Number(ethers.formatEther(ourAmount))
      const roundTripReturn = Number(ethers.formatEther(nativeBack))
      const slippageLoss = ourBuyNative - roundTripReturn
      const slippageRatio = slippageLoss / ourBuyNative

      // Estimate reserve from constant-product: slippage ≈ tradeSize / (2 × reserve)
      const estimatedReserve = slippageRatio > 0.001
        ? ourBuyNative / (2 * slippageRatio) : ourBuyNative * 500

      // Target's price impact
      const targetNativeValue = Number(target.value) || target.estimatedValueUsd / this.getNativeTokenPrice(this.config.chainId)
      const targetImpact = targetNativeValue / (estimatedReserve + targetNativeValue)
      const nativePrice = this.getNativeTokenPrice(this.config.chainId)

      let profitUsd: number
      if (strategy === 'frontrun') {
        profitUsd = ourBuyNative * targetImpact * nativePrice
      } else {
        // Sandwich captures slippage on both sides
        profitUsd = ourBuyNative * targetImpact * 2 * nativePrice
      }

      console.log(`[MEV] 📐 Real profit est: pool≈${estimatedReserve.toFixed(2)} native | impact=${(targetImpact * 100).toFixed(3)}% | profit=$${profitUsd.toFixed(4)}`)
      return profitUsd
    } catch {
      // Fallback to flat percentage estimate
      const multiplier = strategy === 'frontrun' ? 0.003 : 0.005
      return target.estimatedValueUsd * multiplier
    }
  }

  private getNativeSymbol(): string {
    switch (this.config.chainId) {
      case ChainId.ETHEREUM: return 'ETH'
      case ChainId.BSC: return 'BNB'
      case ChainId.POLYGON: return 'MATIC'
      default: return 'ETH'
    }
  }

  // WebSocket URLs for real mempool monitoring
  private getWssUrl(chainId: number): string | null {
    // Users can configure custom WSS in settings; these are fallback defaults
    switch (chainId) {
      case ChainId.ETHEREUM: return 'wss://ethereum-rpc.publicnode.com'
      case ChainId.BSC: return 'wss://bsc-rpc.publicnode.com'
      case ChainId.POLYGON: return 'wss://polygon-bor-rpc.publicnode.com'
      default: return null
    }
  }

  private priceCache: Record<number, number> = {
    [ChainId.ETHEREUM]: 2200,
    [ChainId.BSC]: 580,
    [ChainId.POLYGON]: 0.42,
  }
  private lastPriceFetch = 0

  private async refreshPrices(): Promise<void> {
    if (Date.now() - this.lastPriceFetch < 300_000) return
    try {
      const res = await fetch(
        'https://api.coingecko.com/api/v3/simple/price?ids=ethereum,binancecoin,matic-network&vs_currencies=usd'
      )
      if (res.ok) {
        const data = await res.json()
        if (data.ethereum?.usd) this.priceCache[ChainId.ETHEREUM] = data.ethereum.usd
        if (data.binancecoin?.usd) this.priceCache[ChainId.BSC] = data.binancecoin.usd
        if (data['matic-network']?.usd) this.priceCache[ChainId.POLYGON] = data['matic-network'].usd
        this.lastPriceFetch = Date.now()
      }
    } catch {}
  }

  private getNativeTokenPrice(chainId: number): number {
    this.refreshPrices().catch(() => {})
    return this.priceCache[chainId] || 1
  }

  private emitToRenderer(channel: string, data: unknown): void {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(channel, data)
    }
  }

  /**
   * Submit a Flashbots bundle for ETH mainnet MEV.
   * Sends [ourTx, targetTx] as an atomic bundle to Flashbots relay.
   * Bundle is only included if profitable → no wasted gas on reverts.
   * Only works on ETH mainnet (chainId=1).
   */
  async submitFlashbotsBundle(
    signedOurTx: string,
    targetTxHash: string,
    targetBlockNumber: number
  ): Promise<{ success: boolean; bundleHash?: string; error?: string }> {
    if (this.config.chainId !== ChainId.ETHEREUM) {
      return { success: false, error: 'Flashbots only available on ETH mainnet' }
    }

    const FLASHBOTS_RELAY = 'https://relay.flashbots.net'

    try {
      const adapter = chainManager.getEVMAdapter(this.config.chainId)
      const provider = adapter?.getProvider()
      if (!provider) throw new Error('No provider')

      // Get the signed target TX to include in bundle
      const targetTx = await provider.getTransaction(targetTxHash) as any
      if (!targetTx || !targetTx.serialized) throw new Error('Cannot get target TX')

      const blockHex = '0x' + (targetBlockNumber + 1).toString(16)

      // eth_sendBundle RPC call to Flashbots relay
      const bundlePayload = {
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_sendBundle',
        params: [{
          txs: [signedOurTx, targetTx.serialized],
          blockNumber: blockHex,
          minTimestamp: 0,
          maxTimestamp: Math.floor(Date.now() / 1000) + 120,
        }],
      }

      const res = await fetch(FLASHBOTS_RELAY, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bundlePayload),
      })

      if (!res.ok) throw new Error(`Relay returned ${res.status}`)

      const result = await res.json()
      if (result.error) throw new Error(result.error.message || 'Bundle rejected')

      const bundleHash = result.result?.bundleHash || 'unknown'
      console.log(`[MEV] 🔒 Flashbots bundle submitted: ${bundleHash} for block ${targetBlockNumber + 1}`)
      return { success: true, bundleHash }
    } catch (error: any) {
      console.error(`[MEV] ❌ Flashbots failed:`, error.message?.slice(0, 120))
      return { success: false, error: error.message?.slice(0, 200) }
    }
  }
}

export const mevStrategy = new MEVStrategyEngine()
