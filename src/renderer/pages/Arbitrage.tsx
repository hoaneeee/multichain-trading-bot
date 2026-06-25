// ============================================================
// Arbitrage Page — Wired to real backend via arbitrage store
// ============================================================

import { useState, useEffect } from 'react'
import { useArbStore } from '../stores/arbitrage.store'
import { useChainStore } from '../stores/chain.store'
import { ChainId } from '@shared/types/chain.types'
import { Tooltip } from '../components/ui/Tooltip'

// DEX pairs per chain (only same-chain pairs)
const DEX_PAIRS: { chainId: number; chain: string; pairs: { key: [string, string]; label: string }[] }[] = [
  {
    chainId: -1, chain: 'Solana',
    pairs: [
      { key: ['jupiter', 'raydium'], label: 'Jupiter ↔ Raydium' },
    ],
  },
  {
    chainId: ChainId.ETHEREUM, chain: 'ETH',
    pairs: [
      { key: ['uniswap-v2', 'sushiswap-eth'], label: 'Uniswap V2 ↔ SushiSwap' },
    ],
  },
  {
    chainId: ChainId.BSC, chain: 'BSC',
    pairs: [
      { key: ['pancakeswap', 'biswap'], label: 'PancakeSwap ↔ BiSwap' },
    ],
  },
  {
    chainId: ChainId.POLYGON, chain: 'Polygon',
    pairs: [
      { key: ['quickswap', 'sushiswap-polygon'], label: 'QuickSwap ↔ SushiSwap' },
    ],
  },
]

