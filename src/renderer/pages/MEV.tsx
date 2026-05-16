// ============================================================
// MEV Page — Wired to real backend via MEV store
// ============================================================

import { useState, useEffect } from 'react'
import { useMEVStore } from '../stores/mev.store'
import { useChainStore } from '../stores/chain.store'
import { ChainId } from '@shared/types/chain.types'
import { Tooltip } from '../components/ui/Tooltip'
import type { MEVStrategy } from '@shared/types/mev.types'

const CHAIN_OPTIONS = [
  { id: ChainId.ETHEREUM, name: 'Ethereum', dexs: ['uniswap-v2', 'sushiswap-eth'] },
  { id: ChainId.BSC, name: 'BSC', dexs: ['pancakeswap', 'biswap'] },
  { id: ChainId.POLYGON, name: 'Polygon', dexs: ['quickswap', 'sushiswap-polygon'] },
]

export default function MEV() {
  const {
    config, status, pendingTxs, history, isLoading, error,
    start, stop, fetchStatus, fetchConfig, fetchHistory,
    updateConfig, subscribeEvents,
  } = useMEVStore()
  const { statuses } = useChainStore()

  // Local UI state
  const [selectedChain, setSelectedChain] = useState(config.chainId)
  const [strategy, setStrategy] = useState<MEVStrategy>(config.strategy)
  const [gasMultiplier, setGasMultiplier] = useState(config.gasMultiplier)
  const [minTarget, setMinTarget] = useState(config.minTargetValueUsd)
  const [maxGas, setMaxGas] = useState(config.maxGasCostUsd)
  const [autoExecute, setAutoExecute] = useState(config.autoExecute)
  const [frontrunEnabled, setFrontrunEnabled] = useState(true)
  const [sandwichEnabled, setSandwichEnabled] = useState(false)
  const [configLoaded, setConfigLoaded] = useState(false)

  useEffect(() => {
    fetchConfig().catch(() => {})
    fetchStatus().catch(() => {})
    fetchHistory().catch(() => {})
    let unsub: (() => void) | undefined
    try { unsub = subscribeEvents() } catch {}
    const interval = setInterval(() => fetchStatus().catch(() => {}), 3000)
    return () => { if (typeof unsub === 'function') unsub(); clearInterval(interval) }
  }, [])

  // Only sync from backend config ONCE on initial load
  useEffect(() => {
    if (configLoaded) return
    setConfigLoaded(true)
    setSelectedChain(config.chainId)
    setStrategy(config.strategy)
    setGasMultiplier(config.gasMultiplier)
    setMinTarget(config.minTargetValueUsd)
    setMaxGas(config.maxGasCostUsd)
    setAutoExecute(config.autoExecute)
    setFrontrunEnabled(config.strategy === 'frontrun' || config.strategy === 'both')
    setSandwichEnabled(config.strategy === 'sandwich' || config.strategy === 'both')
  }, [config])

  const resolveStrategy = (fr: boolean, sw: boolean): MEVStrategy => {
    if (fr && sw) return 'both'
    if (fr) return 'frontrun'
    if (sw) return 'sandwich'
    return 'frontrun' // fallback — UI prevents both off
  }

  const formatUptime = (s: number) => {
    if (s < 60) return `${s}s`
    if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
    return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
  }

  const timeAgo = (ts: number) => {
    const diff = Math.floor((Date.now() - ts) / 1000)
    if (diff < 60) return `${diff}s ago`
    return `${Math.floor(diff / 60)}m ago`
  }

  const handleToggle = async () => {
    if (status.isRunning) {
      await stop()
    } else {
      if (!frontrunEnabled && !sandwichEnabled) {
        alert('Enable at least one strategy (Front-Running or Sandwich) before starting.')
        return
      }
      const chainStatus = statuses.find(s => s.chainId === selectedChain)
      if (!chainStatus || chainStatus.status !== 'connected') {
        alert('Chain not connected. Check Settings → RPC.')
        return
      }
      const chainOpt = CHAIN_OPTIONS.find(c => c.id === selectedChain)
      await start({
        chainId: selectedChain,
        strategy: resolveStrategy(frontrunEnabled, sandwichEnabled),
        gasMultiplier,
        minTargetValueUsd: minTarget,
        maxGasCostUsd: maxGas,
        autoExecute,
        targetDexs: chainOpt?.dexs || [],
      })
    }
  }

  return (
    <div className="animate-fade-in">
      <div className="page-header">
        <div>
          <h1>MEV Module</h1>
          <p className="page-subtitle">Front-Running & Sandwich Strategy</p>
        </div>
        <button
          className={`btn ${status.isRunning ? 'btn-danger' : 'btn-success'} btn-lg`}
          onClick={handleToggle}
          disabled={isLoading}
        >
          <div style={{
            width: 8, height: 8, borderRadius: '50%', background: 'white',
            animation: status.isRunning ? 'pulse 1.5s ease-in-out infinite' : 'none',
          }} />
          {isLoading ? '⏳ ...' : status.isRunning ? 'Stop Monitoring' : 'Start Monitoring'}
        </button>
      </div>

      {/* Warning Banner */}
      <div style={{
        padding: 'var(--space-4)', background: 'var(--color-warning-dim)',
        border: '1px solid rgba(245,158,11,0.2)', borderRadius: 'var(--radius-md)',
        marginBottom: 'var(--space-6)', display: 'flex', alignItems: 'center',
        gap: 'var(--space-3)', fontSize: 'var(--fs-sm)', color: 'var(--color-warning)',
      }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
          <line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" />
        </svg>
        <span>
          <strong>Risk Warning:</strong> MEV strategies involve significant risks. Use on testnets first.
          Gas costs may exceed profits. Front-running may be subject to regulatory scrutiny.
        </span>
      </div>

      {/* Auto Execute Status */}
      {!autoExecute && (
        <div style={{
          padding: '10px 16px', marginBottom: '16px',
          background: 'rgba(59,130,246,0.1)', border: '1px solid rgba(59,130,246,0.4)',
          borderRadius: '8px', color: '#60a5fa', fontSize: '13px',
          display: 'flex', alignItems: 'center', gap: '8px',
        }}>
          <span style={{ fontSize: '18px' }}>📡</span>
          <div>
            <strong>MONITORING ONLY</strong> — MEV is scanning mempool for swap targets but will NOT execute real trades. Enable "Auto Execute" below to start live execution.
          </div>
        </div>
      )}
      {autoExecute && status.isRunning && (
        <div style={{
          padding: '10px 16px', marginBottom: '16px',
          background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.4)',
          borderRadius: '8px', color: '#34d399', fontSize: '13px',
          display: 'flex', alignItems: 'center', gap: '8px',
        }}>
          <span style={{ fontSize: '18px' }}>⚡</span>
          <div>
            <strong>LIVE EXECUTION</strong> — MEV is actively front-running/sandwiching targets using your wallet funds.
          </div>
        </div>
      )}

      {error && (
        <div style={{
          padding: '10px 16px', marginBottom: '16px',
          background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)',
          borderRadius: '8px', color: '#f87171', fontSize: '13px',
        }}>⚠️ {error}</div>
      )}

      {/* Stats */}
      <div className="grid-4" style={{ marginBottom: 'var(--space-6)' }}>
        <div className="glass-card stat-card">
          <div className="stat-label">TXs Monitored</div>
          <div className="stat-value">{status.pendingTxsMonitored.toLocaleString()}</div>
          {status.isRunning && (
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
              Uptime: {formatUptime(status.uptime)}
            </div>
          )}
        </div>
        <div className="glass-card stat-card">
          <div className="stat-label">Targets Detected</div>
          <div className="stat-value">{status.targetsDetected}</div>
          <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
            Min: ${minTarget.toLocaleString()}
          </div>
        </div>
        <div className="glass-card stat-card">
          <div className="stat-label">Executions</div>
          <div className="stat-value">{status.executionsAttempted}</div>
          <div className="stat-change positive">{status.executionsSuccessful} successful</div>
        </div>
        <div className="glass-card stat-card">
          <div className="stat-label">Total Profit</div>
          <div className={`stat-value ${status.totalProfit >= 0 ? 'text-profit' : 'text-loss'}`}>
            {status.totalProfit >= 0 ? '+' : ''}${status.totalProfit.toFixed(2)}
          </div>
          <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
            Gas: ${status.totalGasCost.toFixed(2)}
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '320px 1fr', gap: 'var(--space-5)' }}>
        {/* Configuration */}
        <div className="glass-card">
          <h4 style={{ marginBottom: 'var(--space-5)' }}>Strategy Configuration</h4>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>

            {/* Chain selector */}
            <div>
              <Tooltip text="Select which blockchain to monitor the mempool for pending transactions."><label style={labelSt}>Chain ⓘ</label></Tooltip>
              <select className="input-field" value={selectedChain}
                onChange={e => setSelectedChain(Number(e.target.value))} disabled={status.isRunning}>
                {CHAIN_OPTIONS.map(c => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>

            {/* Strategy Toggles */}
            <div className="toggle-wrapper">
              <div className={`toggle ${frontrunEnabled ? 'active' : ''}`} onClick={() => {
                const next = !frontrunEnabled
                setFrontrunEnabled(next)
                const newStrategy = resolveStrategy(next, sandwichEnabled)
                setStrategy(newStrategy)
                updateConfig({ strategy: newStrategy })
              }}><div className="toggle-knob" /></div>
              <div>
                <Tooltip text="Detect large pending swaps and submit the same trade with higher gas to execute first. Profit from front-running the price impact."><div style={{ fontSize: 'var(--fs-sm)', fontWeight: 500 }}>⚡ Front-Running ⓘ</div></Tooltip>
                <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>Submit before target tx</div>
              </div>
            </div>

            <div className="toggle-wrapper">
              <div className={`toggle ${sandwichEnabled ? 'active' : ''}`} onClick={() => {
                const next = !sandwichEnabled
                setSandwichEnabled(next)
                const newStrategy = resolveStrategy(frontrunEnabled, next)
                setStrategy(newStrategy)
                updateConfig({ strategy: newStrategy })
              }}><div className="toggle-knob" /></div>
              <div>
                <Tooltip text="Place a buy order before and a sell order after a large pending swap. Profit from the price impact caused by the target trade."><div style={{ fontSize: 'var(--fs-sm)', fontWeight: 500 }}>🥪 Sandwich ⓘ</div></Tooltip>
                <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>Buy-before + sell-after</div>
              </div>
            </div>

            <div className="section-divider" />

            {/* Gas Multiplier */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 'var(--space-2)' }}>
                <Tooltip text="Multiplier applied to current gas price for priority. Higher = faster execution but higher cost. 1.5x recommended."><label style={labelSt}>Gas Multiplier ⓘ</label></Tooltip>
                <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--accent-primary)', fontWeight: 600 }}>
                  {gasMultiplier.toFixed(1)}x
                </span>
              </div>
              <input type="range" min="1.1" max="3" step="0.1" value={gasMultiplier}
                onChange={e => { setGasMultiplier(Number(e.target.value)); updateConfig({ gasMultiplier: Number(e.target.value) }) }}
                className="slider-track" />
            </div>

            {/* Min Target Size */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 'var(--space-2)' }}>
                <Tooltip text="Minimum value (in native token) of a pending transaction to consider as a target. Ignore small trades."><label style={labelSt}>Min Target Size ($) ⓘ</label></Tooltip>
                <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--accent-primary)', fontWeight: 600 }}>
                  ${minTarget.toLocaleString()}
                </span>
              </div>
              <input type="number" min="1" max="100000" step="1" value={minTarget}
                onChange={e => { setMinTarget(Number(e.target.value)); updateConfig({ minTargetValueUsd: Number(e.target.value) }) }}
                className="input-field" style={{ width: '100%', fontFamily: 'var(--font-mono)' }} />
            </div>

            {/* Max Gas Cost */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 'var(--space-2)' }}>
                <Tooltip text="Maximum gas fee you are willing to pay per MEV transaction. Prevents overspending on gas."><label style={labelSt}>Max Gas Cost ($) ⓘ</label></Tooltip>
                <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--accent-primary)', fontWeight: 600 }}>
                  ${maxGas}
                </span>
              </div>
              <input type="number" min="1" max="200" step="1" value={maxGas}
                onChange={e => { setMaxGas(Number(e.target.value)); updateConfig({ maxGasCostUsd: Number(e.target.value) }) }}
                className="input-field" style={{ width: '100%', fontFamily: 'var(--font-mono)' }} />
            </div>

            <div className="section-divider" />

            {/* Auto Execute */}
            <div className="toggle-wrapper">
              <div className={`toggle ${autoExecute ? 'active' : ''}`} onClick={() => {
                setAutoExecute(!autoExecute); updateConfig({ autoExecute: !autoExecute })
              }}><div className="toggle-knob" /></div>
              <div>
                <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 500 }}>Auto Execute</div>
                <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>Auto-execute when target found</div>
              </div>
            </div>

            <div className="section-divider" />

            {/* ══════════ SAFETY SETTINGS ══════════ */}
            <h4 style={{ fontSize: '11px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--text-muted)', marginBottom: '4px' }}>🛡️ Safety</h4>

            <div className="toggle-wrapper">
              <div className={`toggle ${config.honeypotCheck !== false ? 'active' : ''}`} onClick={() => {
                updateConfig({ honeypotCheck: !config.honeypotCheck })
              }}><div className="toggle-knob" /></div>
              <div>
                <Tooltip text="Simulate buy+sell to verify the token is sellable before executing MEV."><div style={{ fontSize: 'var(--fs-sm)', fontWeight: 500 }}>Honeypot Check ⓘ</div></Tooltip>
                <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>Skip if token can't be sold</div>
              </div>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 'var(--space-2)' }}>
                <Tooltip text="Maximum price impact allowed for our MEV trade. Higher = more risk of losses."><label style={labelSt}>Max Price Impact (%) ⓘ</label></Tooltip>
                <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--accent-primary)', fontWeight: 600 }}>{config.maxPriceImpact || 5}%</span>
              </div>
              <input className="input-field" type="number" min="0.5" max="50" step="0.5"
                value={config.maxPriceImpact || 5}
                onChange={e => updateConfig({ maxPriceImpact: Number(e.target.value) })}
                style={{ fontFamily: 'var(--font-mono)' }} />
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 'var(--space-2)' }}>
                <Tooltip text="Maximum slippage tolerance for MEV transactions."><label style={labelSt}>Max Slippage (%) ⓘ</label></Tooltip>
                <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--accent-primary)', fontWeight: 600 }}>{config.maxSlippage || 15}%</span>
              </div>
              <input className="input-field" type="number" min="1" max="100" step="1"
                value={config.maxSlippage || 15}
                onChange={e => updateConfig({ maxSlippage: Number(e.target.value) })}
                style={{ fontFamily: 'var(--font-mono)' }} />
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 'var(--space-2)' }}>
                <Tooltip text="Minimum liquidity of the target token pool in USD. Skip low-liquidity tokens."><label style={labelSt}>Min Target Liquidity ($) ⓘ</label></Tooltip>
                <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--accent-primary)', fontWeight: 600 }}>${(config.minTargetLiquidity || 5000).toLocaleString()}</span>
              </div>
              <input className="input-field" type="number" min="100" max="1000000" step="100"
                value={config.minTargetLiquidity || 5000}
                onChange={e => updateConfig({ minTargetLiquidity: Number(e.target.value) })}
                style={{ fontFamily: 'var(--font-mono)' }} />
            </div>
          </div>
        </div>

        {/* Pending TX Monitor */}
        <div className="glass-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-4)' }}>
            <h4>Pending Transactions</h4>
            {status.isRunning && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: 'var(--fs-xs)', color: 'var(--color-success)' }}>
                <div style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--color-success)', animation: 'pulse 1.5s ease-in-out infinite' }} />
                Monitoring mempool...
              </div>
            )}
          </div>

          {pendingTxs.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
              <div style={{ fontSize: '32px', marginBottom: '8px' }}>🔍</div>
              <p style={{ fontSize: '13px' }}>{status.isRunning ? 'Scanning for swap transactions...' : 'Start monitoring to detect pending swaps'}</p>
            </div>
          ) : (
            <div style={{ maxHeight: '400px', overflowY: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>TX Hash</th><th>DEX</th><th>Token</th><th>Value</th>
                    <th>Gas</th><th>Time</th><th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingTxs.map(tx => (
                    <tr key={tx.id} style={{ background: tx.isTarget ? 'var(--accent-primary-dim)' : 'transparent' }}>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-xs)' }}>
                        {tx.txHash.slice(0, 8)}...{tx.txHash.slice(-4)}
                      </td>
                      <td>{tx.dex}</td>
                      <td style={{ fontWeight: 500, color: 'var(--text-primary)' }}>{tx.tokenOut.symbol}</td>
                      <td style={{ fontFamily: 'var(--font-mono)' }}>${tx.estimatedValueUsd.toLocaleString()}</td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-xs)' }}>
                        {Number(tx.gasPrice).toFixed(1)} gwei
                      </td>
                      <td style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-xs)' }}>{timeAgo(tx.timestamp)}</td>
                      <td>
                        {tx.isTarget ? (
                          <span className="badge badge-success">🎯 Target</span>
                        ) : (
                          <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>Below min</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Execution History */}
      {history.length > 0 && (
        <div className="glass-card" style={{ marginTop: 'var(--space-5)' }}>
          <h4 style={{ marginBottom: 'var(--space-4)' }}>Execution History</h4>
          <table className="data-table">
            <thead>
              <tr>
                <th>Time</th><th>Strategy</th><th>Target Token</th><th>Target Value</th>
                <th>Profit</th><th>Gas</th><th>Net</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {history.slice(0, 20).map((r, i) => (
                <tr key={i}>
                  <td style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
                    {new Date(r.timestamp).toLocaleTimeString()}
                  </td>
                  <td>
                    <span className={`badge ${r.strategy === 'frontrun' ? 'badge-primary' : 'badge-warning'}`}>
                      {r.strategy === 'frontrun' ? '⚡ Front-Run' : '🥪 Sandwich'}
                    </span>
                  </td>
                  <td style={{ fontWeight: 500 }}>{r.targetTx.tokenOut.symbol}</td>
                  <td style={{ fontFamily: 'var(--font-mono)' }}>${r.targetTx.estimatedValueUsd.toLocaleString()}</td>
                  <td style={{ fontFamily: 'var(--font-mono)', color: 'var(--color-success)' }}>
                    ${(r.actualProfit || 0).toFixed(2)}
                  </td>
                  <td style={{ fontFamily: 'var(--font-mono)', color: 'var(--color-warning)' }}>
                    ${(r.actualGasCost || 0).toFixed(2)}
                  </td>
                  <td style={{
                    fontFamily: 'var(--font-mono)', fontWeight: 600,
                    color: (r.actualProfit || 0) > (r.actualGasCost || 0) ? 'var(--color-success)' : 'var(--color-danger)',
                  }}>
                    ${((r.actualProfit || 0) - (r.actualGasCost || 0)).toFixed(2)}
                  </td>
                  <td>
                    <span className={`badge ${r.success ? 'badge-success' : 'badge-danger'}`}>
                      {r.success ? '✓ Profit' : '✗ Failed'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

const labelSt: React.CSSProperties = {
  display: 'block', fontSize: 'var(--fs-xs)', color: 'var(--text-muted)',
  marginBottom: 'var(--space-2)', textTransform: 'uppercase', letterSpacing: '0.5px',
}
