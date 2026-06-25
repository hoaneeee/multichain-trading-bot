// ============================================================
// Solana Chain Adapter — @solana/web3.js + Jupiter + SPL Token
// ============================================================

import {
  Connection,
  PublicKey,
  LAMPORTS_PER_SOL,
  Keypair,
} from '@solana/web3.js'
import type { IChainAdapter } from './base.adapter'
import type { ConnectionStatus } from '@shared/types/chain.types'
import { ChainId } from '@shared/types/chain.types'

// SPL Token Program ID
const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')

// Jupiter V6 quote API base URL
// Use the keyless FREE tier (lite-api). The paid api.jup.ag returns 429 without an API key.
const JUPITER_API = 'https://lite-api.jup.ag/swap/v1'

// Common Solana tokens
const KNOWN_TOKENS: Record<string, { symbol: string; decimals: number }> = {
  'So11111111111111111111111111111111111111112': { symbol: 'SOL', decimals: 9 },
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v': { symbol: 'USDC', decimals: 6 },
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB': { symbol: 'USDT', decimals: 6 },
  'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So': { symbol: 'mSOL', decimals: 9 },
  'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263': { symbol: 'BONK', decimals: 5 },
  'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN': { symbol: 'JUP', decimals: 6 },
}

export interface JupiterQuote {
  inputMint: string
  outputMint: string
  inAmount: string
  outAmount: string
  priceImpactPct: string
  routePlan: { swapInfo: { label: string } }[]
}

export interface SPLTokenBalance {
  mint: string
  symbol: string
  amount: number
  decimals: number
  uiAmount: string
}

export class SolanaAdapter implements IChainAdapter {
  readonly chainId = ChainId.SOLANA as number
  readonly name = 'Solana'
  readonly isEVM = false

  private connection: Connection | null = null
  private status: ConnectionStatus = 'disconnected'
  private latency: number | null = null
  public currentRpcUrl: string = ''

  async connect(rpcUrl: string): Promise<void> {
    this.status = 'connecting'
    try {
      const startTime = Date.now()
      this.connection = new Connection(rpcUrl, { commitment: 'confirmed' })
      await this.connection.getSlot()
      this.latency = Date.now() - startTime
      this.status = 'connected'
      this.currentRpcUrl = rpcUrl
      console.log(`[Solana] Connected via ${rpcUrl} (${this.latency}ms)`)
    } catch (error) {
      this.status = 'error'
      this.connection = null
      console.error('[Solana] Connection failed:', error)
      throw error
    }
  }

  async disconnect(): Promise<void> {
    this.connection = null
    this.status = 'disconnected'
    this.latency = null
  }

  getStatus(): ConnectionStatus { return this.status }
  getLatency(): number | null { return this.latency }
  getConnection(): Connection | null { return this.connection }

  async getBlockNumber(): Promise<number> {
    if (!this.connection) throw new Error('Solana not connected')
    return this.connection.getSlot()
  }

  async getBalance(address: string): Promise<string> {
    if (!this.connection) throw new Error('Solana not connected')
    const pubkey = new PublicKey(address)
    const lamports = await this.connection.getBalance(pubkey)
    return (lamports / LAMPORTS_PER_SOL).toFixed(9)
  }

  async getGasPrice(): Promise<string> {
    if (!this.connection) throw new Error('Solana not connected')
    const fees = await this.connection.getRecentPrioritizationFees()
    if (fees.length > 0) {
      const avgFee = fees.reduce((sum, f) => sum + f.prioritizationFee, 0) / fees.length
      return Math.round(avgFee).toString()
    }
    return '5000'
  }

  async sendTransaction(signedTx: string): Promise<string> {
    if (!this.connection) throw new Error('Solana not connected')
    const txBuffer = Buffer.from(signedTx, 'base64')
    return this.connection.sendRawTransaction(txBuffer, {
      skipPreflight: false,
      preflightCommitment: 'confirmed',
    })
  }

