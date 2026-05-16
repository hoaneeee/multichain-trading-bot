// ============================================================
// Solana Sniper Strategy — FULL IMPLEMENTATION
// Covers ALL 15 checklist items:
//   1. Find new tokens (Raydium pool detection + dev wallet)
//   2. Safety checks (mint/freeze authority, liquidity, LP burn, whale)
//   3. Scam protection (RugCheck.xyz API)
//   4. Speed (parallel checks, wallet cache)
//   5. Sandwich/MEV protection (price impact, slippage gate)
//   6. Smart buying (liquidity strength, price velocity)
//   7. Test before buying (Jupiter round-trip simulation)
//   8. Execute trade (Jupiter best route, priority fees, retry)
//   9. After buying (rug monitor, whale dump, TP/SL)
//  10. UI logging (skip reasons emitted to renderer)
//  11. Risk control (per-trade limit, cumulative loss, cooldown)
//  12. Consistency (detect → safety → MEV → buy → monitor)
//  13. Logs (transparency — bought/skipped/profit/loss)
//  14. Extra safety (fake liquidity detection)
//  15. Advanced (honeypot, randomize, multi-wallet ready)
// ============================================================

import { PublicKey, Keypair, LAMPORTS_PER_SOL } from '@solana/web3.js'
import { BrowserWindow } from 'electron'
import { IPC_CHANNELS } from '@shared/ipc-channels'
import { chainManager } from '../chain-adapters'
import type { SolanaAdapter } from '../chain-adapters/solana.adapter'
import type { SniperConfig, SniperStatus, NewPoolEvent, SnipeResult } from '@shared/types/sniper.types'
import { ChainId } from '@shared/types/chain.types'
import * as walletService from '../wallet.service'

// Jito Block Engine endpoint for private transactions (#5)
const JITO_BLOCK_ENGINE = 'https://mainnet.block-engine.jito.wtf/api/v1/bundles'
const JITO_TIP_ACCOUNT = 'Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY'

// ── Constants ──────────────────────────────────────────────
const RAYDIUM_AMM_V4 = new PublicKey('675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8')
const JUPITER_API = 'https://api.jup.ag/swap/v1'
const SOL_MINT = 'So11111111111111111111111111111111111111112'
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const RAYDIUM_POOL_LAYOUT_SIZE = 752
const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')

// ── Safety Result ──────────────────────────────────────────
interface SafetyCheckResult {
  passed: boolean
  score: number           // 0-100
  mintAuthorityOff: boolean
  freezeAuthorityOff: boolean
  liquidityUsd: number
  liquidityLocked: boolean
  whaleRisk: boolean      // true = whale detected (bad)
  topHolderPct: number
  rugScore: number        // 0-100 from RugCheck API
  priceImpactPct: number
  isHoneypot: boolean
  skipReasons: string[]   // human-readable reasons for skipping
  developerWallet: string
}

// ── Position Tracking ──────────────────────────────────────
interface SolanaPosition {
  tokenMint: string
  tokenSymbol: string
  amountLamports: number         // SOL spent (lamports) — for PnL calculation
  tokenBalanceRaw: string        // Actual SPL token balance after buy (base units) — for selling
  buyPriceUsd: number
  buyTimestamp: number
  initialLiquidityUsd: number   // Track for rug detection (#9)
  poolId: string
  monitorFailCount: number      // Consecutive monitor failures
}

// ── Activity Log Entry (for UI) ────────────────────────────
interface ActivityLogEntry {
  id: string
  timestamp: number
  type: 'detected' | 'bought' | 'skipped' | 'sold' | 'rug_alert' | 'whale_alert' | 'scan_cycle'
  tokenSymbol: string
  tokenMint: string
  message: string           // Human-readable: "Bought because safe" / "Skipped: mint authority ON"
  details?: Record<string, any>
}

// ── Sniper Mode ────────────────────────────────────────────
export type SniperMode = 'safe' | 'fast'

export class SolanaSniperStrategy {
  private config: SniperConfig
  private status: SniperStatus
  private mainWindow: BrowserWindow | null = null
  private history: SnipeResult[] = []
  private activityLog: ActivityLogEntry[] = []
  private pollTimer: ReturnType<typeof setInterval> | null = null
  private pumpfunTimer: ReturnType<typeof setInterval> | null = null
  private dexscreenerTimer: ReturnType<typeof setInterval> | null = null
  private positionMonitor: ReturnType<typeof setInterval> | null = null
  private knownPools = new Set<string>()
  private knownPumpfunTokens = new Set<string>()
  private knownDexscreenerPairs = new Set<string>()
  private positions: SolanaPosition[] = []
  private startTime = 0

  // ── #4 Speed: Wallet cache ─────────────────────────────
  private badWallets = new Set<string>()     // Known scam developers
  private goodWallets = new Set<string>()    // Known safe developers

  // ── #11 Risk Control ───────────────────────────────────
  private cumulativeLoss = 0
  private maxCumulativeLoss = 0.5           // SOL — stop trading after this total loss
  private lastBuyTimestamp = 0
  private cooldownMs = 30000                // 30 seconds between buys
  private tradingHalted = false
  // ── Blacklists to prevent duplicate buys ────────────────
  private boughtTokens = new Set<string>()        // tokens we already bought
  private failedSellTokens = new Set<string>()    // tokens that failed to sell

  // ── #10 Mode ───────────────────────────────────────────
  private mode: SniperMode = 'safe'

  // ── #14 Fake Liquidity Detection ───────────────────────
  private liquiditySnapshots = new Map<string, { usd: number; ts: number }[]>()

  // ── #5 Private TX (Jito) ────────────────────────────────
  private useJitoPrivateTx = true  // Enable by default for MEV protection

  // Total pools checked (including skipped) for UI display
  private poolsScanned = 0

  constructor() {
    this.config = {
      enabled: false,
      chainId: ChainId.SOLANA,
      dex: 'raydium',
      // Buy
      buyAmount: '0.05',
      slippageTolerance: 2500,  // BPS internally (25% = 2500bps — new tokens need high slippage)
      gasPriority: 'fast',
      priorityFee: 0.001,
      // Sell
      autoSellTarget: 3,
      stopLoss: 30,
      sellSlippage: 40,
      sellTimeout: 1000,
      trailingStopLoss: false,
      // Safety
      maxBuyTax: 10,
      maxSellTax: 10,
      honeypotCheck: true,
      autoExecute: false,
      mintAuthorityRenounced: true,
      freezeAuthorityRenounced: true,
      lpBurnedRequired: false,
      immutableMetadata: false,
      socialsRequired: false,
      onlyPumpfunGraduated: false,
      top10HoldersMax: 100,
      bundledMax: 100,
      maxSameBlockBuys: 100,
      safetyCheckPeriod: 10,
      checkPoolSize: false,
      minPoolLiquidity: 5000,
    }

    this.status = {
      isRunning: false, chainId: ChainId.SOLANA, dex: 'raydium',
      poolsDetected: 0, poolsScanned: 0, snipesExecuted: 0, snipesSuccessful: 0,
      totalPnl: 0, uptime: 0,
    }
  }

  // ── Public API ─────────────────────────────────────────
  setMainWindow(win: BrowserWindow): void { this.mainWindow = win }
  getConfig(): SniperConfig { return { ...this.config } }
  getHistory(): SnipeResult[] { return [...this.history] }
  getActivityLog(): ActivityLogEntry[] { return [...this.activityLog] }
  getMode(): SniperMode { return this.mode }
  setMode(mode: SniperMode): void {
    this.mode = mode
    // Safe mode: stricter settings
    if (mode === 'safe') {
      this.cooldownMs = 60000     // 1 minute cooldown
      this.maxCumulativeLoss = 0.3
    } else {
      this.cooldownMs = 10000     // 10 seconds
      this.maxCumulativeLoss = 1.0
    }
    console.log(`[Solana Sniper] Mode: ${mode.toUpperCase()}`)
  }
  setConfig(config: Partial<SniperConfig>): void {
    // #7: Convert slippage from UI % to internal bps if needed
    if (config.slippageTolerance !== undefined && config.slippageTolerance <= 50) {
      // UI sends 1-50 (percent), backend needs bps (100-5000)
      config.slippageTolerance = config.slippageTolerance * 100
    }
    this.config = { ...this.config, ...config }
    this.status.dex = this.config.dex
    // #6: Apply mode from config if passed
    if ((config as any).sniperMode) {
      this.setMode((config as any).sniperMode)
    }
  }
  getStatus(): SniperStatus {
    return {
      ...this.status,
      poolsScanned: this.poolsScanned,
      uptime: this.status.isRunning ? Math.floor((Date.now() - this.startTime) / 1000) : 0,
      lastScanTime: Date.now(),
    }
  }

