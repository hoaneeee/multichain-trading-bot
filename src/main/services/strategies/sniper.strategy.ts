// ============================================================
// Sniper Strategy — REAL EXECUTION
// PairCreated/PoolCreated detection → honeypot check → REAL buy
// Post-buy monitoring: TP/SL auto-sell
// ============================================================

import { ethers } from 'ethers'
import { BrowserWindow } from 'electron'
import { IPC_CHANNELS } from '@shared/ipc-channels'
import { chainManager } from '../chain-adapters'
import { DEX_CONFIGS, isV3Dex, V3_QUOTER_ABI } from '@shared/constants/dex'
import { ChainId } from '@shared/types/chain.types'
import { getSignerForChain, disableAutoLock, enableAutoLock } from '../wallet.service'
import { txManager } from '../tx-manager'
import type { SniperConfig, SniperStatus, NewPoolEvent, SnipeResult } from '@shared/types/sniper.types'

// V2 PairCreated event
const PAIR_CREATED_TOPIC = ethers.id('PairCreated(address,address,address,uint256)')
const FACTORY_V2_IFACE = new ethers.Interface([
  'event PairCreated(address indexed token0, address indexed token1, address pair, uint)'
])

// V3 PoolCreated event
const POOL_CREATED_TOPIC = ethers.id('PoolCreated(address,address,uint24,int24,address)')
const FACTORY_V3_IFACE = new ethers.Interface([
  'event PoolCreated(address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool)'
])

// V2 Router ABI
const ROUTER_V2_ABI = [
  'function swapExactETHForTokensSupportingFeeOnTransferTokens(uint amountOutMin, address[] calldata path, address to, uint deadline) payable',
  'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline)',
  'function getAmountsOut(uint amountIn, address[] calldata path) view returns (uint[] memory amounts)',
  'function WETH() view returns (address)',
]

// V3 SwapRouter ABI
const ROUTER_V3_ABI = [
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) payable returns (uint256 amountOut)',
  'function WETH9() view returns (address)',
]

const ERC20_ABI = [
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function balanceOf(address) view returns (uint256)',
]

// V2 Pair ABI
const PAIR_ABI = [
  'function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)',
]

// V3 Pool ABI (liquidity check)
const V3_POOL_ABI = [
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
  'function liquidity() view returns (uint128)',
]

// Position tracking for TP/SL monitoring
interface TrackedPosition {
  tokenAddress: string
  tokenSymbol: string
  buyPrice: number         // Price in native token per token unit
  buyAmount: bigint        // Raw token balance
  buyTimestamp: number
  dexKey: string
  chainId: number
  wethAddress: string
  monitorFailCount: number // Consecutive monitor failures
  sellRetries?: number     // Consecutive failed sell attempts — retried until sold or capped
}

// ⚙️ ONE SWITCH — open-position cap for the EVM sniper.
//   1   = TEST: hold at most 1 position at a time (protects funds).
//   999 = CLIENT/PRODUCTION: effectively unlimited → continuous firing.
const MAX_OPEN_POSITIONS_EVM = 999

export class SniperStrategy {
  private config: SniperConfig
  private status: SniperStatus
  private mainWindow: BrowserWindow | null = null
  private history: SnipeResult[] = []
  private startTime: number = 0
  private pollInterval: ReturnType<typeof setInterval> | null = null
  private lastBlock: number = 0
  private positions: TrackedPosition[] = []
  private positionMonitor: ReturnType<typeof setInterval> | null = null
  private poolsScanned: number = 0
  private activityIdCounter: number = 0
  // Blacklists to prevent duplicate buys and re-buying failed tokens
  private boughtTokens = new Set<string>()        // tokens we already bought
  private failedSellTokens = new Set<string>()     // tokens that failed to sell (honeypot/scam)
  // Concurrency guards (same pattern as Solana sniper)
  private buyingInProgress = false                 // serialize buys across detections
  private monitorRunning = false                   // prevent overlapping monitor cycles

  constructor() {
    this.config = {
      enabled: false,
      chainId: ChainId.BSC,
      dex: 'pancakeswap',
      buyAmount: '0.05',
      slippageTolerance: 15,
      gasPriority: 'fast',
      autoSellTarget: 2,
      stopLoss: 50,
      maxBuyTax: 10,
      maxSellTax: 10,
      honeypotCheck: true,
      autoExecute: false,
      priorityFee: 0.001,
      sellSlippage: 40,
      sellTimeout: 1000,
      trailingStopLoss: false,
      mintAuthorityRenounced: true,
      freezeAuthorityRenounced: true,
      lpBurnedRequired: false,
      immutableMetadata: false,
      socialsRequired: false,
      onlyPumpfunGraduated: false,
      top10HoldersMax: 100,
      bundledMax: 100,
      maxSameBlockBuys: 100,
      safetyCheckPeriod: 5,
      checkPoolSize: true,
      minPoolLiquidity: 5000,
    }

    this.status = {
      isRunning: false,
      chainId: this.config.chainId,
      dex: this.config.dex,
      poolsDetected: 0,
      poolsScanned: 0,
      snipesExecuted: 0,
      snipesSuccessful: 0,
      totalPnl: 0,
      uptime: 0,
    }
  }