  async estimateGas(_tx: any): Promise<string> {
    return '200000' // Fixed compute unit estimate
  }

  /**
   * Get all SPL token balances for an address
   */
  async getSPLTokenBalances(address: string): Promise<SPLTokenBalance[]> {
    if (!this.connection) throw new Error('Solana not connected')

    const pubkey = new PublicKey(address)
    const tokenAccounts = await this.connection.getParsedTokenAccountsByOwner(pubkey, {
      programId: TOKEN_PROGRAM_ID,
    })

    const balances: SPLTokenBalance[] = []

    for (const { account } of tokenAccounts.value) {
      const parsed = account.data.parsed?.info
      if (!parsed || !parsed.tokenAmount) continue

      const mint = parsed.mint as string
      const amount = parsed.tokenAmount.uiAmount as number
      const decimals = parsed.tokenAmount.decimals as number

      if (amount === 0) continue // Skip zero balances

      const known = KNOWN_TOKENS[mint]
      balances.push({
        mint,
        symbol: known?.symbol || mint.slice(0, 6) + '...',
        amount,
        decimals,
        uiAmount: amount.toFixed(Math.min(decimals, 6)),
      })
    }

    // Sort by value descending (known tokens first)
    balances.sort((a, b) => {
      const aKnown = KNOWN_TOKENS[a.mint] ? 1 : 0
      const bKnown = KNOWN_TOKENS[b.mint] ? 1 : 0
      if (aKnown !== bKnown) return bKnown - aKnown
      return b.amount - a.amount
    })

    return balances
  }

  /**
   * Jupiter V6 — Get swap quote
   */
  async getJupiterQuote(
    inputMint: string,
    outputMint: string,
    amount: string,
    slippageBps: number = 50,
    onlyDirectRoutes: boolean = true,
    dexes?: string
  ): Promise<JupiterQuote | null> {
    const MAX_QUOTE_RETRIES = 4
    for (let i = 0; i < MAX_QUOTE_RETRIES; i++) {
      try {
        let url = `${JUPITER_API}/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amount}&slippageBps=${slippageBps}&onlyDirectRoutes=${onlyDirectRoutes}`
        if (dexes) url += `&dexes=${encodeURIComponent(dexes)}`
        const response = await fetch(url, { signal: AbortSignal.timeout(8000) })
        if (!response.ok) {
          const errBody = await response.text().catch(() => 'unknown')
          console.warn(`[Solana] Jupiter quote HTTP ${response.status}: ${errBody.slice(0, 100)}`)
          if (i < MAX_QUOTE_RETRIES - 1) { await new Promise(r => setTimeout(r, 1500)); continue }
          return null
        }
        return await response.json() as JupiterQuote
      } catch (error) {
        console.warn(`[Solana] Jupiter quote attempt ${i+1} failed:`, (error as Error).message?.slice(0, 80))
        if (i < MAX_QUOTE_RETRIES - 1) await new Promise(r => setTimeout(r, 1500))
      }
    }
    return null
  }

  /**
   * Get SOL price in USDC via Jupiter
   */
  private _cachedSolPrice = 150
  private _lastSolPriceFetch = 0

  async getSOLPrice(): Promise<number> {
    const SOL_MINT = 'So11111111111111111111111111111111111111112'
    const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

    const quote = await this.getJupiterQuote(SOL_MINT, USDC_MINT, String(LAMPORTS_PER_SOL))
    if (quote) {
      const price = Number(quote.outAmount) / 1e6
      if (price > 0) { this._cachedSolPrice = price; this._lastSolPriceFetch = Date.now() }
      return this._cachedSolPrice
    }

    // Jupiter unavailable — try CoinGecko if cache is stale (> 5 min)
    if (Date.now() - this._lastSolPriceFetch > 300_000) {
      try {
        const res = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd', { signal: AbortSignal.timeout(3000) })
        if (res.ok) { const d = await res.json(); const p = d?.solana?.usd; if (p > 0) { this._cachedSolPrice = p; this._lastSolPriceFetch = Date.now() } }
      } catch {}
    }

    return this._cachedSolPrice // never returns 0
  }