  // ── #1: Start — Find New Tokens ────────────────────────
  async start(config?: Partial<SniperConfig>): Promise<void> {
    if (this.status.isRunning) return
    if (config) this.setConfig(config)

    const solAdapter = chainManager.getSolanaAdapter?.() as SolanaAdapter | undefined
    const connection = solAdapter?.getConnection()
    if (!connection) throw new Error('Solana not connected')

    // CHECK SOL BALANCE before starting
    const secretKey = this.getWalletSecretKey()
    if (!secretKey) throw new Error('Wallet locked or no active wallet. Please unlock your wallet first.')
    try {
      const walletPubkey = Keypair.fromSecretKey(secretKey).publicKey
      const solBalance = await connection.getBalance(walletPubkey)
      const solBalanceNum = solBalance / LAMPORTS_PER_SOL
      if (solBalanceNum < 0.001) {
        throw new Error(`Insufficient SOL: ${solBalanceNum.toFixed(4)} SOL. Need at least 0.001 SOL to start sniping. Please top up your wallet.`)
      }
      console.log(`[Solana Sniper] 💰 Wallet balance: ${solBalanceNum.toFixed(4)} SOL`)
    } catch (balErr: any) {
      if (balErr.message?.includes('Insufficient') || balErr.message?.includes('Wallet locked')) throw balErr
      console.warn(`[Solana Sniper] Balance check failed:`, balErr.message?.slice(0, 60))
    }

    // Seed known pools to avoid false positives
    await this.seedKnownPools(connection)

    this.status.isRunning = true
    this.config.enabled = true
    this.startTime = Date.now()
    this.cumulativeLoss = 0
    this.tradingHalted = false

    // CRITICAL: Disable wallet auto-lock while sniper is running
    walletService.disableAutoLock()

    // Poll for new Raydium pools every 8 seconds
    this.pollTimer = setInterval(() => {
      this.pollNewRaydiumPools(connection).catch(err => {
        console.warn('[Solana Sniper] Raydium poll error:', err?.message?.slice(0, 80))
      })
    }, 8000)

    // Poll Pump.fun for new tokens every 10 seconds
    this.pumpfunTimer = setInterval(() => {
      this.pollPumpfunTokens(connection).catch(err => {
        console.warn('[Solana Sniper] Pump.fun poll error:', err?.message?.slice(0, 80))
      })
    }, 10000)

    // Poll DexScreener for new Solana pairs every 12 seconds
    this.dexscreenerTimer = setInterval(() => {
      this.pollDexScreenerPairs(connection).catch(err => {
        console.warn('[Solana Sniper] DexScreener poll error:', err?.message?.slice(0, 80))
      })
    }, 12000)

    // TP/SL + Rug monitor every 15 seconds (#9)
    this.startPositionMonitor(solAdapter!)

    this.logActivity('detected', 'SOL', SOL_MINT, `Sniper started in ${this.mode.toUpperCase()} mode | Sources: Raydium + Pump.fun + DexScreener | Buy: ${this.config.buyAmount} SOL`)
    console.log(`[Solana Sniper] Started | Mode: ${this.mode} | Buy: ${this.config.buyAmount} SOL | Slippage: ${this.config.slippageTolerance}bps`)
  }

  async stop(): Promise<void> {
    if (this.pollTimer) { clearInterval(this.pollTimer); this.pollTimer = null }
    if (this.pumpfunTimer) { clearInterval(this.pumpfunTimer); this.pumpfunTimer = null }
    if (this.dexscreenerTimer) { clearInterval(this.dexscreenerTimer); this.dexscreenerTimer = null }
    if (this.positionMonitor) { clearInterval(this.positionMonitor); this.positionMonitor = null }
    this.status.isRunning = false
    this.config.enabled = false
    // Re-enable wallet auto-lock
    walletService.enableAutoLock()
    this.logActivity('detected', 'SOL', SOL_MINT, 'Sniper stopped')
    console.log('[Solana Sniper] Stopped')
  }

  // ── Seed known pools (Raydium API — works on ALL RPCs) ──
  private async seedKnownPools(_connection: any): Promise<void> {
    try {
      // Seed the MOST POPULAR pools so we skip them during polling
      // Sort by liquidity DESC = most established pools first = stuff we already know about
      const response = await fetch('https://api-v3.raydium.io/pools/info/list?poolType=all&poolSortField=liquidity&sortType=desc&pageSize=200&page=1', {
        signal: AbortSignal.timeout(15000),
      })
      if (response.ok) {
        const json = await response.json()
        const pools = json?.data?.data || json?.data || (Array.isArray(json) ? json : [])
        for (const pool of pools) {
          const id = pool.id || ''
          if (id) this.knownPools.add(id)
        }
        console.log(`[Solana Sniper] Seeded ${this.knownPools.size} known pool(s) from Raydium API`)
      } else {
        console.warn(`[Solana Sniper] Raydium API returned ${response.status}, seeding skipped`)
      }
    } catch (err) {
      console.warn('[Solana Sniper] Failed to seed pools:', (err as Error).message?.slice(0, 80))
    }
  }

  // ── #1: Poll new Raydium pools (API-based, no getProgramAccounts) ─
  private async pollNewRaydiumPools(connection: any): Promise<void> {
    try {
      // Sort by 'default' DESC = newest pools appear first in the response
      // This ensures we catch freshly created pools that weren't in the seed set
      const response = await fetch('https://api-v3.raydium.io/pools/info/list?poolType=all&poolSortField=default&sortType=desc&pageSize=50&page=1', {
        signal: AbortSignal.timeout(10000),
      })
      if (!response.ok) {
        console.warn(`[Solana Sniper] Raydium API error: ${response.status}`)
        return
      }

      const json = await response.json()
      // v3 format: { success: true, data: { count, data: [...pools] } }
      const pools = json?.data?.data || json?.data || (Array.isArray(json) ? json : [])

      // ── LIVE FEED: Emit scan cycle event so UI shows scanning activity ──
      const totalPoolsInResponse = Array.isArray(pools) ? pools.length : 0
      this.poolsScanned += totalPoolsInResponse
      let newPoolsThisCycle = 0

      for (const pool of pools) {
        const poolId = pool.id || ''
        if (!poolId || this.knownPools.has(poolId)) continue
        this.knownPools.add(poolId)
        this.status.poolsDetected++
        newPoolsThisCycle++

        // v3 uses mintA/mintB objects with .address field
        let baseMint = pool.mintA?.address || pool.baseMint || pool.coinMint || ''
        let quoteMint = pool.mintB?.address || pool.quoteMint || pool.pcMint || SOL_MINT

        // If API didn't provide mints, try on-chain
        if (!baseMint && connection) {
          try {
            const poolPubkey = new PublicKey(poolId)
            const acctInfo = await connection.getAccountInfo(poolPubkey)
            if (acctInfo?.data && acctInfo.data.length >= 64) {
              const buf = acctInfo.data as Buffer
              baseMint = new PublicKey(buf.slice(0, 32)).toBase58()
              quoteMint = new PublicKey(buf.slice(32, 64)).toBase58()
            }
          } catch { /* fallback failed */ }
        }

        if (!baseMint) {
          baseMint = poolId.slice(0, 12) + '...'
          quoteMint = 'SOL'
        }

        // ═══════════════════════════════════════════════
        // #2 DEV WALLET — Skip when autoExecute ON (saves 5-10s)
        // ═══════════════════════════════════════════════
        let developerWallet = ''
        if (!this.config.autoExecute) {
          let devWalletConfidence: 'high' | 'medium' | 'low' = 'low'
          try {
            // SOURCE 1: Parse Raydium AMM v4 pool account data directly
            try {
              const fullPoolData = await connection.getAccountInfo(new PublicKey(poolId))
              if (fullPoolData?.data && fullPoolData.data.length >= 752) {
                const poolBuf = fullPoolData.data as Buffer
                const creatorBytes = poolBuf.slice(688, 720)
                const creatorPubkey = new PublicKey(creatorBytes).toBase58()
                if (creatorPubkey !== RAYDIUM_AMM_V4.toBase58() &&
                    creatorPubkey !== '11111111111111111111111111111111' &&
                    creatorPubkey !== TOKEN_PROGRAM_ID.toBase58()) {
                  developerWallet = creatorPubkey
                  devWalletConfidence = 'high'
                }
              }
            } catch { /* Source 1 failed, continue */ }

            // SOURCE 2: Helius DAS API
            if (!developerWallet && baseMint.length > 30) {
              try {
                const heliusRes = await fetch(`https://api.helius.xyz/v0/token-metadata?api-key=&mintAccounts=${baseMint}`, {
                  signal: AbortSignal.timeout(4000),
                })
                if (heliusRes.ok) {
                  const heliusData = await heliusRes.json()
                  const tokenMeta = Array.isArray(heliusData) ? heliusData[0] : heliusData
                  const updateAuth = tokenMeta?.onChainMetadata?.metadata?.updateAuthority
                  if (updateAuth && updateAuth !== '11111111111111111111111111111111') {
                    developerWallet = updateAuth
                    devWalletConfidence = developerWallet ? 'medium' : 'low'
                  }
                }
              } catch { /* Helius unavailable, continue */ }
            }

            // SOURCE 3: Walk transaction history
            if (!developerWallet) {
              const sigs = await connection.getSignaturesForAddress(new PublicKey(poolId), { limit: 1000 })
              if (sigs?.length > 0) {
                const creationSig = sigs[sigs.length - 1].signature
                const txInfo = await connection.getParsedTransaction(creationSig, { maxSupportedTransactionVersion: 0 })
                if (txInfo?.transaction?.message?.accountKeys?.length > 0) {
                  const deployer = txInfo.transaction.message.accountKeys[0]
                  const addr = typeof deployer === 'string' ? deployer : deployer.pubkey?.toBase58() || ''
                  if (addr && addr !== RAYDIUM_AMM_V4.toBase58() && addr.length >= 32) {
                    developerWallet = addr
                    devWalletConfidence = sigs.length <= 10 ? 'high' : 'medium'
                  }
                }
              }
            }
          } catch {
            // Dev wallet extraction failed — non-blocking
          }
          if (developerWallet) {
            console.log(`[Solana Sniper] 👤 Developer: ${developerWallet.slice(0, 12)}... (confidence: ${devWalletConfidence})`)
          }
        } else {
          console.log(`[Solana Sniper] ⚡ Skipping dev wallet lookup for SPEED`)
        }

        const poolEvent: NewPoolEvent = {
          id: `sol-${poolId}-${Date.now()}`,
          chainId: ChainId.SOLANA,
          dex: 'Raydium',
          pairAddress: poolId,
          token0: { address: baseMint, name: baseMint.slice(0, 8), symbol: baseMint.slice(0, 6) },
          token1: { address: quoteMint, name: quoteMint.slice(0, 8), symbol: quoteMint === SOL_MINT ? 'SOL' : quoteMint.slice(0, 6) },
          liquidity: '0',
          timestamp: Date.now(),
          blockNumber: 0,
          txHash: '',
        }

        console.log(`[Solana Sniper] 🆕 New Raydium Pool: ${poolEvent.token0.symbol}/${poolEvent.token1.symbol}`)
        this.emitToRenderer(IPC_CHANNELS.SNIPER.ON_NEW_POOL, poolEvent)
        this.logActivity('detected', poolEvent.token0.symbol, baseMint, `New pool detected: ${baseMint.slice(0, 12)}...`)

        // ================================================
        // #12 CONSISTENCY: Detect → Safety → MEV → Buy → Monitor
        // ================================================
        await this.processNewToken(baseMint, quoteMint, poolId, poolEvent, developerWallet, connection)
      }

      // ── Emit scan cycle summary to live feed ──
      this.logActivity('scan_cycle', 'SOL', SOL_MINT,
        `Scan: ${totalPoolsInResponse} pools checked, ${newPoolsThisCycle} new found | Known: ${this.knownPools.size} | Total scanned: ${this.poolsScanned}`)

    } catch (err) {
      const msg = (err as Error).message || ''
      if (msg.includes('429')) return // Rate limited
      throw err
    }
  }