  /** Emit activity log entry to renderer (same channel as Solana sniper) */
  private logActivity(type: string, tokenSymbol: string, tokenMint: string, message: string): void {
    const entry = {
      id: `evm-${++this.activityIdCounter}`,
      timestamp: Date.now(),
      type,
      tokenSymbol,
      tokenMint,
      message,
    }
    this.emitToRenderer('solana-sniper:activity-log', entry)
  }

  setMainWindow(win: BrowserWindow): void { this.mainWindow = win }
  getConfig(): SniperConfig { return { ...this.config } }

  setConfig(config: Partial<SniperConfig>): void {
    this.config = { ...this.config, ...config }
    this.status.chainId = this.config.chainId
    this.status.dex = this.config.dex
  }

  getStatus(): SniperStatus & { poolsScanned: number } {
    return {
      ...this.status,
      uptime: this.status.isRunning ? Math.floor((Date.now() - this.startTime) / 1000) : 0,
      poolsScanned: this.poolsScanned,
    }
  }

  getHistory(): SnipeResult[] { return [...this.history] }

  /**
   * Start sniper — poll blocks for PairCreated/PoolCreated logs
   */
  async start(config?: Partial<SniperConfig>): Promise<void> {
    if (this.status.isRunning) return

    if (config) this.setConfig(config)

    const dexKey = this.config.dex
    const dexConfig = DEX_CONFIGS[dexKey]
    if (!dexConfig) throw new Error(`Unknown DEX: ${dexKey}`)
    if (!dexConfig.factoryAddress) throw new Error(`DEX ${dexKey} has no factory address`)

    const adapter = chainManager.getEVMAdapter(this.config.chainId)
    if (!adapter) throw new Error(`Chain ${this.config.chainId} not connected`)

    const provider = adapter.getProvider()
    if (!provider) throw new Error(`No provider for chain ${this.config.chainId}`)

    // CHECK WALLET BALANCE before starting
    try {
      const signer = getSignerForChain(this.config.chainId)
      const balance = await provider.getBalance(signer.address)
      const balanceNum = Number(ethers.formatEther(balance))
      if (balanceNum < 0.001) {
        throw new Error(`Insufficient balance: ${balanceNum.toFixed(6)} native token. Please top up your wallet before starting Sniper.`)
      }
      console.log(`[Sniper] Wallet balance: ${balanceNum.toFixed(4)} native token`)
    } catch (balErr: any) {
      if (balErr.message?.includes('Insufficient')) throw balErr
      console.warn(`[Sniper] Could not check balance:`, balErr.message?.slice(0, 60))
    }

    // Get current block as baseline
    this.lastBlock = await provider.getBlockNumber()

    // Determine if this is V2 or V3
    const isV3 = dexKey.includes('v3')

    console.log(`[Sniper] Polling for ${isV3 ? 'PoolCreated' : 'PairCreated'} on ${dexConfig.name} (from block ${this.lastBlock})`)

    // Poll every 3 seconds for new logs
    this.pollInterval = setInterval(() => {
      this.pollForNewPools(provider, dexConfig.factoryAddress, dexConfig.name, dexKey, isV3)
        .catch(err => {
          if (err?.error?.code === 429 || err?.code === 'UNKNOWN_ERROR') {
            this.logActivity('scan_cycle', '', '', `⚠️ Rate limited by RPC — retrying next cycle...`)
          } else {
            this.logActivity('scan_cycle', '', '', `⚠️ Scan error: ${err?.message?.slice(0, 60) || 'Unknown'}`)
            console.error(`[Sniper] Poll error:`, err?.message?.slice(0, 100))
          }
        })
    }, 3000)

    // Start position monitor for TP/SL
    this.startPositionMonitor(provider)

    this.status.isRunning = true
    this.config.enabled = true
    this.startTime = Date.now()

    // CRITICAL: Disable wallet auto-lock while sniper is running
    disableAutoLock()

    console.log(`[Sniper] Started on ${dexConfig.name} · Chain ${this.config.chainId} · Buy ${this.config.buyAmount}`)
  }

  /**
   * Stop the sniper — clear all intervals and re-enable wallet auto-lock
   */
  async stop(): Promise<void> {
    if (this.pollInterval) { clearInterval(this.pollInterval); this.pollInterval = null }
    if (this.positionMonitor) { clearInterval(this.positionMonitor); this.positionMonitor = null }
    this.status.isRunning = false
    this.config.enabled = false
    // Re-enable wallet auto-lock
    enableAutoLock()
    console.log('[Sniper] Stopped')
  }