export default function Arbitrage() {
  const {
    config, status, opportunities, history, isLoading, error,
    start, stop, fetchStatus, fetchConfig, fetchOpportunities, fetchHistory,
    updateConfig, subscribeEvents,
  } = useArbStore()
  const { statuses } = useChainStore()

  // Local UI state
  const [selectedChain, setSelectedChain] = useState(config.chainId)
  const [selectedPairIdx, setSelectedPairIdx] = useState(0)
  const [minProfit, setMinProfit] = useState(config.minProfitUsd)
  const [scanInterval, setScanInterval] = useState(config.scanInterval / 1000)
  const [maxTradeSize, setMaxTradeSize] = useState(config.maxTradeSize)
  const [autoExecute, setAutoExecute] = useState(config.autoExecute)

  useEffect(() => {
    fetchConfig().catch(() => {})
    fetchStatus().catch(() => {})
    fetchOpportunities().catch(() => {})
    fetchHistory().catch(() => {})
    let unsubscribe: (() => void) | undefined
    try { unsubscribe = subscribeEvents() } catch {}
    const interval = setInterval(() => fetchStatus().catch(() => {}), 5000)
    return () => { if (typeof unsubscribe === 'function') unsubscribe(); clearInterval(interval) }
  }, [])

  useEffect(() => {
    setMinProfit(config.minProfitUsd)
    setScanInterval(config.scanInterval / 1000)
    setMaxTradeSize(config.maxTradeSize)
    setAutoExecute(config.autoExecute)
  }, [config])

  const chainPairs = DEX_PAIRS.find(c => c.chainId === selectedChain)
  const currentPair = chainPairs?.pairs[selectedPairIdx]

  const formatUptime = (s: number) => {
    if (s < 60) return `${s}s`
    if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
    return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
  }

  const handleToggle = async () => {
    if (status.isRunning) {
      await stop()
    } else {
      if (!currentPair) { alert('Select a DEX pair first'); return }
      // Solana uses API-based scanning, no chain connection needed
      if (selectedChain !== -1) {
        const chainStatus = statuses.find(s => s.chainId === selectedChain)
        if (!chainStatus || chainStatus.status !== 'connected') {
          alert('Chain not connected. Check Settings → RPC.')
          return
        }
      }
      await start({
        chainId: selectedChain,
        dexPair: currentPair.key as [string, string],
        scanInterval: scanInterval * 1000,
        minProfitUsd: minProfit,
        maxTradeSize,
        autoExecute,
      })
    }
  }

  return (
    <div className="animate-fade-in">
      <div className="page-header">
        <div>
          <h1>Arbitrage Engine</h1>
          <p className="page-subtitle">Cross-DEX price scanning & auto-execution</p>
        </div>
        <button
          className={`btn ${status.isRunning ? 'btn-danger' : 'btn-success'} btn-lg`}
          onClick={handleToggle}
          disabled={isLoading}
        >
          {isLoading ? '⏳ ...' : status.isRunning ? '⏹ Stop Scanner' : '▶ Start Scanner'}
        </button>
      </div>

      {error && (
        <div style={{
          padding: '10px 16px', marginBottom: '16px',
          background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)',
          borderRadius: '8px', color: '#f87171', fontSize: '13px',
        }}>⚠️ {error}</div>
      )}

      {/* Auto Execute Warning */}
      {!autoExecute && (
        <div style={{
          padding: '10px 16px', marginBottom: '16px',
          background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.4)',
          borderRadius: '8px', color: '#fbbf24', fontSize: '13px',
          display: 'flex', alignItems: 'center', gap: '8px',
        }}>
          <span style={{ fontSize: '18px' }}>⚠️</span>
          <div>
            <strong>Auto Execute is OFF</strong> — Arbitrage scanner will find price differences but will NOT execute real trades. Enable "Auto Execute" in settings to start live trading.
          </div>
        </div>
      )}

      <div className="grid-2" style={{ marginBottom: '20px' }}>
        {/* Settings */}
        <div className="glass-card">
          <h4 style={{ marginBottom: '16px' }}>Settings</h4>

          {/* Chain + DEX Pair */}
          <div style={{ display: 'flex', gap: '10px', marginBottom: '14px' }}>
            <div style={{ flex: 1 }}>
              <Tooltip text="Select the blockchain network to scan for arbitrage opportunities between DEXs."><label style={labelSt}>Chain ⓘ</label></Tooltip>
              <select className="input-field" value={selectedChain}
                onChange={e => { const cid = Number(e.target.value); setSelectedChain(cid); setSelectedPairIdx(0); updateConfig({ chainId: cid }) }}
                disabled={status.isRunning}
              >
                {DEX_PAIRS.map(c => (
                  <option key={c.chainId} value={c.chainId}>{c.chain}</option>
                ))}
              </select>
            </div>
            <div style={{ flex: 2 }}>
              <Tooltip text="Select two DEXs to compare prices. The bot will look for profitable price differences."><label style={labelSt}>DEX Pair ⓘ</label></Tooltip>
              <select className="input-field" value={selectedPairIdx}
                onChange={e => setSelectedPairIdx(Number(e.target.value))}
                disabled={status.isRunning}
              >
                {(chainPairs?.pairs || []).map((p, i) => (
                  <option key={i} value={i}>{p.label}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Max Trade Size */}
          <div style={{ marginBottom: '14px' }}>
            <Tooltip text="Maximum amount of native token to use per arbitrage trade. Larger trades may move the price, reducing profit."><label style={labelSt}>Max Trade Size (Native Token) ⓘ</label></Tooltip>
            <input type="number" className="input-field" value={maxTradeSize}
              onChange={e => { setMaxTradeSize(e.target.value); updateConfig({ maxTradeSize: e.target.value }) }}
              step="0.1" min="0.01" disabled={status.isRunning} />
          </div>

          {/* Min Profit */}
          <div style={{ marginBottom: '14px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <Tooltip text="Minimum profit (after gas costs) required to trigger a trade. Set higher to avoid unprofitable executions."><label style={labelSt}>Min Profit Threshold ⓘ</label></Tooltip>
              <span style={{ fontSize: 'var(--fs-sm)', fontFamily: 'var(--font-mono)', color: 'var(--accent-primary)' }}>${minProfit.toFixed(2)}</span>
            </div>
            <input type="range" className="slider-track" min="0.1" max="50" step="0.1" value={minProfit}
              onChange={e => { setMinProfit(Number(e.target.value)); updateConfig({ minProfitUsd: Number(e.target.value) }) }} />
          </div>

          {/* Scan Interval */}
          <div style={{ marginBottom: '14px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <Tooltip text="How often the bot checks for new arbitrage opportunities. Lower = more responsive but uses more API calls."><label style={labelSt}>Scan Interval ⓘ</label></Tooltip>
              <span style={{ fontSize: 'var(--fs-sm)', fontFamily: 'var(--font-mono)', color: 'var(--accent-primary)' }}>{scanInterval}s</span>
            </div>
            <input type="range" className="slider-track" min="3" max="60" step="1" value={scanInterval}
              onChange={e => { setScanInterval(Number(e.target.value)); updateConfig({ scanInterval: Number(e.target.value) * 1000 }) }} />
          </div>

          {/* Auto Execute */}
          <div className="toggle-wrapper">
            <div className={`toggle ${autoExecute ? 'active' : ''}`}
              onClick={() => { setAutoExecute(!autoExecute); updateConfig({ autoExecute: !autoExecute }) }}>
              <div className="toggle-knob" />
            </div>
            <div>
              <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 500 }}>Auto-Execute Trades</div>
              <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>Execute when profit exceeds threshold</div>
            </div>
          </div>
        </div>

        {/* Status Panel */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          <div className="glass-card stat-card">
            <div className="stat-label">Scanner Status</div>
            <span className={`badge ${status.isRunning ? 'badge-success' : 'badge-danger'}`}>
              <span className="badge-dot" />
              {status.isRunning ? 'Scanning' : 'Idle'}
            </span>
            {status.isRunning && (
              <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginTop: '4px' }}>
                Uptime: {formatUptime(status.uptime)}
              </div>
            )}
          </div>
          <div className="glass-card stat-card">
            <div className="stat-label">Opportunities Found</div>
            <div className="stat-value">{status.opportunitiesFound}</div>
          </div>
          <div className="glass-card stat-card">
            <div className="stat-label">Trades Executed</div>
            <div className="stat-value">{status.tradesExecuted}</div>
            <div className="stat-change positive">{status.tradesSuccessful} successful</div>
          </div>
          <div className="glass-card stat-card">
            <div className="stat-label">Total Profit</div>
            <div className={`stat-value ${status.totalProfit >= 0 ? 'text-profit' : 'text-loss'}`}>
              {status.totalProfit >= 0 ? '+' : ''}${status.totalProfit.toFixed(4)}
            </div>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
              Gas: ${status.totalGasCost.toFixed(4)}
            </div>
          </div>
        </div>
      </div>

      {/* Opportunities Table */}
      <div className="glass-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <h4>Live Opportunities</h4>
            {opportunities.length > 0 && (
              <span style={{ fontSize: '11px', color: 'var(--text-muted)', background: 'rgba(255,255,255,0.05)', padding: '2px 8px', borderRadius: '10px' }}>
                {opportunities.length} pairs shown / {status.opportunitiesFound} total scanned
              </span>
            )}
          </div>
          {status.isRunning && (
            <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--color-success)', display: 'flex', alignItems: 'center', gap: '4px' }}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--color-success)', animation: 'pulse 1.5s infinite' }} />
              Scanning...
            </span>
          )}
        </div>

        {opportunities.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
            <div style={{ fontSize: '32px', marginBottom: '8px' }}>📊</div>
            <p style={{ fontSize: '13px' }}>{status.isRunning ? 'Scanning for price differences...' : 'Start the scanner to find arbitrage opportunities'}</p>
          </div>
        ) : (
          <div style={{ maxHeight: '500px', overflowY: 'auto', borderRadius: '8px' }}>
            <table className="data-table">
              <thead style={{ position: 'sticky', top: 0, zIndex: 2, background: 'var(--bg-primary)' }}>
                <tr>
                  <th>Pair</th><th>DEX A</th><th>Price A</th><th>DEX B</th><th>Price B</th>
                  <th>Spread</th><th>Profit</th><th>Gas</th><th>Net</th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                {opportunities.map(o => (
                  <tr key={o.id}>
                    <td style={{ fontWeight: 500, color: 'var(--text-primary)' }}>{o.tokenSymbol}</td>
                    <td>{o.dexA.name}</td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>${o.dexA.price.toFixed(2)}</td>
                    <td>{o.dexB.name}</td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>${o.dexB.price.toFixed(2)}</td>
                    <td style={{ color: o.spreadPercent > 0.5 ? 'var(--color-success)' : 'var(--text-muted)' }}>
                      {o.spreadPercent.toFixed(2)}%
                    </td>
                    <td style={{ fontFamily: 'var(--font-mono)', color: 'var(--color-success)' }}>${o.grossProfit.toFixed(4)}</td>
                    <td style={{ fontFamily: 'var(--font-mono)', color: 'var(--color-warning)' }}>${o.estimatedGas.toFixed(4)}</td>
                    <td style={{
                      fontFamily: 'var(--font-mono)', fontWeight: 600,
                      color: o.netProfit > 0 ? 'var(--color-success)' : 'var(--color-danger)',
                    }}>${o.netProfit.toFixed(4)}</td>
                    <td>
                      <span className={`badge ${o.isExecutable ? 'badge-success' : 'badge-warning'}`}>
                        {o.isExecutable ? '✓ Executable' : 'Low Spread'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

const labelSt: React.CSSProperties = {
  display: 'block', fontSize: 'var(--fs-xs)', color: 'var(--text-muted)',
  marginBottom: 'var(--space-2)', textTransform: 'uppercase', letterSpacing: '0.5px',
}