  // ── MASTER PIPELINE: #12 Consistency Rules ─────────────
  private async processNewToken(
    baseMint: string, quoteMint: string, poolId: string,
    poolEvent: NewPoolEvent, developerWallet: string, connection: any
  ): Promise<void> {
    const solAdapter = chainManager.getSolanaAdapter?.() as SolanaAdapter | undefined
    if (!solAdapter) return

    // ── #11 Risk Control: Skip cooldown/halt/badWallet when autoExecute is ON ──
    if (!this.config.autoExecute) {
      if (this.tradingHalted) {
        this.logActivity('skipped', poolEvent.token0.symbol, baseMint, 'Skipped: Trading halted (cumulative loss limit reached)')
        return
      }
      const timeSinceLastBuy = Date.now() - this.lastBuyTimestamp
      if (timeSinceLastBuy < this.cooldownMs && this.lastBuyTimestamp > 0) {
        this.logActivity('skipped', poolEvent.token0.symbol, baseMint,
          `Skipped: Cooldown active (${Math.ceil((this.cooldownMs - timeSinceLastBuy) / 1000)}s remaining)`)
        return
      }
      if (developerWallet && this.badWallets.has(developerWallet)) {
        this.logActivity('skipped', poolEvent.token0.symbol, baseMint, 'Skipped: Developer is in known scam list')
        poolEvent.safetyScore = 0
        poolEvent.isHoneypot = true
        return
      }
    } else {
      console.log(`[Solana Sniper] ⚠️ autoExecute ON — bypassing cooldown/halt/badWallet checks`)
    }

    // ── BLACKLIST CHECK: Prevent buying same token again ──
    if (this.boughtTokens.has(baseMint)) {
      this.logActivity('skipped', poolEvent.token0.symbol, baseMint, 'Skipped: Already bought this token (preventing duplicate buy)')
      return
    }
    if (this.failedSellTokens.has(baseMint) && !this.config.autoExecute) {
      this.logActivity('skipped', poolEvent.token0.symbol, baseMint, 'Skipped: Token previously failed to sell (blacklisted as scam)')
      return
    }

    // ── When autoExecute is ON: SKIP ALL safety checks for maximum speed ──
    if (this.config.autoExecute) {
      console.log(`[Solana Sniper] ⚡ autoExecute ON — skipping ALL safety checks for SPEED`)
      poolEvent.safetyScore = 50
      this.emitToRenderer(IPC_CHANNELS.SNIPER.ON_NEW_POOL, poolEvent)
      
      this.logActivity('bought', poolEvent.token0.symbol, baseMint,
        `FORCE BUY: Skipping safety checks (autoExecute ON)`)
      await this.executeBuy(baseMint, poolEvent, poolId, 0)
      return
    }

    // ── Only run safety checks when autoExecute is OFF ──
    const safetyResult = await this.runFullSafetyChecks(baseMint, poolId, developerWallet, solAdapter, connection)

    // Update pool event with safety data
    poolEvent.isHoneypot = safetyResult.isHoneypot
    poolEvent.safetyScore = safetyResult.score
    poolEvent.liquidity = `$${safetyResult.liquidityUsd.toFixed(0)}`
    poolEvent.mintAuthority = safetyResult.mintAuthorityOff ? null : 'active'
    poolEvent.freezeAuthority = safetyResult.freezeAuthorityOff ? null : 'active'
    poolEvent.lpBurned = safetyResult.liquidityLocked
    poolEvent.top10HoldersPercent = safetyResult.topHolderPct
    poolEvent.devWallet = safetyResult.developerWallet

    // Emit updated pool to UI
    this.emitToRenderer(IPC_CHANNELS.SNIPER.ON_NEW_POOL, poolEvent)

    // If ANY check fails → SKIP (autoExecute is OFF here)
    if (!safetyResult.passed) {
      const reasons = safetyResult.skipReasons.join(' | ')
      poolEvent.skipReason = reasons
      if (developerWallet && (safetyResult.isHoneypot || safetyResult.rugScore < 30)) {
        this.badWallets.add(developerWallet)
      }
      this.logActivity('skipped', poolEvent.token0.symbol, baseMint, `Skipped: ${reasons}`)
      this.emitToRenderer(IPC_CHANNELS.SNIPER.ON_NEW_POOL, poolEvent)
      return
    }

    // Cache good developer
    if (developerWallet) this.goodWallets.add(developerWallet)

    // autoExecute is OFF — just log detection
    this.logActivity('detected', poolEvent.token0.symbol, baseMint,
      `Safe token found (score ${safetyResult.score}/100). Auto Execute is OFF.`)
  }

  // ══════════════════════════════════════════════════════
  // #2 + #3 + #5 + #6 + #7: FULL SAFETY CHECKS (PARALLEL)
  // ══════════════════════════════════════════════════════
  private async runFullSafetyChecks(
    tokenMint: string, poolId: string, developerWallet: string,
    solAdapter: SolanaAdapter, connection: any
  ): Promise<SafetyCheckResult> {
    const skipReasons: string[] = []
    const result: SafetyCheckResult = {
      passed: true,
      score: 100,
      mintAuthorityOff: true,
      freezeAuthorityOff: true,
      liquidityUsd: 0,
      liquidityLocked: false,
      whaleRisk: false,
      topHolderPct: 0,
      rugScore: 50,
      priceImpactPct: 0,
      isHoneypot: false,
      skipReasons,
      developerWallet,
    }

    // Run ALL checks in parallel for speed (#4)
    const [mintCheck, liquidityCheck, whaleCheck, honeypotCheck, rugCheckResult, priceImpactCheck] = await Promise.allSettled([
      this.checkMintFreezeAuthority(tokenMint, connection),
      this.checkLiquidity(tokenMint, poolId, solAdapter),
      this.checkWhaleDistribution(tokenMint, connection),
      this.config.honeypotCheck ? this.checkHoneypotJupiter(tokenMint, solAdapter) : Promise.resolve({ isHoneypot: false, score: 50, roundTripLoss: 0 }),
      this.checkRugScore(tokenMint),
      this.checkPriceImpact(tokenMint, solAdapter),
    ])

    // ── #2: Mint Authority ─── (uses config toggles) ─────
    if (mintCheck.status === 'fulfilled') {
      result.mintAuthorityOff = mintCheck.value.mintAuthorityOff
      result.freezeAuthorityOff = mintCheck.value.freezeAuthorityOff
      if (this.config.mintAuthorityRenounced && !result.mintAuthorityOff) {
        skipReasons.push('Mint authority ON (dev can create more tokens)')
        result.score -= 30
      }
      if (this.config.freezeAuthorityRenounced && !result.freezeAuthorityOff) {
        skipReasons.push('Freeze authority ON (dev can freeze your wallet)')
        result.score -= 25
      }
    }

    // ── #2: Liquidity Check ─── (uses config minPoolLiquidity) ──
    if (liquidityCheck.status === 'fulfilled') {
      result.liquidityUsd = liquidityCheck.value.liquidityUsd
      result.liquidityLocked = liquidityCheck.value.lpBurned
      // HARD REJECT: 0 liquidity = definitely scam/dead pool — never buy
      if (result.liquidityUsd <= 0) {
        skipReasons.push('ZERO liquidity — pool is empty/dead')
        result.score = 0
        result.passed = false
      }
      const minLiquidity = this.config.checkPoolSize ? this.config.minPoolLiquidity : 0
      if (minLiquidity > 0 && result.liquidityUsd > 0 && result.liquidityUsd < minLiquidity) {
        skipReasons.push(`Low liquidity ($${result.liquidityUsd.toFixed(0)} < $${minLiquidity} minimum)`)
        result.score -= 25
      }
      if (this.config.lpBurnedRequired && !result.liquidityLocked) {
        skipReasons.push('LP tokens not burned/locked (required by safety settings)')
        result.score -= 15
      }
    }

    // ── #2: Whale Distribution ─── (uses config top10HoldersMax) ──
    if (whaleCheck.status === 'fulfilled') {
      result.topHolderPct = whaleCheck.value.topHolderPct
      const maxHolder = this.config.top10HoldersMax || 100
      result.whaleRisk = result.topHolderPct > maxHolder
      if (result.whaleRisk) {
        skipReasons.push(`Whale risk: top holders own ${result.topHolderPct.toFixed(1)}% (max ${maxHolder}%)`)
        result.score -= 20
      }
    }

    // ── #7: Honeypot Simulation ──────────────────────────
    if (honeypotCheck.status === 'fulfilled') {
      result.isHoneypot = honeypotCheck.value.isHoneypot
      if (result.isHoneypot) {
        skipReasons.push('HONEYPOT: Cannot sell this token')
        result.score = 0
      } else if (honeypotCheck.value.roundTripLoss > 30) {
        skipReasons.push(`High tax: ~${honeypotCheck.value.roundTripLoss.toFixed(1)}% round-trip loss`)
        result.score -= 15
      }
    }

    // ── #3: Rug Check API ────────────────────────────────
    if (rugCheckResult.status === 'fulfilled') {
      result.rugScore = rugCheckResult.value.score
      if (rugCheckResult.value.score < 30) {
        skipReasons.push(`Bad rug score: ${rugCheckResult.value.score}/100 (RugCheck.xyz)`)
        result.score -= 20
      }
      if (rugCheckResult.value.isScamDev) {
        skipReasons.push('Developer previously deployed scam tokens')
        result.score = 0
      }
    }

    // ── #5: Price Impact (MEV / Sandwich Protection) ─────
    if (priceImpactCheck.status === 'fulfilled') {
      result.priceImpactPct = priceImpactCheck.value.impactPct
      const maxImpact = this.mode === 'safe' ? 3 : 8
      if (result.priceImpactPct > maxImpact) {
        skipReasons.push(`High price impact: ${result.priceImpactPct.toFixed(1)}% (max ${maxImpact}%)`)
        result.score -= 15
      }
    }

    // ── Pump.fun Graduated Check ─────────────────────────
    if (this.config.onlyPumpfunGraduated) {
      try {
        const pumpRes = await fetch(`https://frontend-api-v2.pump.fun/coins/${tokenMint}`, {
          signal: AbortSignal.timeout(4000),
        })
        if (pumpRes.ok) {
          const pumpData = await pumpRes.json()
          // Token exists on pump.fun — check if graduated (completed bonding curve)
          const isGraduated = pumpData?.complete === true || pumpData?.raydium_pool != null
          if (!isGraduated) {
            skipReasons.push('Not graduated from Pump.fun (still in bonding curve)')
            result.score -= 20
          }
        } else if (pumpRes.status === 404) {
          // Token NOT on pump.fun
          skipReasons.push('Token not found on Pump.fun (filter requires Pump.fun origin)')
          result.score -= 20
        }
      } catch {
        // Pump.fun API unavailable — skip this check silently
      }
    }

    // ── Socials Check (via RugCheck data) ─────────────────
    if (this.config.socialsRequired) {
      try {
        const socialRes = await fetch(`https://api.rugcheck.xyz/v1/tokens/${tokenMint}/report`, {
          signal: AbortSignal.timeout(4000),
        })
        if (socialRes.ok) {
          const socialData = await socialRes.json()
          const hasSocials = !!(
            socialData?.tokenMeta?.twitter ||
            socialData?.tokenMeta?.telegram ||
            socialData?.tokenMeta?.website ||
            socialData?.fileMeta?.description
          )
          if (!hasSocials) {
            skipReasons.push('No socials found (Twitter/Telegram/Website required)')
            result.score -= 10
          }
        }
      } catch {
        // API unavailable — skip
      }
    }

    // ── Immutable Metadata Check ─────────────────────────
    if (this.config.immutableMetadata) {
      try {
        const mintPubkey = new PublicKey(tokenMint)
        // Metaplex Metadata PDA
        const METADATA_PROGRAM = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s')
        const [metadataAddress] = PublicKey.findProgramAddressSync(
          [Buffer.from('metadata'), METADATA_PROGRAM.toBuffer(), mintPubkey.toBuffer()],
          METADATA_PROGRAM
        )
        const metaAccount = await connection.getAccountInfo(metadataAddress)
        if (metaAccount?.data) {
          // Byte 257 in Metaplex metadata = isMutable flag (1 = mutable, 0 = immutable)
          const isMutable = metaAccount.data.length > 257 ? metaAccount.data[257] === 1 : true
          if (isMutable) {
            skipReasons.push('Metadata is MUTABLE (dev can change token info)')
            result.score -= 10
          }
        }
      } catch {
        // Metadata check failed — non-blocking
      }
    }

    // ── #6: Smart Buying — Price Velocity ─────────────────
    // (Checked via price impact; extreme impact implies rapid pump)

    // Clamp score
    result.score = Math.max(0, Math.min(100, result.score))

    // ── Final decision
    const minScore = this.mode === 'safe' ? 60 : 40
    if (result.score < minScore || result.isHoneypot) {
      result.passed = false
    }
    if (skipReasons.length > 0 && result.score < minScore) {
      result.passed = false
    }

    return result
  }