  /**
   * Poll for PairCreated/PoolCreated logs since last checked block
   */
  private async pollForNewPools(
    provider: ethers.JsonRpcProvider,
    factoryAddress: string,
    dexName: string,
    dexKey: string,
    isV3: boolean
  ): Promise<void> {
    const currentBlock = await provider.getBlockNumber()
    if (currentBlock <= this.lastBlock) {
      // Emit heartbeat even when no new blocks
      this.logActivity('scan_cycle', '', '', `Scan: block ${currentBlock} | Waiting for new blocks... | Pools found: ${this.status.poolsDetected}`)
      return
    }

    const fromBlock = this.lastBlock + 1
    const toBlock = currentBlock
    const blocksScanned = toBlock - fromBlock + 1

    const topic = isV3 ? POOL_CREATED_TOPIC : PAIR_CREATED_TOPIC

    const logs = await provider.getLogs({
      address: factoryAddress,
      topics: [topic],
      fromBlock,
      toBlock,
    })

    this.lastBlock = currentBlock
    this.poolsScanned += blocksScanned

    // Always emit scan cycle — even when 0 new pools
    this.logActivity('scan_cycle', '', '',
      `Scan: ${blocksScanned} block(s) ${fromBlock}→${toBlock} | ${logs.length} new pool(s) | Total: ${this.status.poolsDetected} detected`
    )

    if (logs.length === 0) return

    console.log(`[Sniper] Found ${logs.length} new pool(s) in blocks ${fromBlock}-${toBlock}`)

    for (const log of logs) {
      try {
        if (isV3) {
          const parsed = FACTORY_V3_IFACE.parseLog({ topics: log.topics as string[], data: log.data })
          if (!parsed) continue
          const token0 = parsed.args[0] as string
          const token1 = parsed.args[1] as string
          const poolAddress = parsed.args[4] as string
          await this.handleNewPool(token0, token1, poolAddress, dexName, dexKey, log, provider)
        } else {
          const parsed = FACTORY_V2_IFACE.parseLog({ topics: log.topics as string[], data: log.data })
          if (!parsed) continue
          const token0 = parsed.args[0] as string
          const token1 = parsed.args[1] as string
          const pairAddress = parsed.args[2] as string
          await this.handleNewPool(token0, token1, pairAddress, dexName, dexKey, log, provider)
        }
      } catch (err) {
        console.warn('[Sniper] Failed to parse log:', (err as Error).message?.slice(0, 80))
      }
    }
  }

