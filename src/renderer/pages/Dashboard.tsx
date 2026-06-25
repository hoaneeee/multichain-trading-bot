// ============================================================
// Dashboard — Real-time portfolio, active bots, live trades
// ============================================================

import { useState, useEffect } from 'react'
import { WalletCard } from '../components/wallet/WalletCard'
import { BalanceDisplay } from '../components/wallet/BalanceDisplay'
import { useSniperStore } from '../stores/sniper.store'
import { useArbStore } from '../stores/arbitrage.store'
import { useMEVStore } from '../stores/mev.store'
import { useWalletStore } from '../stores/wallet.store'
import { useChainStore } from '../stores/chain.store'

interface TradeRecord {
  time: string
  strategy: string
  pair: string
  side: string
  amount: string
  pnl: string
  status: string
}

export default function Dashboard() {
  const sniper = useSniperStore()
  const arb = useArbStore()
  const mev = useMEVStore()
  const { activeAddress, activeSolanaAddress, fetchWallets, fetchBalances } = useWalletStore()
  const { statuses } = useChainStore()
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [showSendModal, setShowSendModal] = useState(false)
  const [showReceiveModal, setShowReceiveModal] = useState(false)
  const [splTokens, setSplTokens] = useState<any[]>([])
  const [erc20Tokens, setErc20Tokens] = useState<any[]>([])
  const [sendChain, setSendChain] = useState(-1)
  const [sendTo, setSendTo] = useState('')
  const [sendAmount, setSendAmount] = useState('')
  const [sendStatus, setSendStatus] = useState('')
  const [copied, setCopied] = useState('')

  // Alias for template compatibility
  const solanaAddress = activeSolanaAddress || ''

  useEffect(() => {
    sniper.fetchStatus()
    arb.fetchStatus()
    mev.fetchStatus()
    fetchWallets()  // This now fetches Solana address too
    fetchBalances()
    // Fetch SPL tokens
    const api = (window as any).api
    api?.wallet?.getSPLBalances?.().then((r: any) => {
      if (r?.success && r.tokens) setSplTokens(r.tokens)
    })
    // Fetch ERC20 token balances
    api?.wallet?.getERC20Balances?.().then((r: any) => {
      if (r?.success && r.tokens) setErc20Tokens(r.tokens)
    })
    const interval = setInterval(() => {
      sniper.fetchStatus()
      arb.fetchStatus()
      mev.fetchStatus()
      // Refresh SPL tokens every 30s
      api?.wallet?.getSPLBalances?.().then((r: any) => {
        if (r?.success && r.tokens) setSplTokens(r.tokens)
      })
      // Refresh ERC20 tokens
      api?.wallet?.getERC20Balances?.().then((r: any) => {
        if (r?.success && r.tokens) setErc20Tokens(r.tokens)
      })
    }, 5000)
    return () => clearInterval(interval)
  }, [])

  const handleRefresh = () => {
    setIsRefreshing(true)
    sniper.fetchStatus()
    arb.fetchStatus()
    mev.fetchStatus()
    fetchWallets()
    fetchBalances()
    const api = (window as any).api
    api?.wallet?.getSPLBalances?.().then((r: any) => {
      if (r?.success && r.tokens) setSplTokens(r.tokens)
    })
    api?.wallet?.getERC20Balances?.().then((r: any) => {
      if (r?.success && r.tokens) setErc20Tokens(r.tokens)
    })
    setTimeout(() => setIsRefreshing(false), 1500)
  }

  const handleCopy = (text: string, label: string) => {
    navigator.clipboard.writeText(text)
    setCopied(label)
    setTimeout(() => setCopied(''), 2000)
  }

  const handleSend = async () => {
    if (!sendTo || !sendAmount) return
    setSendStatus('Sending...')
    const api = (window as any).api
    const result = await api?.wallet?.sendTx?.({ chainId: sendChain, toAddress: sendTo, amount: sendAmount })
    if (result?.success) {
      setSendStatus(`✅ Success! TX: ${result.txHash?.slice(0, 20)}...`)
      setSendTo('')
      setSendAmount('')
    } else {
      setSendStatus(`❌ Failed: ${result?.error || 'Unknown error'}`)
    }
  }

  // Real bot statuses
  const bots = [
    {
      name: 'Coin Sniper',
      chain: sniper.status.isRunning ? 'Active' : '—',
      status: sniper.status.isRunning ? 'RUNNING' : 'STOPPED',
      color: sniper.status.isRunning ? 'var(--color-success)' : 'var(--color-danger)',
    },
    {
      name: 'Arbitrage',
      chain: arb.status.isRunning ? 'Active' : '—',
      status: arb.status.isRunning ? 'SCANNING' : 'IDLE',
      color: arb.status.isRunning ? 'var(--color-success)' : 'var(--color-danger)',
    },
    {
      name: 'MEV Module',
      chain: mev.status.isRunning ? `Chain ${mev.status.chainId}` : '—',
      status: mev.status.isRunning ? 'MONITORING' : 'STOPPED',
      color: mev.status.isRunning ? 'var(--color-success)' : 'var(--color-danger)',
    },
  ]

  // Aggregate real trades from all strategies
  const recentTrades: TradeRecord[] = []

  // Sniper detected pools
  for (const pool of (sniper.detectedPools || []).slice(0, 5)) {
    recentTrades.push({
      time: new Date(pool.timestamp).toLocaleTimeString(),
      strategy: 'SNIPER',
      pair: `${pool.token0?.symbol || '???'}/${pool.token1?.symbol || '???'}`,
      side: 'DETECT',
      amount: `$${pool.liquidity || '0'}`,
      pnl: '—',
      status: pool.isHoneypot ? 'HONEYPOT' : 'DETECTED',
    })
  }

  // Sniper executed snipes — show BUY and SELL distinctly
  for (const r of (sniper.history || []).slice(0, 8)) {
    const isSell = r.side === 'sell'
    recentTrades.push({
      time: new Date(r.timestamp).toLocaleTimeString(),
      strategy: 'SNIPER',
      pair: `${r.poolEvent?.token0?.symbol || '???'}/${r.poolEvent?.token1?.symbol || '???'}`,
      side: isSell ? 'SELL' : 'BUY',
      amount: r.buyPrice || '—',
      pnl: (typeof r.profitLoss === 'number') ? `${r.profitLoss >= 0 ? '+' : ''}$${r.profitLoss.toFixed(2)}` : '—',
      // For a sell, status reflects profit/loss; for a buy, confirmed/failed
      status: isSell ? ((r.profitLoss || 0) >= 0 ? 'PROFIT' : 'LOSS') : (r.success ? 'CONFIRMED' : 'FAILED'),
    })
  }

  // MEV history
  for (const r of (mev.history || []).slice(0, 5)) {
    recentTrades.push({
      time: new Date(r.timestamp).toLocaleTimeString(),
      strategy: 'MEV',
      pair: `${r.targetTx?.tokenOut?.symbol || '???'}/ETH`,
      side: 'BUY',
      amount: `$${r.targetTx?.estimatedValueUsd?.toFixed(0) || '0'}`,
      pnl: r.success ? `+$${(r.actualProfit || 0).toFixed(2)}` : `-$${(r.actualGasCost || 0).toFixed(2)}`,
      status: r.success ? 'PROFIT' : 'LOSS',
    })
  }

  // Arb opportunities as recent activity
  for (const opp of (arb.opportunities || []).slice(0, 5)) {
    recentTrades.push({
      time: new Date(opp.timestamp).toLocaleTimeString(),
      strategy: 'ARBITRAGE',
      pair: `${opp.tokenSymbol}/WBNB`,
      side: 'SCAN',
      amount: `${opp.spreadPercent?.toFixed(2) || 0}%`,
      pnl: opp.netProfit ? `+$${opp.netProfit.toFixed(2)}` : '—',
      status: (opp.netProfit || 0) > 0 ? 'PROFITABLE' : 'LOW SPREAD',
    })
  }

  // Sort by time descending
  recentTrades.sort((a, b) => b.time.localeCompare(a.time))

  // Real stats
  const activeBotCount = bots.filter(b => b.status !== 'STOPPED' && b.status !== 'IDLE').length
  const activeNames = bots.filter(b => b.status !== 'STOPPED' && b.status !== 'IDLE').map(b => b.name.split(' ')[0])
  const connectedChains = statuses.filter(s => s.status === 'connected').length
  const totalMevProfit = mev.status.totalProfit || 0

  return (
    <div className="animate-fade-in">
      {/* Header */}
      <div className="page-header">
        <div>
          <h1>Dashboard</h1>
          <p className="page-subtitle">Portfolio overview & active strategies</p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button className="btn btn-ghost" onClick={handleRefresh}>
            {isRefreshing ? '⏳' : '↻'} Refresh
          </button>
        </div>
      </div>

      {/* Wallet Card */}
      <div style={{ marginBottom: '16px' }}>
        <WalletCard />
      </div>

      {/* Multi-chain Balances */}
      <div style={{ marginBottom: '20px' }}>
        <BalanceDisplay />
      </div>

      {/* ══════════ WALLET MANAGEMENT ══════════ */}
      <div className="glass-card" style={{ marginBottom: '20px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <h3>💰 Wallet</h3>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button className="btn btn-success btn-sm" onClick={() => setShowReceiveModal(true)}>📥 Receive</button>
            <button className="btn btn-primary btn-sm" onClick={() => setShowSendModal(true)}>📤 Send</button>
          </div>
        </div>

        {/* Addresses */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '12px' }}>
          {activeAddress && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 10px', background: 'var(--bg-tertiary)', borderRadius: '6px' }}>
              <span style={{ fontSize: '10px', fontWeight: 600, color: 'var(--text-muted)', width: '60px' }}>EVM</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: '11px', flex: 1, color: 'var(--text-secondary)' }}>{activeAddress}</span>
              <button className="btn btn-ghost btn-sm" onClick={() => handleCopy(activeAddress, 'evm')} style={{ padding: '2px 8px', fontSize: '10px' }}>
                {copied === 'evm' ? '✅' : '📋'}
              </button>
            </div>
          )}
          {solanaAddress && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 10px', background: 'var(--bg-tertiary)', borderRadius: '6px' }}>
              <span style={{ fontSize: '10px', fontWeight: 600, color: 'var(--accent-primary)', width: '60px' }}>SOLANA</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: '11px', flex: 1, color: 'var(--text-secondary)' }}>{solanaAddress}</span>
              <button className="btn btn-ghost btn-sm" onClick={() => handleCopy(solanaAddress, 'sol')} style={{ padding: '2px 8px', fontSize: '10px' }}>
                {copied === 'sol' ? '✅' : '📋'}
              </button>
            </div>
          )}
        </div>

        {/* Token Holdings */}
        <h4 style={{ fontSize: '12px', marginBottom: '8px', color: 'var(--text-muted)' }}>Token Holdings</h4>
        {(() => {
          const { balances } = useWalletStore.getState()
          const nativeTokens = [
            { symbol: 'ETH', chain: 'Ethereum', balance: balances['1'] || '0', color: '#627EEA' },
            { symbol: 'BNB', chain: 'BSC', balance: balances['56'] || '0', color: '#F0B90B' },
            { symbol: 'MATIC', chain: 'Polygon', balance: balances['137'] || '0', color: '#8247E5' },
            { symbol: 'ETH (Base)', chain: 'Base', balance: balances['8453'] || '0', color: '#0052FF' },
            { symbol: 'SOL', chain: 'Solana', balance: balances['-1'] || '0', color: '#14F195' },
          ]
          const hasAnyBalance = nativeTokens.some(t => parseFloat(t.balance) > 0) || splTokens.length > 0

          if (!activeAddress) {
            return (
              <div style={{ textAlign: 'center', padding: '16px', color: 'var(--text-muted)', fontSize: '11px' }}>
                Create or connect a wallet to see holdings.
              </div>
            )
          }

          return (
            <table className="data-table">
              <thead><tr><th>Token</th><th>Chain</th><th>Balance</th></tr></thead>
              <tbody>
                {nativeTokens.map((t, i) => (
                  <tr key={`native-${i}`}>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 500 }}>
                        <span style={{ width: 8, height: 8, borderRadius: '50%', background: t.color, display: 'inline-block' }} />
                        {t.symbol}
                      </span>
                    </td>
                    <td style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{t.chain}</td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{parseFloat(t.balance).toFixed(4)}</td>
                  </tr>
                ))}
                {splTokens.map((t: any, i: number) => (
                  <tr key={`spl-${i}`}>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 500 }}>
                        <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#14F195', display: 'inline-block' }} />
                        {t.symbol || t.mint?.slice(0, 8)}
                      </span>
                    </td>
                    <td style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Solana SPL</td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{parseFloat(t.amount || t.balance || 0).toFixed(4)}</td>
                  </tr>
                ))}
                {erc20Tokens.map((t: any, i: number) => (
                  <tr key={`erc20-${i}`}>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 500 }}>
                        <span style={{ width: 8, height: 8, borderRadius: '50%', background: t.symbol === 'USDT' ? '#26A17B' : t.symbol === 'USDC' ? '#2775CA' : t.symbol === 'WBNB' ? '#F0B90B' : t.symbol === 'WETH' ? '#627EEA' : '#888', display: 'inline-block' }} />
                        {t.symbol}
                      </span>
                    </td>
                    <td style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{t.chainName || 'EVM'}</td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{parseFloat(t.balanceFormatted || 0).toFixed(4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        })()}
      </div>

      {/* ══════════ SEND MODAL ══════════ */}
      {showSendModal && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100,
        }} onClick={() => setShowSendModal(false)}>
          <div className="glass-card" style={{ width: '420px', maxWidth: '90vw' }} onClick={e => e.stopPropagation()}>
            <h3 style={{ marginBottom: '16px' }}>📤 Send Transaction</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div>
                <label style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'block', marginBottom: '4px' }}>Chain</label>
                <select className="input-field" value={sendChain} onChange={e => setSendChain(Number(e.target.value))}>
                  <option value={-1}>Solana</option>
                  <option value={1}>Ethereum</option>
                  <option value={56}>BSC</option>
                  <option value={137}>Polygon</option>
                  <option value={8453}>Base</option>
                </select>
              </div>
              <div>
                <label style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'block', marginBottom: '4px' }}>To Address</label>
                <input className="input-field" placeholder={sendChain === -1 ? 'Solana address...' : '0x...'} value={sendTo} onChange={e => setSendTo(e.target.value)} />
              </div>
              <div>
                <label style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'block', marginBottom: '4px' }}>
                  Amount ({sendChain === -1 ? 'SOL' : sendChain === 56 ? 'BNB' : sendChain === 137 ? 'MATIC' : 'ETH'})
                </label>
                <input className="input-field" type="number" step="0.001" min="0" placeholder="0.01" value={sendAmount} onChange={e => setSendAmount(e.target.value)} />
              </div>
              {sendStatus && (
                <div style={{ fontSize: '12px', padding: '8px', borderRadius: '6px', background: sendStatus.includes('✅') ? 'rgba(16,185,129,0.1)' : sendStatus.includes('❌') ? 'rgba(239,68,68,0.1)' : 'var(--bg-tertiary)', color: sendStatus.includes('✅') ? 'var(--color-success)' : sendStatus.includes('❌') ? 'var(--color-danger)' : 'var(--text-secondary)' }}>
                  {sendStatus}
                </div>
              )}
              <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
                <button className="btn btn-ghost" style={{ flex: 1 }} onClick={() => { setShowSendModal(false); setSendStatus('') }}>Cancel</button>
                <button className="btn btn-primary" style={{ flex: 1 }} onClick={handleSend}>Send</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ══════════ RECEIVE MODAL ══════════ */}
      {showReceiveModal && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100,
        }} onClick={() => setShowReceiveModal(false)}>
          <div className="glass-card" style={{ width: '420px', maxWidth: '90vw' }} onClick={e => e.stopPropagation()}>
            <h3 style={{ marginBottom: '16px' }}>📥 Receive</h3>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '12px' }}>
              Send tokens to these addresses. Make sure to use the correct network!
            </p>
            {activeAddress && (
              <div style={{ marginBottom: '12px' }}>
                <div style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '4px' }}>EVM (ETH / BSC / Polygon)</div>
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                  <div style={{ flex: 1, padding: '8px 10px', background: 'var(--bg-tertiary)', borderRadius: '6px', fontFamily: 'var(--font-mono)', fontSize: '11px', wordBreak: 'break-all' }}>{activeAddress}</div>
                  <button className="btn btn-ghost btn-sm" onClick={() => handleCopy(activeAddress, 'recv-evm')}>{copied === 'recv-evm' ? '✅ Copied!' : '📋 Copy'}</button>
                </div>
              </div>
            )}
            {solanaAddress && (
              <div style={{ marginBottom: '12px' }}>
                <div style={{ fontSize: '10px', fontWeight: 700, color: 'var(--accent-primary)', marginBottom: '4px' }}>SOLANA</div>
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                  <div style={{ flex: 1, padding: '8px 10px', background: 'var(--bg-tertiary)', borderRadius: '6px', fontFamily: 'var(--font-mono)', fontSize: '11px', wordBreak: 'break-all' }}>{solanaAddress}</div>
                  <button className="btn btn-ghost btn-sm" onClick={() => handleCopy(solanaAddress, 'recv-sol')}>{copied === 'recv-sol' ? '✅ Copied!' : '📋 Copy'}</button>
                </div>
              </div>
            )}
            <button className="btn btn-ghost" style={{ width: '100%', marginTop: '8px' }} onClick={() => setShowReceiveModal(false)}>Close</button>
          </div>
        </div>
      )}

      {/* Stats */}
      <div className="grid-4" style={{ marginBottom: '20px' }}>
        {[
          {
            label: 'CONNECTED CHAINS',
            value: `${connectedChains}/5`,
            change: statuses.filter(s => s.status === 'connected').map(s => s.name?.slice(0,3) || '').join(', '),
            positive: connectedChains > 0,
          },
          {
            label: 'MEV PROFIT (DRY)',
            value: `$${totalMevProfit.toFixed(2)}`,
            change: `${mev.status.executionsSuccessful} successful`,
            positive: totalMevProfit >= 0,
          },
          {
            label: 'ACTIVE STRATEGIES',
            value: String(activeBotCount),
            change: activeNames.join(' + ') || 'None',
            positive: activeBotCount > 0
          },
          {
            label: 'TXS MONITORED',
            value: String(mev.status.pendingTxsMonitored + (sniper.status.poolsDetected || 0)),
            change: `${mev.status.targetsDetected} targets`,
            positive: true,
          },
        ].map((stat, i) => (
          <div key={i} className="glass-card stat-card">
            <span className="stat-label">{stat.label}</span>
            <span className="stat-value">{stat.value}</span>
            <span className={`stat-change ${stat.positive ? 'positive' : 'negative'}`}>
              {stat.change}
            </span>
          </div>
        ))}
      </div>

      {/* Active Bots + Quick Actions */}
      <div className="grid-2" style={{ marginBottom: '20px' }}>
        <div className="glass-card">
          <h3 style={{ marginBottom: '16px' }}>Active Bots</h3>
          {bots.map((bot, i) => (
            <div key={i} style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '10px 0', borderBottom: i < bots.length - 1 ? '1px solid var(--border-primary)' : 'none',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <div style={{ width: 8, height: 8, borderRadius: '50%', background: bot.color }} />
                <span style={{ fontWeight: 500 }}>{bot.name}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>{bot.chain}</span>
                <span className={`badge ${bot.status === 'STOPPED' || bot.status === 'IDLE' ? 'badge-danger' : 'badge-success'}`}>
                  <span className="badge-dot" /> {bot.status}
                </span>
              </div>
            </div>
          ))}
        </div>

        <div className="glass-card">
          <h3 style={{ marginBottom: '16px' }}>Quick Actions</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '16px' }}>
            <button
              className={`btn ${sniper.status.isRunning ? 'btn-danger' : 'btn-success'}`}
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={() => sniper.status.isRunning ? sniper.stop() : sniper.start()}
            >
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'white', display: 'inline-block', marginRight: 8,
                animation: sniper.status.isRunning ? 'pulse 1.5s ease-in-out infinite' : 'none' }} />
              {sniper.status.isRunning ? '⏹ Stop Sniper' : '▶ Start Sniper'}
            </button>
            <button
              className={`btn ${arb.status.isRunning ? 'btn-danger' : 'btn-success'}`}
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={() => arb.status.isRunning ? arb.stop() : arb.start()}
            >
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'white', display: 'inline-block', marginRight: 8,
                animation: arb.status.isRunning ? 'pulse 1.5s ease-in-out infinite' : 'none' }} />
              {arb.status.isRunning ? '⏹ Stop Arbitrage' : '▶ Start Arbitrage'}
            </button>
            <button
              className={`btn ${mev.status.isRunning ? 'btn-danger' : 'btn-success'}`}
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={() => mev.status.isRunning ? mev.stop() : mev.start()}
            >
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'white', display: 'inline-block', marginRight: 8,
                animation: mev.status.isRunning ? 'pulse 1.5s ease-in-out infinite' : 'none' }} />
              {mev.status.isRunning ? '⏹ Stop MEV' : '▶ Start MEV'}
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: 'var(--fs-sm)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--text-muted)' }}>Wallet</span>
              <span style={{ color: activeAddress ? 'var(--color-success)' : 'var(--text-muted)' }}>
                {activeAddress ? `${activeAddress.slice(0, 6)}...${activeAddress.slice(-4)}` : 'Not connected'}
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--text-muted)' }}>Chains Connected</span>
              <span>{connectedChains}/5</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--text-muted)' }}>MEV Uptime</span>
              <span>{mev.status.isRunning ? formatUptime(mev.status.uptime) : 'Off'}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--text-muted)' }}>Sniper Pools Found</span>
              <span>{sniper.status.poolsDetected || 0}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--text-muted)' }}>Arb Opportunities</span>
              <span>{arb.opportunities?.length || 0}</span>
            </div>
          </div>
        </div>
      </div>

      {/* P&L Summary */}
      <div className="grid-2" style={{ marginBottom: '20px' }}>
        <div className="glass-card">
          <h3 style={{ marginBottom: '16px' }}>📈 P&L Summary</h3>
          {(() => {
            // A trade is COUNTED only when CLOSED (a sell). A win = realized profit > 0.
            // Buy records (side !== 'sell') are entries, not closed trades — excluded from win-rate.
            const allTrades = [
              ...(sniper.history || []).filter(r => r.side === 'sell').map(r => ({ profit: r.profitLoss || 0, success: (r.profitLoss || 0) > 0, strategy: 'Sniper' })),
              ...(mev.history || []).map(r => ({ profit: r.success ? (r.actualProfit || 0) : -(r.actualGasCost || 0), success: r.success, strategy: 'MEV' })),
            ]
            const totalProfit = allTrades.reduce((sum, t) => sum + t.profit, 0)
            const wins = allTrades.filter(t => t.success).length
            const total = allTrades.length
            const winRate = total > 0 ? (wins / total * 100).toFixed(1) : '0.0'
            const sniperPnl = allTrades.filter(t => t.strategy === 'Sniper').reduce((s, t) => s + t.profit, 0)
            const mevPnl = allTrades.filter(t => t.strategy === 'MEV').reduce((s, t) => s + t.profit, 0)

            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div style={{ textAlign: 'center', padding: '12px 0' }}>
                  <div style={{ fontSize: '28px', fontWeight: 700, color: totalProfit >= 0 ? 'var(--color-success)' : 'var(--color-danger)' }}>
                    {totalProfit >= 0 ? '+' : ''}${totalProfit.toFixed(2)}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>Total P&L</div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-around', borderTop: '1px solid var(--border-primary)', paddingTop: '12px' }}>
                  <div style={{ textAlign: 'center' }}>
                    <div style={{ fontWeight: 600 }}>{total}</div>
                    <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Total Trades</div>
                  </div>
                  <div style={{ textAlign: 'center' }}>
                    <div style={{ fontWeight: 600, color: 'var(--color-success)' }}>{winRate}%</div>
                    <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Win Rate</div>
                  </div>
                  <div style={{ textAlign: 'center' }}>
                    <div style={{ fontWeight: 600 }}>{wins}/{total}</div>
                    <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Wins/Total</div>
                  </div>
                </div>
                <div style={{ borderTop: '1px solid var(--border-primary)', paddingTop: '10px', fontSize: '12px' }}>
                  {[
                    { name: 'Sniper', pnl: sniperPnl, count: allTrades.filter(t => t.strategy === 'Sniper').length },
                    { name: 'MEV', pnl: mevPnl, count: allTrades.filter(t => t.strategy === 'MEV').length },
                    { name: 'Arbitrage', pnl: 0, count: arb.opportunities?.length || 0 },
                  ].map((s, i) => (
                    <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}>
                      <span style={{ color: 'var(--text-muted)' }}>{s.name}</span>
                      <span style={{ fontFamily: 'var(--font-mono)', color: s.pnl >= 0 ? 'var(--color-success)' : 'var(--color-danger)' }}>
                        {s.pnl >= 0 ? '+' : ''}${s.pnl.toFixed(2)} ({s.count})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )
          })()}
        </div>

        <div className="glass-card">
          <h3 style={{ marginBottom: '16px' }}>📤 Export & Notifications</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <button className="btn btn-ghost" style={{ width: '100%', justifyContent: 'center' }} onClick={() => {
              const rows = ['Time,Strategy,Pair,Side,Amount,P&L,Status']
              for (const t of recentTrades) {
                rows.push(`${t.time},${t.strategy},${t.pair},${t.side},${t.amount},${t.pnl},${t.status}`)
              }
              const blob = new Blob([rows.join('\n')], { type: 'text/csv' })
              const url = URL.createObjectURL(blob)
              const a = document.createElement('a')
              a.href = url; a.download = `vquant_trades_${new Date().toISOString().slice(0,10)}.csv`
              a.click(); URL.revokeObjectURL(url)
            }}>
              📊 Export CSV
            </button>
            <button className="btn btn-ghost" style={{ width: '100%', justifyContent: 'center' }} onClick={() => {
              const data = {
                exportDate: new Date().toISOString(),
                trades: recentTrades,
                summary: {
                  totalTrades: recentTrades.length,
                  strategies: { sniper: sniper.status, arbitrage: arb.status, mev: mev.status },
                },
              }
              const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
              const url = URL.createObjectURL(blob)
              const a = document.createElement('a')
              a.href = url; a.download = `vquant_report_${new Date().toISOString().slice(0,10)}.json`
              a.click(); URL.revokeObjectURL(url)
            }}>
              📋 Export JSON
            </button>
            <div style={{ borderTop: '1px solid var(--border-primary)', paddingTop: '12px', marginTop: '4px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <span style={{ fontSize: '12px', fontWeight: 500 }}>🔔 Desktop Notifications</span>
                <label style={{ position: 'relative', display: 'inline-block', width: '36px', height: '20px' }}>
                  <input type="checkbox" defaultChecked={localStorage.getItem('vq_notifications') !== 'false'}
                    onChange={(e) => {
                      localStorage.setItem('vq_notifications', String(e.target.checked))
                    }}
                    style={{ opacity: 0, width: 0, height: 0 }} />
                  <span style={{
                    position: 'absolute', cursor: 'pointer', top: 0, left: 0, right: 0, bottom: 0,
                    background: localStorage.getItem('vq_notifications') !== 'false' ? 'var(--color-success)' : '#475569',
                    transition: '0.3s', borderRadius: '20px',
                  }}><span style={{
                    position: 'absolute', content: '""', height: '14px', width: '14px', left: '3px', bottom: '3px',
                    background: 'white', transition: '0.3s', borderRadius: '50%',
                    transform: localStorage.getItem('vq_notifications') !== 'false' ? 'translateX(16px)' : 'translateX(0)',
                  }}></span></span>
                </label>
              </div>
              <p style={{ fontSize: '11px', color: 'var(--text-muted)', lineHeight: 1.4 }}>
                Get desktop alerts when profitable opportunities are detected or trades are executed.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Recent Trades */}
      <div className="glass-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <h3>Recent Activity</h3>
          <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{recentTrades.length} entries</span>
        </div>
        {recentTrades.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)', fontSize: '13px' }}>
            <div style={{ fontSize: '28px', marginBottom: '8px' }}>📊</div>
            No trades yet. Start a strategy to see activity here.
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Time</th><th>Strategy</th><th>Pair</th><th>Side</th><th>Amount</th><th>P&L</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {recentTrades.slice(0, 20).map((t, i) => (
                <tr key={i}>
                  <td style={{ fontFamily: 'var(--font-mono)' }}>{t.time}</td>
                  <td><span className={`badge ${t.strategy === 'SNIPER' ? 'badge-info' : t.strategy === 'ARBITRAGE' ? 'badge-success' : 'badge-warning'}`}>{t.strategy}</span></td>
                  <td style={{ fontWeight: 500 }}>{t.pair}</td>
                  <td style={{ color: t.side === 'BUY' ? 'var(--color-success)' : 'var(--color-danger)' }}>{t.side}</td>
                  <td style={{ fontFamily: 'var(--font-mono)' }}>{t.amount}</td>
                  <td style={{ fontFamily: 'var(--font-mono)', color: t.pnl.startsWith('+') ? 'var(--color-success)' : t.pnl.startsWith('-') ? 'var(--color-danger)' : 'var(--text-muted)' }}>{t.pnl}</td>
                  <td><span className={`badge ${t.status === 'PROFIT' || t.status === 'CONFIRMED' || t.status === 'PROFITABLE' ? 'badge-success' : t.status === 'DETECTED' ? 'badge-info' : 'badge-danger'}`}><span className="badge-dot" /> {t.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

function formatUptime(s: number): string {
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