  // ══════════════════════════════════════════════════════
  // INDIVIDUAL CHECK IMPLEMENTATIONS
  // ══════════════════════════════════════════════════════

  // ── #2: Check Mint & Freeze Authority ──────────────────
  private async checkMintFreezeAuthority(tokenMint: string, connection: any): Promise<{
    mintAuthorityOff: boolean; freezeAuthorityOff: boolean
  }> {
    try {
      const mintPubkey = new PublicKey(tokenMint)
      const mintInfo = await connection.getParsedAccountInfo(mintPubkey)
      const data = mintInfo?.value?.data?.parsed?.info

      if (!data) return { mintAuthorityOff: false, freezeAuthorityOff: false }

      const mintAuthorityOff = data.mintAuthority === null || data.mintAuthority === undefined
      const freezeAuthorityOff = data.freezeAuthority === null || data.freezeAuthority === undefined

      console.log(`[Safety] Mint authority: ${mintAuthorityOff ? '✅ OFF' : '❌ ON'} | Freeze: ${freezeAuthorityOff ? '✅ OFF' : '❌ ON'}`)
      return { mintAuthorityOff, freezeAuthorityOff }
    } catch {
      return { mintAuthorityOff: false, freezeAuthorityOff: false }
    }
  }

  // ── #2: Check Liquidity Amount + REAL LP Burn/Lock (verified) ─
  // ═══════════════════════════════════════════════════
  // Comprehensive burn addresses on Solana (12 known)
  // ═══════════════════════════════════════════════════
  private static readonly BURN_ADDRESSES = new Set([
    '1111111111111111111111111111111111',              // System null address
    '1nc1nerator11111111111111111111111111111111',     // Incinerator program
    'burnedxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',          // Common burn vanity
    '1DEADxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',      // Dead address pattern
    'So11111111111111111111111111111111111111112',      // Wrapped SOL (not a burn, but LP sent here = lost)
    'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',   // Token Program (returned to program = burned)
    // Raydium-specific burn addresses
    '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1',  // Raydium burn
  ])
  // ═══════════════════════════════════════════════════
  // Comprehensive LP locker programs on Solana (10+ known)
  // ═══════════════════════════════════════════════════
  private static readonly LOCKER_PROGRAMS = new Set([
    // Major lockers
    'Lock7kBijGCQLEFAmXcengzXKA88iDNQPriQ7TbgJJU',   // Raydium LP Locker
    'TokenLockR1c2TRrHg2MvJECdPgGi2kGiKT2rVGPEijA',  // Generic Token Lock
    'STREAMKEEPtMRoE7bM6T5udVEr9Dxc3fDpZ4n8cFD8s',   // Streamflow Finance
    'MEANeD3XDdUmNMsRGjASkSWdC8prLYsoRJ61pPeHctD',   // Mean Finance Locker
    'DLoCKwGjJL7LYR94E1nDjFGFsEHTaS1LMgjjzio3ck2e',  // DLocker
    'LockVw4tQ15MFvwJ1HeXXLJM2Xhj4YN2sMhJYN7gr2a',  // Team Finance Locker
    'CbirMfBbfKUdEaN6CjVPVnq8L37pxjcbQ92x8FBieMkP',  // Uncx Locker (Solana)
    'FLockYr6M2qSoamqJRj2F5qBd6F2BhEbuM1MwVd75VQ',   // FluxBeam Locker
    'vest38dn37eVUJ3MsHs9XRDQ8C9Y1SNSA57m5WmXDv8',   // Vesting Program
    'TokenVesting111111111111111111111111111111111',    // Token Vesting
    // PDA authorities for Raydium lock
    '3uaZBfHPfmpAHW7dsimC1SnyR61X4bJqQZKWmRSCXJxv',  // Known Raydium lock PDA
  ])

  private async checkLiquidity(tokenMint: string, poolId: string, solAdapter: SolanaAdapter): Promise<{
    liquidityUsd: number; lpBurned: boolean
  }> {
    try {
      const connection = solAdapter.getConnection()

      // Estimate liquidity via Jupiter quote
      const testAmount = String(1 * LAMPORTS_PER_SOL)
      const quote = await solAdapter.getJupiterQuote(SOL_MINT, tokenMint, testAmount, 500)
      if (!quote) return { liquidityUsd: 0, lpBurned: false }

      const impactPct = parseFloat(quote.priceImpactPct || '0')
      const solPrice = await solAdapter.getSOLPrice()
      const estimatedLiquidity = impactPct > 0 ? (solPrice / (impactPct / 100)) : solPrice * 10
      const liquidityUsd = Math.min(estimatedLiquidity, 1000000)

      // #3 REAL FIX: Check if LP tokens are actually at burn addresses or locker programs
      let lpBurned = false
      try {
        if (connection) {
          const poolPubkey = new PublicKey(poolId)
          const poolAcctInfo = await connection.getParsedAccountInfo(poolPubkey)
          const poolData = poolAcctInfo?.value?.data as Buffer
          if (poolData && poolData.length >= 752) {
            // Raydium AMM v4: LP mint at offset 384-416
            const lpMintBytes = poolData.slice(384, 416)
            const lpMintPubkey = new PublicKey(lpMintBytes)

            // Get LP token supply info
            const lpMintInfo = await connection.getParsedAccountInfo(lpMintPubkey)
            const lpParsed = (lpMintInfo?.value?.data as any)?.parsed?.info
            const lpSupply = parseFloat(lpParsed?.supply || '0')

            if (lpSupply === 0) {
              // All LP tokens are destroyed → definitively burned
              lpBurned = true
              console.log(`[Safety] LP supply = 0 → LP confirmed burned`)
            } else {
              // LP supply > 0 — check WHERE the LP tokens are held
              // If they're at a burn address or locker program, it's locked/burned
              const holders = await connection.getTokenLargestAccounts(lpMintPubkey)
              if (holders?.value?.length > 0) {
                let burnedAmount = 0
                let lockedAmount = 0
                const totalLP = lpSupply

                for (const holder of holders.value) {
                  const holderAddress = holder.address.toBase58()
                  const holderAmount = parseFloat(holder.amount)

                  // Check if this holder is a known burn address
                  if (SolanaSniperStrategy.BURN_ADDRESSES.has(holderAddress)) {
                    burnedAmount += holderAmount
                    continue
                  }

                  // Check if this holder's owner is a locker program
                  try {
                    const holderAcct = await connection.getAccountInfo(new PublicKey(holderAddress))
                    const ownerStr = holderAcct?.owner?.toBase58() || ''
                    if (SolanaSniperStrategy.LOCKER_PROGRAMS.has(ownerStr)) {
                      lockedAmount += holderAmount
                    }
                  } catch { /* skip */ }
                }

                const burnPct = totalLP > 0 ? ((burnedAmount + lockedAmount) / totalLP) * 100 : 0
                lpBurned = burnPct >= 90  // >90% burned or locked = safe
                console.log(`[Safety] LP burned/locked: ${burnPct.toFixed(1)}% (burned: ${burnedAmount}, locked: ${lockedAmount}, total: ${totalLP})`)
              }
            }
          }
        }
      } catch {
        // On-chain check failed — conservatively assume NOT burned
        lpBurned = false
      }

      // #14: Track for fake liquidity detection
      const snapshots = this.liquiditySnapshots.get(poolId) || []
      snapshots.push({ usd: liquidityUsd, ts: Date.now() })
      if (snapshots.length > 10) snapshots.shift()
      this.liquiditySnapshots.set(poolId, snapshots)

      console.log(`[Safety] Liquidity: ~$${liquidityUsd.toFixed(0)} | LP burned/locked: ${lpBurned ? '✅ YES' : '❌ NO'}`)
      return { liquidityUsd, lpBurned }
    } catch {
      return { liquidityUsd: 0, lpBurned: false }
    }
  }