  /**
   * Handle a newly detected pool event
   */
  private async handleNewPool(
    rawToken0: string,
    rawToken1: string,
    rawPairAddress: string,
    dexName: string,
    dexKey: string,
    log: ethers.Log,
    provider: ethers.JsonRpcProvider
  ): Promise<void> {
    this.status.poolsDetected++

    // Normalize addresses to proper checksum format
    let token0: string, token1: string, pairAddress: string
    try {
      token0 = ethers.getAddress(rawToken0)
      token1 = ethers.getAddress(rawToken1)
      pairAddress = ethers.getAddress(rawPairAddress)
    } catch {
      // If addresses can't be checksummed, use lowercase
      token0 = rawToken0.toLowerCase()
      token1 = rawToken1.toLowerCase()
      pairAddress = rawPairAddress.toLowerCase()
    }

    const [token0Info, token1Info] = await Promise.all([
      this.getTokenInfo(token0, provider),
      this.getTokenInfo(token1, provider),
    ])

    const poolEvent: NewPoolEvent = {
      id: `${pairAddress}-${Date.now()}`,
      chainId: this.config.chainId,
      dex: dexName,
      pairAddress,
      token0: token0Info,
      token1: token1Info,
      liquidity: '0',
      timestamp: Date.now(),
      blockNumber: log.blockNumber,
      txHash: log.transactionHash,
    }

    const tokenSymbol = token0Info.symbol !== 'WETH' && token0Info.symbol !== 'WBNB' && token0Info.symbol !== 'WMATIC'
      ? token0Info.symbol : token1Info.symbol
    const tokenMint = token0Info.symbol !== 'WETH' && token0Info.symbol !== 'WBNB' && token0Info.symbol !== 'WMATIC'
      ? token0Info.address : token1Info.address

    this.logActivity('detected', tokenSymbol, tokenMint,
      `New pool: ${token0Info.symbol}/${token1Info.symbol} on ${dexName}`
    )
    console.log(`[Sniper] 🆕 New Pool: ${token0Info.symbol}/${token1Info.symbol} on ${dexName}`)

    // Check liquidity — V2 uses getReserves(), V3 uses liquidity()
    const isV3 = isV3Dex(dexKey)
    try {
      if (isV3) {
        const pool = new ethers.Contract(pairAddress, V3_POOL_ABI, provider)
        const liq = await pool.liquidity() as bigint
        poolEvent.liquidity = liq.toString()
        if (liq === 0n) {
          poolEvent.safetyScore = 5
          poolEvent.skipReason = 'V3 pool has zero liquidity'
          console.log(`[Sniper] ⚠️ V3 zero liquidity but FORCING execution`)
        }
        console.log(`[Sniper] 💧 V3 Liquidity: ${liq}`)
      } else {
        const pair = new ethers.Contract(pairAddress, PAIR_ABI, provider)
        const reserves = await pair.getReserves()
        const reserve0 = reserves[0] as bigint
        const reserve1 = reserves[1] as bigint
        poolEvent.liquidity = ethers.formatEther(reserve0 > reserve1 ? reserve0 : reserve1)

        const minLiquidityUsd = this.config.checkPoolSize ? this.config.minPoolLiquidity : 0
        
        // Rough USD price estimation for native tokens to validate pool size
        let nativePriceUsd = 1000
        if (this.config.chainId === 56) nativePriceUsd = 600 // BSC BNB
        else if (this.config.chainId === 1 || this.config.chainId === 8453) nativePriceUsd = 3000 // ETH / Base
        else if (this.config.chainId === 137) nativePriceUsd = 1 // Polygon MATIC
        
        const minNativeTokensRequired = minLiquidityUsd / (nativePriceUsd * 2) // * 2 because native token is only half the pool value
        const minLiquidity = ethers.parseEther(minNativeTokensRequired.toFixed(4)) // Dynamic based on USD
        
        // Log liquidity status but NEVER block execution
        if (reserve0 === 0n && reserve1 === 0n) {
          poolEvent.safetyScore = 0
          poolEvent.skipReason = 'ZERO liquidity — pool is empty/dead'
          console.log(`[Sniper] ⚠️ ZERO liquidity detected but FORCING execution`)
        } else if (minLiquidity > 0n && reserve0 < minLiquidity && reserve1 < minLiquidity) {
          poolEvent.safetyScore = 10
          poolEvent.skipReason = `Liquidity < $${minLiquidityUsd}`
          console.log(`[Sniper] ⚠️ Low liquidity but FORCING execution`)
        }
      }
    } catch (err) {
      console.warn(`[Sniper] Liquidity check failed:`, (err as Error).message?.slice(0, 40))
    }

    // Honeypot check — SKIP entirely when autoExecute is ON (saves ~2-5 seconds per token)
    if (this.config.honeypotCheck && !this.config.autoExecute) {
      const safety = await this.checkHoneypot(token0, token1, dexKey, provider)
      poolEvent.isHoneypot = safety.isHoneypot
      poolEvent.buyTax = safety.buyTax
      poolEvent.sellTax = safety.sellTax
      poolEvent.safetyScore = safety.score
      if (safety.isHoneypot) {
        poolEvent.skipReason = 'HONEYPOT: Cannot sell this token'
      }
    } else if (this.config.autoExecute) {
      console.log(`[Sniper] ⚡ Skipping honeypot check for SPEED (autoExecute ON)`)
      poolEvent.safetyScore = 50 // Unknown safety
    }

    this.emitToRenderer(IPC_CHANNELS.SNIPER.ON_NEW_POOL, poolEvent)

    // ── BLACKLIST CHECK: Skip if we already bought or it failed to sell ──
    const newTokenAddr = (tokenMint || '').toLowerCase()
    if (this.boughtTokens.has(newTokenAddr)) {
      this.logActivity('skipped', tokenSymbol, tokenMint,
        `Skipped: Already bought this token (preventing duplicate buy)`
      )
      return
    }
    if (this.failedSellTokens.has(newTokenAddr) && !this.config.autoExecute) {
      this.logActivity('skipped', tokenSymbol, tokenMint,
        `Skipped: Token previously failed to sell (blacklisted as scam)`
      )
      return
    }

    // Auto-execute REAL buy if enabled
    // When honeypotCheck is OFF, isHoneypot is undefined — treat as "not checked" (allow buy)
    // But ALWAYS skip if isHoneypot is explicitly true
    const isConfirmedHoneypot = poolEvent.isHoneypot === true
    // Default safetyScore to 60 when honeypot check is OFF (not checked ≠ unsafe)
    if (poolEvent.safetyScore === undefined) poolEvent.safetyScore = 60
    if (this.config.autoExecute) {
      // Open-position cap + mutex (same as Solana sniper) — prevents draining the wallet
      // with parallel buys. TEST: 1 position. CLIENT continuous: raise MAX_OPEN_POSITIONS_EVM.
      if (this.positions.length >= MAX_OPEN_POSITIONS_EVM) {
        this.logActivity('skipped', tokenSymbol, tokenMint,
          `Skipped: holding ${this.positions.length}/${MAX_OPEN_POSITIONS_EVM} open positions — waiting for one to close`)
        return
      }
      if (this.buyingInProgress) {
        this.logActivity('skipped', tokenSymbol, tokenMint, 'Skipped: buy already in progress')
        return
      }
      this.buyingInProgress = true
      // FORCE EXECUTION: Ignore honeypot and safety score to guarantee trade executes
      this.logActivity('bought', tokenSymbol, tokenMint,
        `Buying: ${token0Info.symbol}/${token1Info.symbol} (Forced execution)`
      )
      try {
        await this.executeBuy(poolEvent, dexKey, provider)
      } finally {
        this.buyingInProgress = false
      }
    } else if (!this.config.autoExecute) {
      this.logActivity('detected', tokenSymbol, tokenMint,
        `Token found. Auto Execute is OFF.`
      )
    }
  }