  /**
   * Jupiter V6 — Execute swap (real transaction)
   * 1. Get quote → 2. Get serialized tx → 3. Sign → 4. Send (Jito private or public) → 5. Confirm
   */
  async executeJupiterSwap(
    inputMint: string,
    outputMint: string,
    amount: string,
    slippageBps: number,
    secretKey: Uint8Array,
    useJito: boolean = false,
    priorityFeeLamports?: number,
    onlyDirectRoutes: boolean = true,
    dexes?: string
  ): Promise<{ success: boolean; txHash?: string; error?: string }> {
    if (!this.connection) return { success: false, error: 'Solana not connected' }

    try {
      // Step 1: Get quote
      const quote = await this.getJupiterQuote(inputMint, outputMint, amount, slippageBps, onlyDirectRoutes, dexes)
      if (!quote) return { success: false, error: 'Jupiter quote failed — no route found' }

      console.log(`[Solana] Jupiter quote: ${quote.inAmount} → ${quote.outAmount} (impact: ${quote.priceImpactPct}%)`)

      // Step 2: Get serialized swap transaction
      const keypair = Keypair.fromSecretKey(secretKey)
      const swapResponse = await fetch(`${JUPITER_API}/swap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          quoteResponse: quote,
          userPublicKey: keypair.publicKey.toBase58(),
          wrapAndUnwrapSol: true,
          dynamicComputeUnitLimit: true,
          prioritizationFeeLamports: priorityFeeLamports || 'auto',
        }),
        signal: AbortSignal.timeout(15000),  // 15s timeout to prevent bot from hanging
      })

      if (!swapResponse.ok) {
        const errText = await swapResponse.text()
        return { success: false, error: `Jupiter swap API error: ${errText.slice(0, 100)}` }
      }

      const swapData = await swapResponse.json()
      const { swapTransaction } = swapData

      if (!swapTransaction) {
        return { success: false, error: 'No swap transaction returned' }
      }

      // Step 3: Deserialize + sign
      const { VersionedTransaction } = await import('@solana/web3.js')
      const txBuf = Buffer.from(swapTransaction, 'base64')
      const tx = VersionedTransaction.deserialize(txBuf)
      tx.sign([keypair])

      const serializedTx = tx.serialize()

      // Step 4: Send — try Jito first if enabled, fall back to public
      let txHash: string | undefined

      if (useJito) {
        console.log(`[Solana] 🔒 Attempting Jito private submission...`)
        try {
          const jitoEndpoint = 'https://mainnet.block-engine.jito.wtf/api/v1/bundles'
          const txBase64 = Buffer.from(serializedTx).toString('base64')
          const jitoRes = await fetch(jitoEndpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jsonrpc: '2.0', id: 1, method: 'sendBundle',
              params: [[txBase64]],
            }),
            signal: AbortSignal.timeout(8000),
          })
          const jitoData = await jitoRes.json()
          if (jitoRes.ok && !jitoData.error && jitoData.result) {
            console.log(`[Solana] 🔒 Jito bundle accepted: ${jitoData.result}`)
            // Jito accepted — also send via public to get confirmation tracking
            // The signature is the first 64 bytes of the signed transaction
            try {
              const publicHash = await this.connection!.sendRawTransaction(serializedTx, {
                skipPreflight: true, // Already validated by Jito
                maxRetries: 2,
              })
              txHash = publicHash
            } catch {
              // Jito will handle inclusion, use bs58 signature as fallback
              const bs58mod = await import('bs58')
              txHash = bs58mod.default.encode(Buffer.from(tx.signatures[0]))
            }
          } else {
            console.warn(`[Solana] Jito failed, falling back to public:`, jitoData.error?.message || 'unknown')
          }
        } catch (jitoErr: any) {
          console.warn(`[Solana] Jito error, falling back to public:`, jitoErr.message?.slice(0, 60))
        }
      }

      // Public fallback (or primary if useJito is false)
      if (!txHash) {
        txHash = await this.connection.sendRawTransaction(serializedTx, {
          skipPreflight: true,  // Skip preflight for speed — new tokens may not validate
          preflightCommitment: 'confirmed',
          maxRetries: 3,
        })
      }

      console.log(`[Solana] 📤 Jupiter swap sent: ${txHash}`)

      // Step 5: Confirm with timeout
      // IMPORTANT: Even if confirmation times out, the tx was SENT to chain
      // and may still succeed. We report success if tx was sent.
      try {
        const confirmPromise = this.connection.confirmTransaction(txHash, 'confirmed')
        const timeoutPromise = new Promise<{value: {err: any}}>((resolve) =>
          setTimeout(() => resolve({value: {err: 'timeout'}}), 45_000)
        )
        const confirmation = await Promise.race([confirmPromise, timeoutPromise])
        if (confirmation.value.err === 'timeout') {
          // Timeout — try to check tx status directly
          try {
            const txInfo = await this.connection!.getTransaction(txHash, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 })
            if (txInfo?.meta?.err) {
              console.warn(`[Solana] ⚠️ Transaction reverted on-chain: ${JSON.stringify(txInfo.meta.err)}`)
              return { success: false, error: `On-chain error: ${JSON.stringify(txInfo.meta.err).slice(0, 80)}` }
            }
            if (txInfo) { console.log(`[Solana] ✅ Jupiter swap confirmed (via recheck): ${txHash}`); return { success: true, txHash } }
          } catch {}
          // getTransaction failed or returned nothing — tx status unknown, treat as failure
          console.warn(`[Solana] ⚠️ Confirmation timeout + recheck failed — treating as failure: ${txHash}`)
          return { success: false, error: `Confirmation timeout, recheck failed. TX may still land: ${txHash}` }
        }
        if (confirmation.value.err) {
          console.warn(`[Solana] ❌ Transaction rejected on-chain: ${JSON.stringify(confirmation.value.err)}`)
          return { success: false, error: `On-chain error: ${JSON.stringify(confirmation.value.err).slice(0, 80)}` }
        }
      } catch (confirmErr: any) {
        // Confirmation threw — status genuinely unknown. Recheck on-chain before deciding.
        console.warn(`[Solana] Confirmation error, rechecking: ${confirmErr.message?.slice(0, 60)}`)
        try {
          const txInfo = await this.connection!.getTransaction(txHash, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 })
          if (txInfo?.meta?.err) return { success: false, error: `On-chain error: ${JSON.stringify(txInfo.meta.err).slice(0, 80)}` }
          if (txInfo) return { success: true, txHash }
        } catch {}
        // Still unknown — report failure. The caller's retry loop is balance-aware and
        // will NOT double-buy if this tx actually landed.
        return { success: false, error: `Confirmation failed, status unknown: ${txHash}` }
      }

      console.log(`[Solana] ✅ Jupiter swap confirmed: ${txHash}`)
      return { success: true, txHash }
    } catch (error: any) {
      console.error(`[Solana] ❌ Jupiter swap failed:`, error.message?.slice(0, 150))
      return { success: false, error: error.message?.slice(0, 200) }
    }
  }

  /**
   * Raydium V3 API — Direct swap (fallback when Jupiter fails)
   * Since we detect tokens FROM Raydium, Raydium ALWAYS has the route.
   */
  async executeRaydiumSwap(
    inputMint: string,
    outputMint: string,
    amount: string,
    slippageBps: number,
    secretKey: Uint8Array,
  ): Promise<{ success: boolean; txHash?: string; error?: string }> {
    if (!this.connection) return { success: false, error: 'Solana not connected' }

    try {
      const keypair = Keypair.fromSecretKey(secretKey)
      const walletPubkey = keypair.publicKey.toBase58()

      // Step 1: Get Raydium swap quote
      console.log(`[Solana] 🔄 Raydium direct swap: ${inputMint.slice(0,8)} → ${outputMint.slice(0,8)}`)
      const quoteUrl = `https://transaction-v1.raydium.io/compute/swap-base-in?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amount}&slippageBps=${slippageBps}&txVersion=V0`
      const quoteRes = await fetch(quoteUrl, { signal: AbortSignal.timeout(10000) })
      if (!quoteRes.ok) {
        const errText = await quoteRes.text().catch(() => 'unknown')
        return { success: false, error: `Raydium quote HTTP ${quoteRes.status}: ${errText.slice(0, 80)}` }
      }
      const quoteData = await quoteRes.json()
      if (!quoteData.success) {
        return { success: false, error: `Raydium quote failed: ${JSON.stringify(quoteData).slice(0, 80)}` }
      }
      console.log(`[Solana] Raydium quote OK: ${amount} lamports → output ready`)

      // Step 2: Get serialized swap transaction
      const swapRes = await fetch('https://transaction-v1.raydium.io/transaction/swap-base-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          computeUnitPriceMicroLamports: '100000',
          swapResponse: quoteData,
          txVersion: 'V0',
          wallet: walletPubkey,
          wrapSol: true,
          unwrapSol: true, // must be true for sells (Token→SOL) so we get native SOL back
        }),
        signal: AbortSignal.timeout(10000),
      })
      if (!swapRes.ok) {
        const errText = await swapRes.text().catch(() => 'unknown')
        return { success: false, error: `Raydium swap API error: ${errText.slice(0, 80)}` }
      }
      const swapData = await swapRes.json()
      const txns: any[] = swapData?.data || []
      if (txns.length === 0) {
        return { success: false, error: 'No swap transaction returned from Raydium' }
      }