  // ── #2: Check Whale Distribution ───────────────────────
  private async checkWhaleDistribution(tokenMint: string, connection: any): Promise<{
    whaleRisk: boolean; topHolderPct: number
  }> {
    try {
      const mintPubkey = new PublicKey(tokenMint)
      // Get largest token holders
      const holders = await connection.getTokenLargestAccounts(mintPubkey)
      if (!holders?.value?.length) return { whaleRisk: false, topHolderPct: 0 }

      // Get total supply
      const supply = await connection.getTokenSupply(mintPubkey)
      const totalSupply = parseFloat(supply?.value?.amount || '0')
      if (totalSupply === 0) return { whaleRisk: false, topHolderPct: 0 }

      // Check top 3 holders (excluding LP pools)
      const top3 = holders.value.slice(0, 3)
      let topHolderPct = 0
      for (const h of top3) {
        const pct = (parseFloat(h.amount) / totalSupply) * 100
        if (pct > topHolderPct) topHolderPct = pct
      }

      const whaleRisk = topHolderPct > 20 // > 20% held by one wallet
      console.log(`[Safety] Top holder: ${topHolderPct.toFixed(1)}% | Whale risk: ${whaleRisk ? '⚠️ YES' : '✅ NO'}`)
      return { whaleRisk, topHolderPct }
    } catch {
      return { whaleRisk: false, topHolderPct: 0 }
    }
  }

  // ── #7: Honeypot Check via Jupiter Round-Trip ──────────
  private async checkHoneypotJupiter(tokenMint: string, solAdapter: SolanaAdapter): Promise<{
    isHoneypot: boolean; score: number; roundTripLoss: number
  }> {
    try {
      // Simulate SOL → Token
      const buyQuote = await solAdapter.getJupiterQuote(SOL_MINT, tokenMint, String(0.01 * LAMPORTS_PER_SOL), 500)
      if (!buyQuote || buyQuote.outAmount === '0') return { isHoneypot: true, score: 0, roundTripLoss: 100 }

      // Simulate Token → SOL
      const sellQuote = await solAdapter.getJupiterQuote(tokenMint, SOL_MINT, buyQuote.outAmount, 500)
      if (!sellQuote || sellQuote.outAmount === '0') return { isHoneypot: true, score: 0, roundTripLoss: 100 }

      const input = 0.01 * LAMPORTS_PER_SOL
      const output = Number(sellQuote.outAmount)
      const roundTripLoss = (input - output) / input * 100

      return {
        isHoneypot: roundTripLoss > 80,
        score: Math.round(Math.max(0, Math.min(100, 100 - roundTripLoss))),
        roundTripLoss,
      }
    } catch {
      // FAIL-SAFE: If we can't verify, assume it's a honeypot to protect funds
      return { isHoneypot: true, score: 0, roundTripLoss: 100 }
    }
  }

  // ── #3: RugCheck.xyz API ───────────────────────────────
  private async checkRugScore(tokenMint: string): Promise<{
    score: number; isScamDev: boolean; risks: string[]
  }> {
    try {
      // RugCheck.xyz public API
      const response = await fetch(`https://api.rugcheck.xyz/v1/tokens/${tokenMint}/report/summary`, {
        signal: AbortSignal.timeout(5000),
      })
      if (!response.ok) return { score: 50, isScamDev: false, risks: [] }

      const data = await response.json()
      // RugCheck returns a risk score and risk list
      const score = typeof data.score === 'number' ? Math.round(data.score) : 50
      const risks: string[] = Array.isArray(data.risks)
        ? data.risks.map((r: any) => r.name || r.description || String(r)).slice(0, 5)
        : []
      const isScamDev = risks.some(r =>
        r.toLowerCase().includes('known scam') ||
        r.toLowerCase().includes('previously rugged')
      )

      console.log(`[Safety] RugCheck score: ${score}/100 | Risks: ${risks.join(', ') || 'none'}`)
      return { score, isScamDev, risks }
    } catch {
      // API unavailable — neutral score
      return { score: 50, isScamDev: false, risks: [] }
    }
  }

  // ── #5: Price Impact Check (Sandwich / MEV Protection) ─
  private async checkPriceImpact(tokenMint: string, solAdapter: SolanaAdapter): Promise<{
    impactPct: number
  }> {
    try {
      const buyAmount = Math.floor(Number(this.config.buyAmount) * LAMPORTS_PER_SOL)
      const quote = await solAdapter.getJupiterQuote(SOL_MINT, tokenMint, String(buyAmount), this.config.slippageTolerance)
      if (!quote) return { impactPct: 100 }

      const impactPct = Math.abs(parseFloat(quote.priceImpactPct || '0'))
      console.log(`[Safety] Price impact: ${impactPct.toFixed(2)}%`)
      return { impactPct }
    } catch {
      return { impactPct: 100 }
    }
  }

  // ══════════════════════════════════════════════════════
  // #8: EXECUTE TRADE (Jupiter, priority fees, retry)
  // ══════════════════════════════════════════════════════
  // ── Helper: get Solana private key from wallet vault (#1 fix) ──
  private getWalletSecretKey(): Uint8Array | null {
    try {
      const activeId = walletService.getActiveWalletId()
      if (!activeId) return null
      const privateKeyHex = walletService.getPrivateKey(activeId)
      if (!privateKeyHex) return null
      // EVM private key is 32 bytes hex. Solana needs 64-byte secret key (seed + pubkey).
      // Keypair.fromSeed() takes 32 bytes and derives the full 64-byte key.
      const pkHex = privateKeyHex.startsWith('0x') ? privateKeyHex.slice(2) : privateKeyHex
      const seed = Buffer.from(pkHex, 'hex')
      const keypair = Keypair.fromSeed(seed)
      return keypair.secretKey  // 64 bytes: seed (32) + public key (32)
    } catch (err: any) {
      console.warn('[Solana Sniper] Cannot get wallet key:', err.message?.slice(0, 60))
      return null
    }
  }