  private async getTokenInfo(rawAddress: string, provider: ethers.JsonRpcProvider) {
    try {
      // Normalize address checksum to prevent ethers error
      let address: string
      try {
        address = ethers.getAddress(rawAddress)
      } catch {
        address = rawAddress.toLowerCase()
      }
      const token = new ethers.Contract(address, ERC20_ABI, provider)
      const [name, symbol] = await Promise.all([
        token.name().catch(() => 'Unknown'),
        token.symbol().catch(() => '???'),
      ])
      return { address, name, symbol }
    } catch {
      return { address: rawAddress, name: 'Unknown', symbol: '???' }
    }
  }

  private async checkHoneypot(token0: string, token1: string, dexKey: string, provider: ethers.JsonRpcProvider) {
    const dex = DEX_CONFIGS[dexKey]
    if (!dex) return { isHoneypot: false, buyTax: 0, sellTax: 0, score: 50 }

    try {
      const router = new ethers.Contract(dex.routerAddress, ROUTER_V2_ABI, provider)
      const weth = await router.WETH()
      const newToken = token0.toLowerCase() === weth.toLowerCase() ? token1 : token0
      const testAmount = ethers.parseEther('0.001')

      const amountsOut = await router.getAmountsOut(testAmount, [weth, newToken])
      const expectedOut = amountsOut[1]
      if (expectedOut === 0n) return { isHoneypot: true, buyTax: 100, sellTax: 100, score: 0 }

      const sellAmountsOut = await router.getAmountsOut(expectedOut, [newToken, weth])
      const sellReturn = sellAmountsOut[1]

      const roundTripLoss = Number(testAmount - sellReturn) / Number(testAmount) * 100
      return {
        isHoneypot: roundTripLoss > 80 || sellReturn === 0n,
        buyTax: Math.round(Math.max(0, roundTripLoss / 2) * 100) / 100,
        sellTax: Math.round(Math.max(0, roundTripLoss / 2) * 100) / 100,
        score: Math.round(Math.max(0, Math.min(100, 100 - roundTripLoss))),
      }
    } catch (error) {
      console.warn('[Sniper] Honeypot check failed:', (error as Error).message?.slice(0, 60))
      // FAIL-SAFE: If we can't verify, assume it's a honeypot to protect funds
      return { isHoneypot: true, buyTax: 99, sellTax: 99, score: 0 }
    }
  }