      // Step 3: Sign and send each transaction
      const { VersionedTransaction } = await import('@solana/web3.js')
      let lastTxHash: string | undefined
      for (const txItem of txns) {
        const txBase64 = typeof txItem === 'string' ? txItem : txItem.transaction
        const txBuf = Buffer.from(txBase64, 'base64')
        const tx = VersionedTransaction.deserialize(txBuf)
        tx.sign([keypair])
        lastTxHash = await this.connection!.sendRawTransaction(tx.serialize(), {
          skipPreflight: true,
          maxRetries: 3,
        })
        console.log(`[Solana] 📤 Raydium swap sent: ${lastTxHash}`)
      }

      if (!lastTxHash) return { success: false, error: 'No tx hash from Raydium' }

      // Step 4: Confirm (resilient — timeout = success since tx was sent)
      try {
        const confirmPromise = this.connection.confirmTransaction(lastTxHash, 'confirmed')
        const timeoutPromise = new Promise<{value: {err: string | null}}>((resolve) =>
          setTimeout(() => resolve({value: {err: null}}), 45_000)
        )
        const confirmation = await Promise.race([confirmPromise, timeoutPromise])
        if (confirmation.value.err) {
          console.warn(`[Solana] ⚠️ Raydium tx reverted on-chain: ${JSON.stringify(confirmation.value.err)}`)
          return { success: false, error: `Raydium tx reverted: ${JSON.stringify(confirmation.value.err).slice(0, 80)}` }
        }
      } catch {
        console.warn(`[Solana] Raydium confirm timeout (tx may still succeed)`)
        return { success: true, txHash: lastTxHash }
      }

      console.log(`[Solana] ✅ Raydium swap confirmed: ${lastTxHash}`)
      return { success: true, txHash: lastTxHash }
    } catch (error: any) {
      console.error(`[Solana] ❌ Raydium swap failed:`, error.message?.slice(0, 150))
      return { success: false, error: error.message?.slice(0, 200) }
    }
  }

  /**
   * Derive Solana public key from a private key (Uint8Array).
   */
  static getPublicKey(secretKey: Uint8Array): string {
    const keypair = Keypair.fromSecretKey(secretKey)
    return keypair.publicKey.toBase58()
  }
}