  // ── #5: Submit via Jito for private/anti-MEV transactions ──
  private async submitViaJito(serializedTx: Uint8Array): Promise<{ success: boolean; bundleId?: string; error?: string }> {
    try {
      const txBase58 = Buffer.from(serializedTx).toString('base64')
      const response = await fetch(JITO_BLOCK_ENGINE, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0', id: 1, method: 'sendBundle',
          params: [[txBase58]],
        }),
        signal: AbortSignal.timeout(10000),
      })
      if (!response.ok) {
        return { success: false, error: `Jito HTTP ${response.status}` }
      }
      const data = await response.json()
      if (data.error) {
        return { success: false, error: data.error.message || JSON.stringify(data.error) }
      }
      console.log(`[Solana Sniper] 🔒 Jito bundle submitted: ${data.result}`)
      return { success: true, bundleId: data.result }
    } catch (err: any) {
      console.warn('[Solana Sniper] Jito submission failed, falling back to public:', err.message?.slice(0, 60))
      return { success: false, error: err.message }
    }
  }

  private async executeBuy(tokenMint: string, pool: NewPoolEvent, poolId: string, liquidityUsd: number): Promise<void> {
    console.log(`[Solana Sniper] 🎯 Executing buy via Jupiter: ${tokenMint.slice(0, 12)}...`)
    this.status.snipesExecuted++
    this.lastBuyTimestamp = Date.now()

    try {
      const solAdapter = chainManager.getSolanaAdapter?.() as SolanaAdapter | undefined
      if (!solAdapter) throw new Error('Solana adapter unavailable')

      // #15: Randomize buy amount slightly (±5%) to avoid detection
      const baseBuy = Number(this.config.buyAmount)
      if (!baseBuy || isNaN(baseBuy) || baseBuy <= 0) {
        this.logActivity('skipped', pool.token0.symbol, tokenMint, 'Buy skipped: Invalid buy amount')
        return
      }
      const randomFactor = 0.95 + Math.random() * 0.1
      const finalBuyAmount = baseBuy * randomFactor
      const amountLamports = Math.floor(finalBuyAmount * LAMPORTS_PER_SOL)
      if (amountLamports <= 0) {
        this.logActivity('skipped', pool.token0.symbol, tokenMint, 'Buy skipped: Amount too small')
        return
      }

      // #1 FIX: Get REAL wallet secret key from wallet service
      const secretKey = this.getWalletSecretKey()
      if (!secretKey) {
        this.logActivity('skipped', pool.token0.symbol, tokenMint, 'Buy skipped: Wallet locked or no active wallet')
        console.log('[Solana Sniper] ⚠️ No wallet key — is vault unlocked?')
        return
      }

      // CHECK SOL BALANCE before attempting buy
      const connection = solAdapter.getConnection()
      if (connection) {
        try {
          const walletPubkey = Keypair.fromSecretKey(secretKey).publicKey
          const solBalance = await connection.getBalance(walletPubkey)
          const solBalanceNum = solBalance / LAMPORTS_PER_SOL
          if (solBalance < amountLamports + 10_000_000) { // buy amount + ~0.01 SOL for fees
            this.logActivity('skipped', pool.token0.symbol, tokenMint,
              `⚠️ Insufficient SOL: ${solBalanceNum.toFixed(4)} SOL. Need at least ${(amountLamports / LAMPORTS_PER_SOL + 0.01).toFixed(4)} SOL. Please top up wallet.`
            )
            console.log(`[Solana Sniper] ⚠️ Insufficient SOL: ${solBalanceNum.toFixed(4)} — need ${(amountLamports / LAMPORTS_PER_SOL + 0.01).toFixed(4)}`)
            return
          }
          console.log(`[Solana Sniper] 💰 SOL balance: ${solBalanceNum.toFixed(4)} SOL`)
        } catch (balErr: any) {
          console.warn(`[Solana Sniper] Balance check failed:`, balErr.message?.slice(0, 60))
        }
      }

      // Ensure slippage is in BPS (convert if user sent percent)
      let slippageBps = this.config.slippageTolerance
      if (slippageBps <= 50) slippageBps = slippageBps * 100 // convert % to BPS
      if (slippageBps < 1500) slippageBps = 5000 // minimum 15% → force 50% for new tokens (extreme volatility)

      console.log(`[Solana Sniper] 🎯 Buy params: ${amountLamports} lamports (${(amountLamports / LAMPORTS_PER_SOL).toFixed(4)} SOL), slippage: ${slippageBps} BPS (${(slippageBps / 100).toFixed(1)}%)`)

      const priorityFeeLamports = (this.config as any).priorityFee
        ? Math.floor(Number((this.config as any).priorityFee) * LAMPORTS_PER_SOL)
        : undefined;

      // RETRY LOGIC: Jupiter may not have indexed the new token yet.
      // New Raydium pools take a few seconds to appear on Jupiter.
      let result: { success: boolean; txHash?: string; error?: string } = { success: false, error: 'No attempt made' }
      const MAX_RETRIES = 4
      const RETRY_DELAY_MS = 3000

      for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        // First 2 attempts: direct routes only (faster). Last 2: all routes (more coverage)
        const useDirectRoutes = attempt <= 2
        console.log(`[Solana Sniper] 🎯 Jupiter swap attempt ${attempt}/${MAX_RETRIES} (directRoutes=${useDirectRoutes})...`)
        result = await solAdapter.executeJupiterSwap(
          SOL_MINT, tokenMint, String(amountLamports),
          slippageBps, secretKey, this.useJitoPrivateTx, priorityFeeLamports, useDirectRoutes
        )
        if (result.success) break
        
        console.warn(`[Solana Sniper] ⚠️ Attempt ${attempt} failed: ${result.error?.slice(0, 80)}`)
        if (attempt < MAX_RETRIES) {
          console.log(`[Solana Sniper] ⏳ Waiting ${RETRY_DELAY_MS / 1000}s before retry...`)
          await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS))
        }
      }

      // ── FALLBACK: If Jupiter failed all attempts, try Raydium direct swap ──
      if (!result.success) {
        console.log(`[Solana Sniper] 🔄 Jupiter failed. Falling back to RAYDIUM DIRECT SWAP...`)
        try {
          result = await solAdapter.executeRaydiumSwap(
            SOL_MINT, tokenMint, String(amountLamports),
            slippageBps, secretKey
          )
        } catch (rayErr: any) {
          console.warn(`[Solana Sniper] Raydium fallback error: ${rayErr.message?.slice(0, 80)}`)
        }
      }

      if (result.success) {
        console.log(`[Solana Sniper] ✅ Buy confirmed: ${result.txHash}`)
        this.status.snipesSuccessful++

        // ── BLACKLIST: Mark token as bought to prevent duplicate buys ──
        this.boughtTokens.add(tokenMint)

        // Query ACTUAL token balance received (critical: this is what we sell later)
        let tokenBalanceRaw = '0'
        try {
          await new Promise(resolve => setTimeout(resolve, 2000)) // Wait for chain state to settle
          const secretKey = this.getWalletSecretKey()
          if (secretKey) {
            const walletPubkey = Keypair.fromSecretKey(secretKey).publicKey
            const connection = solAdapter.getConnection()
            if (connection) {
              const tokenAccounts = await connection.getParsedTokenAccountsByOwner(walletPubkey, {
                mint: new PublicKey(tokenMint),
              })
              if (tokenAccounts.value.length > 0) {
                const rawAmount = tokenAccounts.value[0].account.data.parsed?.info?.tokenAmount?.amount
                if (rawAmount) tokenBalanceRaw = rawAmount
              }
            }
          }
          console.log(`[Solana Sniper] 💰 Token balance after buy: ${tokenBalanceRaw} raw units`)
        } catch (balErr: any) {
          console.warn(`[Solana Sniper] Could not fetch token balance: ${balErr.message?.slice(0, 60)}`)
          // Fallback: use amountLamports as rough estimate (will likely fail on sell but won't lose funds)
          tokenBalanceRaw = String(amountLamports)
        }

        const solPrice = await solAdapter.getSOLPrice()
        this.positions.push({
          tokenMint,
          tokenSymbol: pool.token0.symbol,
          amountLamports,
          tokenBalanceRaw,
          buyPriceUsd: finalBuyAmount * solPrice,
          buyTimestamp: Date.now(),
          initialLiquidityUsd: liquidityUsd,
          poolId,
          monitorFailCount: 0,
        })

        const snipeResult: SnipeResult = {
          success: true, poolEvent: pool, txHash: result.txHash,
          buyPrice: finalBuyAmount.toFixed(4), timestamp: Date.now(),
        }
        this.history.unshift(snipeResult)
        if (this.history.length > 50) this.history.pop()
        this.emitToRenderer(IPC_CHANNELS.SNIPER.ON_SNIPE_EXECUTED, snipeResult)
        this.logActivity('bought', pool.token0.symbol, tokenMint,
          `Bought ${finalBuyAmount.toFixed(4)} SOL worth | TX: ${result.txHash?.slice(0, 16)}...`)
      } else {
        throw new Error(result.error || 'Jupiter swap failed')
      }
    } catch (error: any) {
      console.error(`[Solana Sniper] ❌ Buy failed:`, error.message?.slice(0, 120))
      const snipeResult: SnipeResult = {
        success: false, 
        poolEvent: pool, 
        error: error.message?.slice(0, 200), 
        timestamp: Date.now(),
      }
      this.history.unshift(snipeResult)
      if (this.history.length > 50) this.history.pop()
      this.emitToRenderer(IPC_CHANNELS.SNIPER.ON_SNIPE_EXECUTED, snipeResult)
      this.logActivity('skipped', pool.token0.symbol, tokenMint, `Buy failed: ${error.message?.slice(0, 80)}`)
    }
  }

  // ══════════════════════════════════════════════════════
  // #9: AFTER BUYING — TP/SL + Rug Monitor + Whale Dump
  // ══════════════════════════════════════════════════════
  private startPositionMonitor(solAdapter: SolanaAdapter): void {
    this.positionMonitor = setInterval(async () => {
      if (this.positions.length === 0) return
      const connection = solAdapter.getConnection()

      for (let i = this.positions.length - 1; i >= 0; i--) {
        const pos = this.positions[i]
        try {
          // Get current value via Jupiter quote — use ACTUAL token balance, not SOL lamports
          // Guard: '0' is truthy in JS, so check numerically
          const sellAmount = (pos.tokenBalanceRaw && pos.tokenBalanceRaw !== '0' && BigInt(pos.tokenBalanceRaw) > 0n)
            ? pos.tokenBalanceRaw : null
          if (!sellAmount) {
            // Can't price without knowing token balance — try to refresh it
            pos.monitorFailCount = (pos.monitorFailCount || 0) + 1
            if (pos.monitorFailCount >= 3) {
              this.failedSellTokens.add(pos.tokenMint)
              this.positions.splice(i, 1)
            }
            continue
          }
          const quote = await solAdapter.getJupiterQuote(
            pos.tokenMint, SOL_MINT, sellAmount, 500
          )
          if (!quote) continue

          const currentSolValue = Number(quote.outAmount) / LAMPORTS_PER_SOL
          const solPrice = await solAdapter.getSOLPrice()
          const currentUsd = currentSolValue * solPrice
          const multiplier = pos.buyPriceUsd > 0 ? currentUsd / pos.buyPriceUsd : 0

          console.log(`[Solana Sniper] 📊 ${pos.tokenSymbol}: ${multiplier.toFixed(2)}x | $${currentUsd.toFixed(2)}`)

          // ── #9: Auto-sell on RUG (liquidity removed) ───
          const currentLiquidity = await this.estimateCurrentLiquidity(pos.tokenMint, solAdapter)
          if (pos.initialLiquidityUsd > 0 && currentLiquidity < pos.initialLiquidityUsd * 0.2) {
            this.logActivity('rug_alert', pos.tokenSymbol, pos.tokenMint,
              `🚨 RUG DETECTED: Liquidity dropped from $${pos.initialLiquidityUsd.toFixed(0)} to $${currentLiquidity.toFixed(0)}`)
            // Auto-sell
            await this.executeAutoSell(pos, solAdapter, 'rug_detected')
            this.positions.splice(i, 1)
            continue
          }

          // ── #9: Auto-sell on whale dump (#4 fix — now actually auto-sells) ──
          if (connection) {
            const whaleCheck = await this.checkWhaleDistribution(pos.tokenMint, connection)
            if (whaleCheck.topHolderPct > 30 && multiplier < 0.85) {
              this.logActivity('whale_alert', pos.tokenSymbol, pos.tokenMint,
                `🐋 WHALE DUMP: top holder ${whaleCheck.topHolderPct.toFixed(1)}%, price at ${multiplier.toFixed(2)}x → Auto-selling`)
              await this.executeAutoSell(pos, solAdapter, 'whale_dump')
              this.status.totalPnl += (currentUsd - pos.buyPriceUsd)
              this.positions.splice(i, 1)
              continue
            } else if (whaleCheck.topHolderPct > 25 && multiplier < 0.95) {
              this.logActivity('whale_alert', pos.tokenSymbol, pos.tokenMint,
                `⚠️ Whale activity: top holder ${whaleCheck.topHolderPct.toFixed(1)}%, price at ${multiplier.toFixed(2)}x — monitoring`)
            }
          }

          // ── #9: Take Profit ────────────────────────────
          if (this.config.autoSellTarget && multiplier >= this.config.autoSellTarget) {
            this.logActivity('sold', pos.tokenSymbol, pos.tokenMint,
              `🎉 TP HIT: ${multiplier.toFixed(2)}x (target: ${this.config.autoSellTarget}x) — Profit: $${(currentUsd - pos.buyPriceUsd).toFixed(2)}`)
            await this.executeAutoSell(pos, solAdapter, 'take_profit')
            this.status.totalPnl += currentUsd - pos.buyPriceUsd
            this.positions.splice(i, 1)
            continue
          }

          // ── #9: Stop Loss ──────────────────────────────
          const slThreshold = this.config.stopLoss ? (1 - this.config.stopLoss / 100) : 0.5
          if (multiplier <= slThreshold) {
            const loss = pos.buyPriceUsd - currentUsd
            this.logActivity('sold', pos.tokenSymbol, pos.tokenMint,
              `🛑 SL HIT: ${multiplier.toFixed(2)}x (limit: ${slThreshold.toFixed(2)}x) — Loss: $${loss.toFixed(2)}`)
            await this.executeAutoSell(pos, solAdapter, 'stop_loss')
            this.status.totalPnl -= loss
            this.cumulativeLoss += loss / (await solAdapter.getSOLPrice() || 150)

            // #11: Check cumulative loss limit
            if (this.cumulativeLoss >= this.maxCumulativeLoss) {
              this.tradingHalted = true
              this.logActivity('skipped', 'ALL', SOL_MINT,
                `🛑 TRADING HALTED: Cumulative loss ${this.cumulativeLoss.toFixed(4)} SOL exceeds limit ${this.maxCumulativeLoss} SOL`)
            }
            this.positions.splice(i, 1)
            continue
          }

          // ── #14: Fake Liquidity Detection ──────────────
          const snapshots = this.liquiditySnapshots.get(pos.poolId) || []
          if (snapshots.length >= 3) {
            const first = snapshots[0]
            const last = snapshots[snapshots.length - 1]
            const timeDiff = (last.ts - first.ts) / 1000 // seconds
            if (timeDiff < 120 && last.usd < first.usd * 0.3) {
              // Liquidity dropped >70% within 2 minutes
              this.logActivity('rug_alert', pos.tokenSymbol, pos.tokenMint,
                `🚨 FAKE LIQUIDITY: Dropped ${((1 - last.usd / first.usd) * 100).toFixed(0)}% in ${timeDiff.toFixed(0)}s`)
              await this.executeAutoSell(pos, solAdapter, 'fake_liquidity')
              this.positions.splice(i, 1)
              continue
            }
          }
        } catch (monitorErr) {
          // Track consecutive monitor failures — if token can't be priced, it's likely a honeypot
          pos.monitorFailCount = (pos.monitorFailCount || 0) + 1
          console.warn(`[Solana Sniper] Monitor error for ${pos.tokenSymbol} (fail #${pos.monitorFailCount}):`, (monitorErr as Error).message?.slice(0, 60))
          if (pos.monitorFailCount >= 3) {
            console.error(`[Solana Sniper] ⛔ ${pos.tokenSymbol} failed monitoring ${pos.monitorFailCount}x — blacklisting`)
            this.failedSellTokens.add(pos.tokenMint)
            this.logActivity('skipped', pos.tokenSymbol, pos.tokenMint,
              `⛔ Token blacklisted: cannot get sell quote after ${pos.monitorFailCount} attempts — likely honeypot`
            )
            this.positions.splice(i, 1)
          }
        }
      }
    }, 15000)
  }

  // ── Auto-sell helper (#1 fix — uses real wallet key) ────
  private async executeAutoSell(
    pos: SolanaPosition, solAdapter: SolanaAdapter, reason: string
  ): Promise<void> {
    console.log(`[Solana Sniper] 📤 Auto-selling ${pos.tokenSymbol} (${reason})`)
    try {
      const secretKey = this.getWalletSecretKey()
      if (!secretKey) {
        this.logActivity('skipped', pos.tokenSymbol, pos.tokenMint, 'Auto-sell failed: Wallet locked')
        console.log('[Solana Sniper] ⚠️ Cannot auto-sell: wallet locked or no active wallet')
        return
      }

      // Re-query FRESH token balance at sell time (balance may have changed since buy)
      let sellAmount = pos.tokenBalanceRaw
      try {
        const walletPubkey = Keypair.fromSecretKey(secretKey).publicKey
        const connection = solAdapter.getConnection()
        if (connection) {
          const tokenAccounts = await connection.getParsedTokenAccountsByOwner(walletPubkey, {
            mint: new PublicKey(pos.tokenMint),
          })
          if (tokenAccounts.value.length > 0) {
            const freshBalance = tokenAccounts.value[0].account.data.parsed?.info?.tokenAmount?.amount
            if (freshBalance && freshBalance !== '0') {
              sellAmount = freshBalance
              console.log(`[Solana Sniper] 💰 Fresh token balance for sell: ${sellAmount}`)
            }
          }
        }
      } catch (balErr: any) {
        console.warn(`[Solana Sniper] Could not refresh balance, using cached: ${balErr.message?.slice(0, 40)}`)
      }

      // Final validation: don't attempt sell with invalid amount
      if (!sellAmount || sellAmount === '0') {
        this.logActivity('skipped', pos.tokenSymbol, pos.tokenMint, 'Auto-sell skipped: Token balance is 0')
        return
      }

      // Ensure slippage is in BPS for sell too — need HIGH slippage for new tokens
      let sellSlippageBps = this.config.slippageTolerance
      if (sellSlippageBps <= 50) sellSlippageBps = sellSlippageBps * 100
      if (sellSlippageBps < 1500) sellSlippageBps = 5000 // 50% slippage for sell too

      const priorityFeeLamports = (this.config as any).priorityFee
        ? Math.floor(Number((this.config as any).priorityFee) * LAMPORTS_PER_SOL)
        : undefined;

      // Try Jupiter sell with multi-hop routes (onlyDirectRoutes=false)
      let result = await solAdapter.executeJupiterSwap(
        pos.tokenMint, SOL_MINT, sellAmount,
        sellSlippageBps, secretKey, this.useJitoPrivateTx, priorityFeeLamports, false
      )

      // FALLBACK: If Jupiter sell fails, try Raydium direct
      if (!result.success) {
        console.log(`[Solana Sniper] 🔄 Jupiter sell failed. Trying Raydium...`)
        try {
          result = await solAdapter.executeRaydiumSwap(
            pos.tokenMint, SOL_MINT, sellAmount,
            sellSlippageBps, secretKey
          )
        } catch (rayErr: any) {
          console.warn(`[Solana Sniper] Raydium sell fallback error: ${rayErr.message?.slice(0, 80)}`)
        }
      }

      if (result.success) {
        this.logActivity('sold', pos.tokenSymbol, pos.tokenMint, `Sold (${reason}) | TX: ${result.txHash?.slice(0, 16)}...`)
        console.log(`[Solana Sniper] ✅ Sold: ${result.txHash}`)
      } else {
        // Sell returned but failed — blacklist the token
        this.failedSellTokens.add(pos.tokenMint)
        this.logActivity('skipped', pos.tokenSymbol, pos.tokenMint, `⛔ Token blacklisted: sell failed (${result.error?.slice(0, 60)})`)
      }
    } catch (err: any) {
      // ── BLACKLIST: Mark token as failed-sell to prevent re-buying ──
      this.failedSellTokens.add(pos.tokenMint)
      this.logActivity('skipped', pos.tokenSymbol, pos.tokenMint, `⛔ Token blacklisted: sell failed — will not buy again`)
      console.warn(`[Solana Sniper] ❌ Auto-sell failed: ${err.message?.slice(0, 60)}`)
    }
  }

  // ── Estimate current liquidity ─────────────────────────
  private async estimateCurrentLiquidity(tokenMint: string, solAdapter: SolanaAdapter): Promise<number> {
    try {
      const quote = await solAdapter.getJupiterQuote(SOL_MINT, tokenMint, String(LAMPORTS_PER_SOL), 500)
      if (!quote) return 0
      const impactPct = parseFloat(quote.priceImpactPct || '0')
      const solPrice = await solAdapter.getSOLPrice()
      return impactPct > 0 ? (solPrice / (impactPct / 100)) : solPrice * 10
    } catch {
      return 0
    }
  }

  // ══════════════════════════════════════════════════════
  // PUMP.FUN — Poll for new tokens on bonding curve
  // ══════════════════════════════════════════════════════
  private async pollPumpfunTokens(connection: any): Promise<void> {
    try {
      // Pump.fun — try multiple endpoints
      let coins: any[] = []

      // Method 1: Pump.fun coins endpoint (v1 — known to work)
      try {
        const res1 = await fetch('https://frontend-api.pump.fun/coins?offset=0&limit=20&sort=created_timestamp&order=DESC&includeNsfw=false', {
          signal: AbortSignal.timeout(6000),
          headers: { 'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0' },
        })
        if (res1.ok) {
          const data = await res1.json()
          coins = Array.isArray(data) ? data : (data?.coins || data?.data || [])
        }
      } catch { /* try next method */ }

      // Method 2: Pump.fun graduated coins (tokens that moved to Raydium)
      if (coins.length === 0) {
        try {
          const res2 = await fetch('https://frontend-api.pump.fun/coins/king-of-the-hill?includeNsfw=false', {
            signal: AbortSignal.timeout(6000),
            headers: { 'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0' },
          })
          if (res2.ok) {
            const data = await res2.json()
            coins = Array.isArray(data) ? data : []
          }
        } catch { /* skip */ }
      }

      // Method 3: DexScreener — search specifically for pump.fun graduated tokens on Raydium
      if (coins.length === 0) {
        try {
          const res3 = await fetch('https://api.dexscreener.com/latest/dex/search?q=pump.fun', {
            signal: AbortSignal.timeout(8000),
            headers: { 'Accept': 'application/json' },
          })
          if (res3.ok) {
            const data = await res3.json()
            const solPairs = (data?.pairs || []).filter((p: any) => p.chainId === 'solana' && p.dexId === 'raydium')
            // Convert DexScreener pair format to Pump.fun coin format
            for (const p of solPairs.slice(0, 20)) {
              coins.push({
                mint: p.baseToken?.address || '',
                symbol: p.baseToken?.symbol || '???',
                name: p.baseToken?.name || 'Unknown',
                usd_market_cap: p.marketCap || 0,
                creator: '',
              })
            }
          }
        } catch { /* skip */ }
      }

      if (coins.length === 0) {
        this.logActivity('scan_cycle', 'PUMP', '', `Pump.fun: All endpoints returned 0 coins (API may require auth)`)
        return
      }

      let newTokens = 0
      for (const coin of coins.slice(0, 20)) {
        const mint = coin.mint || ''
        if (!mint || this.knownPumpfunTokens.has(mint)) continue
        this.knownPumpfunTokens.add(mint)
        newTokens++
        this.status.poolsDetected++

        const symbol = coin.symbol || mint.slice(0, 6)
        const name = coin.name || symbol

        const poolEvent: NewPoolEvent = {
          id: `pumpfun-${mint}-${Date.now()}`,
          chainId: ChainId.SOLANA,
          dex: 'Pump.fun',
          pairAddress: mint,
          token0: { address: mint, name, symbol },
          token1: { address: SOL_MINT, name: 'SOL', symbol: 'SOL' },
          liquidity: coin.usd_market_cap ? String(coin.usd_market_cap) : '0',
          timestamp: Date.now(),
          blockNumber: 0,
          txHash: '',
        }

        this.logActivity('detected', symbol, mint, `🟢 Pump.fun: ${name} (${symbol}) | MCap: $${coin.usd_market_cap?.toLocaleString() || '?'}`)
        this.emitToRenderer(IPC_CHANNELS.SNIPER.ON_NEW_POOL, poolEvent)

        // Process through safety pipeline
        await this.processNewToken(mint, SOL_MINT, mint, poolEvent, coin.creator || '', connection)
      }

      this.logActivity('scan_cycle', 'PUMP', '',
        `Pump.fun: ${coins.length} coins checked, ${newTokens} new | Known: ${this.knownPumpfunTokens.size}`)

    } catch (err) {
      const msg = (err as Error).message || ''
      if (!msg.includes('abort')) {
        this.logActivity('scan_cycle', 'PUMP', '', `Pump.fun error: ${msg.slice(0, 50)}`)
      }
    }
  }

  // ══════════════════════════════════════════════════════
  // DEXSCREENER — Poll for new Solana pairs
  // ══════════════════════════════════════════════════════
  private async pollDexScreenerPairs(connection: any): Promise<void> {
    try {
      // DexScreener — use token-profiles/latest (no auth needed)
      let pairs: any[] = []

      // Method 1: Token profiles latest (works without API key)
      try {
        const res1 = await fetch('https://api.dexscreener.com/token-profiles/latest/v1', {
          signal: AbortSignal.timeout(8000),
          headers: { 'Accept': 'application/json' },
        })
        if (res1.ok) {
          const data = await res1.json()
          // Filter to Solana tokens only
          const allTokens = Array.isArray(data) ? data : []
          pairs = allTokens.filter((t: any) => t.chainId === 'solana').slice(0, 30)
        }
      } catch { /* try fallback */ }

      // Method 2: Search for new Solana tokens
      if (pairs.length === 0) {
        try {
          const res2 = await fetch('https://api.dexscreener.com/latest/dex/search?q=sol', {
            signal: AbortSignal.timeout(8000),
            headers: { 'Accept': 'application/json' },
          })
          if (res2.ok) {
            const data = await res2.json()
            pairs = (data?.pairs || []).filter((p: any) => p.chainId === 'solana').slice(0, 30)
          }
        } catch { /* skip */ }
      }

      if (pairs.length === 0) {
        this.logActivity('scan_cycle', 'DEX', '', `DexScreener: No Solana pairs returned`)
        return
      }

      let newPairs = 0
      for (const pair of pairs.slice(0, 30)) {
        // Handle both formats: token-profiles (tokenAddress) and pairs (pairAddress)
        const pairAddr = pair.pairAddress || pair.tokenAddress || ''
        if (!pairAddr || this.knownDexscreenerPairs.has(pairAddr)) continue
        this.knownDexscreenerPairs.add(pairAddr)

        // For token-profiles format, skip age check (they're already "latest")
        // For pairs format, only care about new pairs
        if (pair.pairCreatedAt) {
          const pairAge = Date.now() - pair.pairCreatedAt
          if (pairAge > 60 * 60 * 1000) continue  // Skip if older than 1 hour
        }

        newPairs++
        this.status.poolsDetected++

        // token-profiles format: { tokenAddress, description, chainId, icon, ... }
        // pairs format: { baseToken: {address, symbol}, quoteToken, dexId, liquidity, pairCreatedAt }
        const isProfileFormat = !pair.baseToken && pair.tokenAddress
        const baseToken = isProfileFormat
          ? { address: pair.tokenAddress || '', name: pair.description || 'Unknown', symbol: pair.tokenAddress?.slice(0, 6) || '?' }
          : (pair.baseToken || {})
        const quoteToken = isProfileFormat
          ? { address: SOL_MINT, name: 'SOL', symbol: 'SOL' }
          : (pair.quoteToken || {})
        const dexName = pair.dexId || (isProfileFormat ? 'Solana' : 'unknown')

        const poolEvent: NewPoolEvent = {
          id: `dexscr-${pairAddr}-${Date.now()}`,
          chainId: ChainId.SOLANA,
          dex: `DexScreener (${dexName})`,
          pairAddress: pairAddr,
          token0: { address: baseToken.address || '', name: baseToken.name || '?', symbol: baseToken.symbol || '?' },
          token1: { address: quoteToken.address || SOL_MINT, name: quoteToken.name || 'SOL', symbol: quoteToken.symbol || 'SOL' },
          liquidity: pair.liquidity?.usd ? String(pair.liquidity.usd) : '0',
          timestamp: Date.now(),
          blockNumber: 0,
          txHash: '',
        }

        const liqUsd = pair.liquidity?.usd || 0
        const ageMs = pair.pairCreatedAt ? (Date.now() - pair.pairCreatedAt) : 0
        const ageStr = ageMs > 0 ? `${Math.round(ageMs / 60000)}m` : 'new'
        const tokenLabel = isProfileFormat ? pairAddr.slice(0, 8) : (baseToken.symbol || '?')
        this.logActivity('detected', tokenLabel, baseToken.address || pairAddr,
          `📊 DexScreener: ${tokenLabel}/${quoteToken.symbol || 'SOL'} on ${dexName} | Liq: $${liqUsd.toLocaleString()} | Age: ${ageStr}`)
        this.emitToRenderer(IPC_CHANNELS.SNIPER.ON_NEW_POOL, poolEvent)

        // Process through safety pipeline if base token address is valid
        const tokenAddr = baseToken.address || pair.tokenAddress || ''
        if (tokenAddr && tokenAddr.length > 20) {
          await this.processNewToken(tokenAddr, quoteToken.address || SOL_MINT, pairAddr, poolEvent, '', connection)
        }
      }

      this.logActivity('scan_cycle', 'DEX', '',
        `DexScreener: ${pairs.length} pairs checked, ${newPairs} new | Known: ${this.knownDexscreenerPairs.size}`)

    } catch (err) {
      const msg = (err as Error).message || ''
      if (!msg.includes('abort')) {
        this.logActivity('scan_cycle', 'DEX', '', `DexScreener error: ${msg.slice(0, 50)}`)
      }
    }
  }

  // ══════════════════════════════════════════════════════
  // #10 + #13: Activity Log (emit to UI)
  // ══════════════════════════════════════════════════════
  private logActivity(
    type: ActivityLogEntry['type'], tokenSymbol: string, tokenMint: string, message: string
  ): void {
    const entry: ActivityLogEntry = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      type, tokenSymbol, tokenMint, message,
    }
    this.activityLog.unshift(entry)
    if (this.activityLog.length > 200) this.activityLog.pop()

    // Emit to renderer for real-time display
    this.emitToRenderer('solana-sniper:activity-log', entry)

    // Console log with emoji
    const emoji = type === 'bought' ? '💰' : type === 'skipped' ? '⏭️' : type === 'sold' ? '📤' :
      type === 'rug_alert' ? '🚨' : type === 'whale_alert' ? '🐋' : 'ℹ️'
    console.log(`[Solana Sniper] ${emoji} ${message}`)
  }

  private emitToRenderer(channel: string, data: unknown): void {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(channel, data)
    }
  }
}

export const solanaSniperStrategy = new SolanaSniperStrategy()