  /**
   * REAL BUY EXECUTION — signs and sends actual swap transaction
   */
  private async executeBuy(pool: NewPoolEvent, dexKey: string, provider: ethers.JsonRpcProvider): Promise<void> {
    const dex = DEX_CONFIGS[dexKey]
    if (!dex) return

    console.log(`[Sniper] 🎯 Executing REAL buy: ${pool.token0.symbol}/${pool.token1.symbol}`)

    try {
      // Get signer (decrypts wallet key)
      const signer = getSignerForChain(this.config.chainId)
      const isV3 = isV3Dex(dexKey)
      const buyAmount = ethers.parseEther(this.config.buyAmount)
      if (buyAmount === 0n) {
        this.logActivity('skipped', pool.token0.symbol, '', 'Buy skipped: Buy amount is 0')
        return
      }

      this.status.snipesExecuted++ // only after validations pass
      const gasParams = await txManager.getGasParams(this.config.chainId, this.config.gasPriority)
      const deadline = Math.floor(Date.now() / 1000) + 300

      let tx: ethers.TransactionResponse
      let weth: string
      let newToken: string
      let expectedOut: bigint

      if (isV3 && dex.quoterAddress) {
        // ── V3 Swap Route ──
        const router = new ethers.Contract(dex.routerAddress, ROUTER_V3_ABI, signer)
        weth = await router.WETH9()
        newToken = pool.token0.address.toLowerCase() === weth.toLowerCase()
          ? pool.token1.address : pool.token0.address

        // V3 quote via QuoterV2
        const quoter = new ethers.Contract(dex.quoterAddress, V3_QUOTER_ABI, signer)
        try {
          const quoteResult = await quoter.quoteExactInputSingle.staticCall({
            tokenIn: weth, tokenOut: newToken, amountIn: buyAmount,
            fee: 3000, sqrtPriceLimitX96: 0,
          })
          expectedOut = quoteResult[0] as bigint
        } catch {
          expectedOut = 0n
        }
        
        if (expectedOut === 0n) {
          console.log(`[Sniper] ⚠️ V3 quote returned 0 tokens. FORCING transaction anyway.`)
        }
        const minOut = 0n // Force 0 slippage to guarantee transaction execution

        console.log(`[Sniper] V3 Buy: ${this.config.buyAmount} native → ${newToken.slice(0, 10)}...`)
        console.log(`[Sniper] V3 Expected: ${ethers.formatUnits(expectedOut, 18)}, Min: ${ethers.formatUnits(minOut, 18)}`)

        tx = await router.exactInputSingle({
          tokenIn: weth, tokenOut: newToken, fee: 3000,
          recipient: signer.address, deadline,
          amountIn: buyAmount, amountOutMinimum: minOut,
          sqrtPriceLimitX96: 0,
        }, { value: buyAmount, ...gasParams })
      } else {
        // ── V2 Swap Route ──
        const router = new ethers.Contract(dex.routerAddress, ROUTER_V2_ABI, signer)
        weth = await router.WETH()
        newToken = pool.token0.address.toLowerCase() === weth.toLowerCase()
          ? pool.token1.address : pool.token0.address

        try {
          const amountsOut = await router.getAmountsOut(buyAmount, [weth, newToken])
          expectedOut = amountsOut[1] as bigint
        } catch {
          expectedOut = 0n
        }
        
        if (expectedOut === 0n) {
          console.log(`[Sniper] ⚠️ V2 quote returned 0 tokens. FORCING transaction anyway.`)
        }
        const minOut = 0n // Force 0 slippage to guarantee transaction execution

        console.log(`[Sniper] V2 Buy: ${this.config.buyAmount} native → ${newToken.slice(0, 10)}...`)
        console.log(`[Sniper] V2 Expected: ${ethers.formatEther(expectedOut)}, Min: ${ethers.formatEther(minOut)}`)

        tx = await router.swapExactETHForTokensSupportingFeeOnTransferTokens(
          minOut, [weth, newToken], signer.address, deadline,
          { value: buyAmount, ...gasParams }
        )
      }

      console.log(`[Sniper] 📤 Tx sent: ${tx.hash}`)
      const receipt = await tx.wait(1)

      if (!receipt || receipt.status === 0) {
        throw new Error('Transaction reverted')
      }

      console.log(`[Sniper] ✅ Buy confirmed: ${tx.hash} | Gas: ${receipt.gasUsed}`)

      // Track position for TP/SL monitoring
      const tokenBalance = await this.getTokenBalanceOf(newToken, signer.address, provider)
      // ── BLACKLIST: Mark token as bought to prevent duplicate buys ──
      this.boughtTokens.add(newToken.toLowerCase())
      this.positions.push({
        tokenAddress: newToken,
        tokenSymbol: pool.token0.address.toLowerCase() === weth.toLowerCase() ? pool.token1.symbol : pool.token0.symbol,
        buyPrice: Number(ethers.formatEther(buyAmount)) / Number(ethers.formatEther(expectedOut)),
        buyAmount: tokenBalance,
        buyTimestamp: Date.now(),
        dexKey,
        chainId: this.config.chainId,
        wethAddress: weth,
        monitorFailCount: 0,
      })

      const result: SnipeResult = {
        success: true,
        poolEvent: pool,
        buyPrice: ethers.formatEther(buyAmount),
        txHash: tx.hash,
        timestamp: Date.now(),
      }
      this.status.snipesSuccessful++
      this.history.unshift(result)
      if (this.history.length > 50) this.history.pop()
      this.emitToRenderer(IPC_CHANNELS.SNIPER.ON_SNIPE_EXECUTED, result)
    } catch (error: any) {
      console.error(`[Sniper] ❌ Buy failed:`, error.message?.slice(0, 120))
      const result: SnipeResult = {
        success: false, poolEvent: pool, error: error.message?.slice(0, 200), timestamp: Date.now(),
      }
      this.history.unshift(result)
      if (this.history.length > 50) this.history.pop()
      this.emitToRenderer(IPC_CHANNELS.SNIPER.ON_SNIPE_EXECUTED, result)
    }
  }

  /**
   * TP/SL Position Monitor — polls token price every 15s
   */
  private startPositionMonitor(provider: ethers.JsonRpcProvider): void {
    if (this.positionMonitor) clearInterval(this.positionMonitor)

    this.positionMonitor = setInterval(async () => {
      if (this.monitorRunning) return // a sell can take long to confirm — don't overlap cycles
      if (this.positions.length === 0) return
      this.monitorRunning = true
      try {

      for (let i = this.positions.length - 1; i >= 0; i--) {
        const pos = this.positions[i]
        try {
          const dex = DEX_CONFIGS[pos.dexKey]
          if (!dex) continue

          // Use V3 quoter for V3 positions, V2 getAmountsOut for V2
          let currentValueNative: number
          if (isV3Dex(pos.dexKey) && dex.quoterAddress) {
            try {
              const quoter = new ethers.Contract(dex.quoterAddress, V3_QUOTER_ABI, provider)
              const result = await quoter.quoteExactInputSingle.staticCall({
                tokenIn: pos.tokenAddress, tokenOut: pos.wethAddress,
                amountIn: pos.buyAmount, fee: 3000, sqrtPriceLimitX96: 0,
              })
              currentValueNative = Number(ethers.formatEther(result[0] as bigint))
            } catch {
              // V3 quote failed — try V2 as fallback
              const router = new ethers.Contract(dex.routerAddress, ROUTER_V2_ABI, provider)
              const amounts = await router.getAmountsOut(pos.buyAmount, [pos.tokenAddress, pos.wethAddress])
              currentValueNative = Number(ethers.formatEther(amounts[1] as bigint))
            }
          } else {
            const router = new ethers.Contract(dex.routerAddress, ROUTER_V2_ABI, provider)
            const currentAmountsOut = await router.getAmountsOut(pos.buyAmount, [pos.tokenAddress, pos.wethAddress])
            currentValueNative = Number(ethers.formatEther(currentAmountsOut[1]))
          }
          const buyValueNative = pos.buyPrice * Number(ethers.formatEther(pos.buyAmount))
          const multiplier = buyValueNative > 0 ? currentValueNative / buyValueNative : 0

          console.log(`[Sniper] 📊 ${pos.tokenSymbol}: ${multiplier.toFixed(2)}x (TP=${this.config.autoSellTarget ?? 2}x, SL=-${this.config.stopLoss ?? 50}%)`)

          // Take Profit
          if (multiplier >= (this.config.autoSellTarget ?? 2)) {
            console.log(`[Sniper] 🎉 Take Profit triggered: ${pos.tokenSymbol} at ${multiplier.toFixed(2)}x`)
            await this.sellAndManage(pos, i, 'TP')
          }
          // Stop Loss
          else if (multiplier <= (1 - (this.config.stopLoss ?? 50) / 100)) {
            console.log(`[Sniper] 🛑 Stop Loss triggered: ${pos.tokenSymbol} at ${multiplier.toFixed(2)}x`)
            await this.sellAndManage(pos, i, 'SL')
          }
        } catch (err) {
          // Track consecutive monitor failures — if token can't be priced, it's likely a honeypot
          pos.monitorFailCount = (pos.monitorFailCount || 0) + 1
          console.warn(`[Sniper] Monitor error for ${pos.tokenSymbol} (fail #${pos.monitorFailCount}):`, (err as Error).message?.slice(0, 60))
          if (pos.monitorFailCount >= 5) {
            // Try a blind emergency sell (minOut=0) BEFORE giving up — don't strand tokens
            console.error(`[Sniper] ⛔ ${pos.tokenSymbol} failed monitoring ${pos.monitorFailCount}x — emergency sell then blacklist`)
            const sold = await this.executeSell(pos, 'SL').catch(() => false)
            if (!sold) this.failedSellTokens.add(pos.tokenAddress.toLowerCase())
            this.logActivity('skipped', pos.tokenSymbol, pos.tokenAddress,
              sold ? `Emergency sell succeeded after ${pos.monitorFailCount} monitor failures`
                   : `⛔ Token left in wallet after ${pos.monitorFailCount} monitor failures — sell manually`
            )
            this.positions.splice(i, 1)
          }
        }
      }
      } finally {
        this.monitorRunning = false
      }
    }, 15000)
  }

  /**
   * Sell and manage retry/removal — only stop tracking on a CONFIRMED sell.
   * On failure, keep the position and retry next cycle (up to 10x) so a transient
   * RPC/route error never strands tokens permanently.
   */
  private async sellAndManage(pos: TrackedPosition, index: number, reason: 'TP' | 'SL'): Promise<void> {
    const sold = await this.executeSell(pos, reason)
    if (sold) { this.positions.splice(index, 1); return }
    pos.sellRetries = (pos.sellRetries || 0) + 1
    if (pos.sellRetries >= 10) {
      this.failedSellTokens.add(pos.tokenAddress.toLowerCase())
      this.logActivity('skipped', pos.tokenSymbol, pos.tokenAddress,
        `⛔ Sell failed ${pos.sellRetries}x (${reason}) — token left in wallet, sell manually`)
      this.positions.splice(index, 1)
    } else {
      this.logActivity('skipped', pos.tokenSymbol, pos.tokenAddress,
        `⚠️ Sell attempt ${pos.sellRetries}/10 failed (${reason}) — retrying in 15s`)
    }
  }

  /**
   * REAL SELL EXECUTION — auto-sell with approval + swap
   */
  private async executeSell(pos: TrackedPosition, reason: 'TP' | 'SL'): Promise<boolean> {
    try {
      const signer = getSignerForChain(pos.chainId)
      const dex = DEX_CONFIGS[pos.dexKey]
      if (!dex) return false

      // Query FRESH token balance (may differ from buyAmount if token has transfer fees)
      const adapter = chainManager.getEVMAdapter(pos.chainId)
      const provider = adapter?.getProvider()
      let sellAmount = pos.buyAmount
      if (provider) {
        try {
          const tokenContract = new ethers.Contract(pos.tokenAddress, ERC20_ABI, provider)
          const freshBalance = (await tokenContract.balanceOf(signer.address)) as bigint
          if (freshBalance === 0n) {
            // Nothing to sell (already sold, or tokens never arrived) — stop tracking, no retry.
            console.log(`[Sniper] ⚠️ Token balance is 0 — nothing to sell`)
            this.logActivity('skipped', pos.tokenSymbol, pos.tokenAddress, 'Token balance is 0 — position closed')
            return true
          }
          if (freshBalance !== pos.buyAmount) {
            console.log(`[Sniper] 📊 Balance changed: cached=${pos.buyAmount}, fresh=${freshBalance}`)
            sellAmount = freshBalance
          }
        } catch { /* use cached amount */ }
      }

      // Ensure approval for sell amount
      const approvalResult = await txManager.ensureApproval(
        pos.chainId, pos.tokenAddress, dex.routerAddress, sellAmount, signer
      )
      if (!approvalResult.success) {
        console.error(`[Sniper] ❌ Approval failed for sell: ${approvalResult.error}`)
        // Don't blacklist here — caller (sellAndManage) retries, then gives up after 10x.
        return false
      }

      const gasParams = await txManager.getGasParams(pos.chainId, 'fast')
      const deadline = Math.floor(Date.now() / 1000) + 300
      let tx: ethers.TransactionResponse
      let expectedNative: bigint

      // CLOSE-AT-ANY-PRICE: minOut is ALWAYS 0 on sells so the position can always
      // be closed regardless of price movement / slippage. We don't care about P&L —
      // the goal is to guarantee the position exits. expectedNative is informational only.
      if (isV3Dex(pos.dexKey) && dex.quoterAddress) {
        // V3 sell path
        const quoter = new ethers.Contract(dex.quoterAddress, V3_QUOTER_ABI, signer)
        const router = new ethers.Contract(dex.routerAddress, ROUTER_V3_ABI, signer)
        let quoteOut = 0n
        try {
          const result = await quoter.quoteExactInputSingle.staticCall({ tokenIn: pos.tokenAddress, tokenOut: pos.wethAddress, amountIn: sellAmount, fee: 3000, sqrtPriceLimitX96: 0 })
          quoteOut = result[0] as bigint
        } catch {}
        expectedNative = quoteOut
        tx = await router.exactInputSingle({ tokenIn: pos.tokenAddress, tokenOut: pos.wethAddress, fee: 3000, recipient: signer.address, deadline, amountIn: sellAmount, amountOutMinimum: 0n, sqrtPriceLimitX96: 0 }, gasParams)
      } else {
        // V2 sell path
        const router = new ethers.Contract(dex.routerAddress, ROUTER_V2_ABI, signer)
        try {
          const amountsOut = await router.getAmountsOut(sellAmount, [pos.tokenAddress, pos.wethAddress])
          expectedNative = amountsOut[1] as bigint
        } catch { expectedNative = 0n }
        // Send even if the quote is 0 — minOut=0 means the swap still executes
        tx = await router.swapExactTokensForETHSupportingFeeOnTransferTokens(sellAmount, 0n, [pos.tokenAddress, pos.wethAddress], signer.address, deadline, gasParams)
      }

      const receipt = await tx.wait(1)
      // Verify the sell actually succeeded on-chain — a reverted tx must NOT count as sold
      // (otherwise the position is dropped while tokens remain in the wallet).
      if (!receipt || receipt.status !== 1) {
        console.warn(`[Sniper] ⚠️ ${reason} Sell tx reverted: ${tx.hash}`)
        return false
      }
      const sellValue = Number(ethers.formatEther(expectedNative))

      console.log(`[Sniper] ✅ ${reason} Sell confirmed: ${tx.hash} | Got: ${sellValue.toFixed(4)} native`)

      this.emitToRenderer(IPC_CHANNELS.SNIPER.ON_SNIPE_EXECUTED, {
        success: true,
        poolEvent: { token0: { symbol: pos.tokenSymbol }, token1: { symbol: 'NATIVE' } },
        buyPrice: `SELL (${reason})`,
        txHash: tx.hash,
        timestamp: Date.now(),
      })
      return true
    } catch (error: any) {
      console.error(`[Sniper] ❌ ${reason} Sell failed:`, error.message?.slice(0, 120))
      // Don't blacklist here — caller (sellAndManage) retries, then gives up after 10x.
      return false
    }
  }

  private async getTokenBalanceOf(tokenAddress: string, walletAddress: string, provider: ethers.JsonRpcProvider): Promise<bigint> {
    try {
      const token = new ethers.Contract(tokenAddress, ERC20_ABI, provider)
      return await token.balanceOf(walletAddress)
    } catch {
      return 0n
    }
  }

  private emitToRenderer(channel: string, data: unknown): void {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(channel, data)
    }
  }
}

export const sniperStrategy = new SniperStrategy()
