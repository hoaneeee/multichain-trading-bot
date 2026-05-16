// ============================================================
// Sniper Page — Full UI with Buy/Sell/Safety tabs + Activity Log
// ============================================================

import { useState, useEffect } from 'react'
import { useSniperStore } from '../stores/sniper.store'
import { useChainStore } from '../stores/chain.store'
import { Tooltip } from '../components/ui/Tooltip'

interface ActivityEntry {
  id: string; timestamp: number
  type: 'detected' | 'bought' | 'skipped' | 'sold' | 'rug_alert' | 'whale_alert' | 'scan_cycle'
  tokenSymbol: string; tokenMint: string; message: string
}

const dexOptions = [
  { value: 'uniswap-v2', label: 'Uniswap V2', chain: 'ETH', chainId: 1 },
  { value: 'uniswap-v3', label: 'Uniswap V3', chain: 'ETH', chainId: 1 },
  { value: 'sushiswap-eth', label: 'SushiSwap', chain: 'ETH', chainId: 1 },
  { value: 'pancakeswap', label: 'PancakeSwap', chain: 'BSC', chainId: 56 },
  { value: 'biswap', label: 'BiSwap', chain: 'BSC', chainId: 56 },
  { value: 'quickswap', label: 'QuickSwap', chain: 'Polygon', chainId: 137 },
  { value: 'sushiswap-polygon', label: 'SushiSwap', chain: 'Polygon', chainId: 137 },
  { value: 'aerodrome', label: 'Aerodrome', chain: 'Base', chainId: 8453 },
  { value: 'baseswap', label: 'BaseSwap', chain: 'Base', chainId: 8453 },
  { value: 'uniswap-base', label: 'Uniswap (Base)', chain: 'Base', chainId: 8453 },
  { value: 'raydium', label: 'Raydium', chain: 'Solana', chainId: -1 },
]

export default function Sniper() {
  const {
    config, status, detectedPools, history, isLoading, error,
    start, stop, fetchStatus, fetchConfig, fetchHistory, updateConfig, subscribeEvents,
  } = useSniperStore()

  const { statuses } = useChainStore()

  // ── Tab state ──
  const [activeTab, setActiveTab] = useState<'buy' | 'sell' | 'safety'>('buy')

  // ── Local UI state mirrors config ──
  const [selectedDex, setSelectedDex] = useState(config.dex)
  const [buyAmount, setBuyAmount] = useState(config.buyAmount)
  const [slippage, setSlippage] = useState(config.slippageTolerance)
  const [gasPriority, setGasPriority] = useState<'standard' | 'fast' | 'aggressive'>(config.gasPriority)
  const [priorityFee, setPriorityFee] = useState((config as any).priorityFee || 0.001)
  const [autoSellTarget, setAutoSellTarget] = useState(config.autoSellTarget || 2)
  const [stopLoss, setStopLoss] = useState(config.stopLoss || 50)
  const [sellSlippage, setSellSlippage] = useState((config as any).sellSlippage || 40)
  const [sellTimeout, setSellTimeout] = useState((config as any).sellTimeout || 1000)
  const [trailingStopLoss, setTrailingStopLoss] = useState((config as any).trailingStopLoss || false)
  const [honeypotCheck, setHoneypotCheck] = useState(config.honeypotCheck)
  const [autoExecute, setAutoExecute] = useState(config.autoExecute)
  const [sniperMode, setSniperMode] = useState<'safe' | 'fast'>('safe')

  // ── Safety toggles ──
  const [mintAuthorityRenounced, setMintAuthorityRenounced] = useState((config as any).mintAuthorityRenounced ?? true)
  const [freezeAuthorityRenounced, setFreezeAuthorityRenounced] = useState((config as any).freezeAuthorityRenounced ?? true)
  const [lpBurnedRequired, setLpBurnedRequired] = useState((config as any).lpBurnedRequired ?? false)
  const [immutableMetadata, setImmutableMetadata] = useState((config as any).immutableMetadata ?? false)
  const [socialsRequired, setSocialsRequired] = useState((config as any).socialsRequired ?? false)
  const [onlyPumpfunGraduated, setOnlyPumpfunGraduated] = useState((config as any).onlyPumpfunGraduated ?? false)
  const [top10HoldersMax, setTop10HoldersMax] = useState((config as any).top10HoldersMax ?? 100)
  const [bundledMax, setBundledMax] = useState((config as any).bundledMax ?? 100)
  const [maxSameBlockBuys, setMaxSameBlockBuys] = useState((config as any).maxSameBlockBuys ?? 100)
  const [safetyCheckPeriod, setSafetyCheckPeriod] = useState((config as any).safetyCheckPeriod ?? 10)
  const [checkPoolSize, setCheckPoolSize] = useState((config as any).checkPoolSize ?? false)
  const [minPoolLiquidity, setMinPoolLiquidity] = useState((config as any).minPoolLiquidity ?? 5000)

  const [activityLog, setActivityLog] = useState<ActivityEntry[]>([])

  // Fetch initial state + subscribe to live events
  useEffect(() => {
    fetchConfig().catch(() => {})
    fetchStatus().catch(() => {})
    fetchHistory().catch(() => {})
    let unsubscribe: (() => void) | undefined
    try { unsubscribe = subscribeEvents() } catch {}

    const api = (window as any).api
    let removeLogListener: (() => void) | undefined
    if (api?.on) {
      const handler = (_e: any, entry: ActivityEntry) => {
        setActivityLog(prev => [entry, ...prev].slice(0, 200))
      }
      api.on('solana-sniper:activity-log', handler)
      removeLogListener = () => api?.removeListener?.('solana-sniper:activity-log', handler)
    }

    const interval = setInterval(() => fetchStatus().catch(() => {}), 5000)
    return () => { if (typeof unsubscribe === 'function') unsubscribe(); clearInterval(interval); removeLogListener?.() }
  }, [])

  // Sync local state when config updates from backend
  useEffect(() => {
    setSelectedDex(config.dex)
    setBuyAmount(config.buyAmount)
    const slippageValue = config.slippageTolerance > 50 ? config.slippageTolerance / 100 : config.slippageTolerance
    setSlippage(slippageValue)
    setGasPriority(config.gasPriority)
    setPriorityFee((config as any).priorityFee || 0.001)
    setAutoSellTarget(config.autoSellTarget || 2)
    setStopLoss(config.stopLoss || 50)
    setSellSlippage((config as any).sellSlippage || 40)
    setSellTimeout((config as any).sellTimeout || 1000)
    setTrailingStopLoss((config as any).trailingStopLoss || false)
    setHoneypotCheck(config.honeypotCheck)
    setAutoExecute(config.autoExecute)
    // Safety
    setMintAuthorityRenounced((config as any).mintAuthorityRenounced ?? true)
    setFreezeAuthorityRenounced((config as any).freezeAuthorityRenounced ?? true)
    setLpBurnedRequired((config as any).lpBurnedRequired ?? false)
    setImmutableMetadata((config as any).immutableMetadata ?? false)
    setSocialsRequired((config as any).socialsRequired ?? false)
    setOnlyPumpfunGraduated((config as any).onlyPumpfunGraduated ?? false)
    setTop10HoldersMax((config as any).top10HoldersMax ?? 100)
    setBundledMax((config as any).bundledMax ?? 100)
    setMaxSameBlockBuys((config as any).maxSameBlockBuys ?? 100)
    setSafetyCheckPeriod((config as any).safetyCheckPeriod ?? 10)
    setCheckPoolSize((config as any).checkPoolSize ?? false)
    setMinPoolLiquidity((config as any).minPoolLiquidity ?? 5000)
  }, [config])

  const getChainIdForDex = (dex: string): number => {
    return dexOptions.find(d => d.value === dex)?.chainId || 56
  }

  const handleToggle = async () => {
    if (status.isRunning) {
      await stop()
    } else {
      const chainId = getChainIdForDex(selectedDex)
      const chainStatus = chainId === -1
        ? statuses.find(s => s.name === 'Solana' || s.chainId === -1)
        : statuses.find(s => s.chainId === chainId)
      if (!chainStatus || chainStatus.status !== 'connected') {
        const chainName = dexOptions.find(d => d.value === selectedDex)?.chain || `Chain ${chainId}`
        alert(`${chainName} not connected. Please go to Settings → RPC and connect.`)
        return
      }
      await start({
        chainId, dex: selectedDex, buyAmount, slippageTolerance: slippage,
        gasPriority, priorityFee, autoSellTarget, stopLoss,
        sellSlippage, sellTimeout, trailingStopLoss,
        honeypotCheck, autoExecute, sniperMode,
        mintAuthorityRenounced, freezeAuthorityRenounced, lpBurnedRequired,
        immutableMetadata, socialsRequired, onlyPumpfunGraduated,
        top10HoldersMax, bundledMax, maxSameBlockBuys, safetyCheckPeriod,
        checkPoolSize, minPoolLiquidity,
      } as any)
    }
  }

  const handleConfigChange = (partial: Record<string, any>) => {
    updateConfig(partial)
  }

  const formatUptime = (seconds: number): string => {
    if (seconds < 60) return `${seconds}s`
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
    return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
  }

  const formatTime = (ts: number): string => {
    const d = new Date(ts)
    return d.toLocaleTimeString('en-US', { hour12: false })
  }

  // ── Toggle component ──
  const Toggle = ({ value, onChange, label, desc }: { value: boolean; onChange: (v: boolean) => void; label: string; desc?: string }) => (
    <div className="toggle-wrapper" style={{ marginBottom: '6px' }}>
      <div className={`toggle ${value ? 'active' : ''}`}
        onClick={() => onChange(!value)}>
        <div className="toggle-knob" />
      </div>
      <div>
        <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 500 }}>{label}</div>
        {desc && <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{desc}</div>}
      </div>
    </div>
  )

  // ── Number input with < > buttons ──
  const NumInput = ({ value, onChange, label, step = 1, min = 0, max = 999999, suffix = '' }: {
    value: number; onChange: (v: number) => void; label: string; step?: number; min?: number; max?: number; suffix?: string
  }) => (
    <div style={{ marginBottom: '8px' }}>
      <label style={labelSt}>{label}</label>
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
        <button className="btn btn-ghost btn-sm" onClick={() => onChange(Math.max(min, value - step))}
          style={{ padding: '2px 8px', fontSize: '14px' }}>‹</button>
        <div style={{
          flex: 1, textAlign: 'center', padding: '6px 10px', fontSize: '14px', fontWeight: 600,
          background: 'var(--bg-tertiary)', borderRadius: '6px', color: 'var(--text-primary)',
          fontFamily: 'var(--font-mono)',
        }}>
          {suffix === '%' ? `${value}%` : suffix === 's' ? `${value.toLocaleString()} seconds` : value}
        </div>
        <button className="btn btn-ghost btn-sm" onClick={() => onChange(Math.min(max, value + step))}
          style={{ padding: '2px 8px', fontSize: '14px' }}>›</button>
      </div>
    </div>
  )

  const isSolana = selectedDex === 'raydium'

  return (
    <div className="animate-fade-in">
      {/* Header */}
      <div className="page-header">
        <div>
          <h1>Coin Sniper</h1>
          <div className="page-subtitle">Auto-detect new liquidity pools & execute buy orders</div>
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
          {isLoading ? '⏳ ...' : status.isRunning ? 'Stop Sniper' : 'Start Sniper'}
        </button>
      </div>

      {/* Error */}
      {error && (
        <div style={{
          padding: '10px 16px', marginBottom: '16px',
          background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)',
          borderRadius: '8px', color: '#f87171', fontSize: '13px',
        }}>
          ⚠️ {error}
        </div>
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
            <strong>Auto Execute is OFF</strong> — The sniper will detect pools but will NOT automatically buy. Enable "Auto Execute" in Buy tab to enable real trading.
          </div>
        </div>
      )}

      {isSolana && (
        <div style={{
          padding: '10px 16px', marginBottom: '16px',
          background: 'rgba(59,130,246,0.1)', border: '1px solid rgba(59,130,246,0.4)',
          borderRadius: '8px', color: '#60a5fa', fontSize: '13px',
          display: 'flex', alignItems: 'center', gap: '8px',
        }}>
          <span style={{ fontSize: '18px' }}>ℹ️</span>
          <div>
            <strong>Pump.fun Note</strong> — Tokens on the bonding curve cannot be routed via Jupiter. The bot will detect them but wait until they graduate to Raydium before buying.
          </div>
        </div>
      )}

      <div className="grid-3" style={{ gridTemplateColumns: '1fr 1fr 1.5fr', marginBottom: 'var(--space-6)' }}>
        {/* Config Panel with Tabs */}
        <div className="glass-card" style={{ gridColumn: 'span 2' }}>
          {/* DEX Selector + Mode (always visible) */}
          <div className="grid-2" style={{ gap: 'var(--space-4)', marginBottom: 'var(--space-4)' }}>
            <div>
              <Tooltip text="Select which DEX to monitor for new liquidity pools."><label style={labelSt}>Target DEX ⓘ</label></Tooltip>
              <select
                value={selectedDex}
                onChange={e => { setSelectedDex(e.target.value); handleConfigChange({ dex: e.target.value, chainId: getChainIdForDex(e.target.value) }) }}
                className="input-field" style={{ cursor: 'pointer' }} disabled={status.isRunning}
              >
                {dexOptions.map(dex => (
                  <option key={dex.value} value={dex.value}>{dex.label} ({dex.chain})</option>
                ))}
              </select>
            </div>
            <div>
              <Tooltip text="Safe Mode: Stricter checks. Fast Mode: Faster execution."><label style={labelSt}>Sniper Mode ⓘ</label></Tooltip>
              <div style={{ display: 'flex', gap: '4px' }}>
                <button onClick={() => setSniperMode('safe')}
                  className={`btn btn-sm ${sniperMode === 'safe' ? 'btn-success' : 'btn-ghost'}`}
                  style={{ flex: 1 }}>✅ Safe</button>
                <button onClick={() => setSniperMode('fast')}
                  className={`btn btn-sm ${sniperMode === 'fast' ? 'btn-warning' : 'btn-ghost'}`}
                  style={{ flex: 1 }}>⚡ Fast</button>
              </div>
            </div>
          </div>

          {/* Tab Headers */}
          <div style={{
            display: 'flex', gap: '2px', marginBottom: 'var(--space-4)',
            background: 'var(--bg-tertiary)', borderRadius: '8px', padding: '3px',
          }}>
            {(['buy', 'sell', 'safety'] as const).map(tab => (
              <button key={tab} onClick={() => setActiveTab(tab)}
                style={{
                  flex: 1, padding: '8px 12px', borderRadius: '6px', border: 'none',
                  background: activeTab === tab ? 'var(--accent-primary)' : 'transparent',
                  color: activeTab === tab ? 'white' : 'var(--text-muted)',
                  fontWeight: 600, fontSize: '12px', cursor: 'pointer',
                  textTransform: 'uppercase', letterSpacing: '0.5px',
                  transition: 'all 0.2s ease',
                }}>
                {tab === 'buy' ? '💰 Buy' : tab === 'sell' ? '💸 Sell' : '🛡️ Safety'}
              </button>
            ))}
          </div>

          {/* ══════════ BUY TAB ══════════ */}
          {activeTab === 'buy' && (
            <div className="grid-2" style={{ gap: 'var(--space-4)' }}>
              <div>
                <Tooltip text="Amount in native token to invest per snipe. Start small!"><label style={labelSt}>Amount ⓘ</label></Tooltip>
                <input type="number" value={buyAmount}
                  onChange={e => { setBuyAmount(e.target.value); handleConfigChange({ buyAmount: e.target.value }) }}
                  className="input-field" step="0.01" min="0" placeholder={isSolana ? '0.05 SOL' : '0.05'}
                  disabled={status.isRunning} />
              </div>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 'var(--space-2)' }}>
                  <Tooltip text="Maximum price deviation during swap. 15-25% for new tokens."><label style={labelSt}>Slippage ⓘ</label></Tooltip>
                  <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--accent-primary)', fontWeight: 600 }}>{slippage}%</span>
                </div>
                <input type="range" min="1" max="50" value={slippage}
                  onChange={e => { setSlippage(Number(e.target.value)); handleConfigChange({ slippageTolerance: Number(e.target.value) }) }}
                  className="slider-track" />
              </div>
              {isSolana && (
                <div>
                  <Tooltip text="Jito priority fee in SOL. Higher = faster execution. 0.001-0.01 recommended."><label style={labelSt}>Priority Fee (SOL) ⓘ</label></Tooltip>
                  <input type="number" value={priorityFee}
                    onChange={e => { setPriorityFee(Number(e.target.value)); handleConfigChange({ priorityFee: Number(e.target.value) }) }}
                    className="input-field" step="0.0001" min="0" placeholder="0.001"
                    disabled={status.isRunning} />
                </div>
              )}
              {!isSolana && (
                <div>
                  <Tooltip text="Gas fee priority. Aggressive = best for sniping."><label style={labelSt}>Gas Priority ⓘ</label></Tooltip>
                  <div style={{ display: 'flex', gap: '4px' }}>
                    {(['standard', 'fast', 'aggressive'] as const).map(p => (
                      <button key={p} onClick={() => { setGasPriority(p); handleConfigChange({ gasPriority: p }) }}
                        className={`btn btn-sm ${gasPriority === p ? 'btn-primary' : 'btn-ghost'}`}
                        style={{ flex: 1, textTransform: 'capitalize' }}>{p}</button>
                    ))}
                  </div>
                </div>
              )}
              <div style={{ gridColumn: 'span 2' }}>
                <div style={{ display: 'flex', gap: 'var(--space-8)', flexWrap: 'wrap' }}>
                  <Toggle value={honeypotCheck} onChange={v => { setHoneypotCheck(v); handleConfigChange({ honeypotCheck: v }) }}
                    label="Honeypot Check ⓘ" desc="Simulate buy/sell before commit" />
                  <Toggle value={autoExecute} onChange={v => { setAutoExecute(v); handleConfigChange({ autoExecute: v }) }}
                    label="Auto Execute" desc="Auto-buy when pool detected" />
                </div>
              </div>
            </div>
          )}

          {/* ══════════ SELL TAB ══════════ */}
          {activeTab === 'sell' && (
            <div className="grid-2" style={{ gap: 'var(--space-4)' }}>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 'var(--space-2)' }}>
                  <Tooltip text="Auto-sell when token reaches this profit target. Enter any %."><label style={labelSt}>Take Profit ⓘ</label></Tooltip>
                  <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--color-success)', fontWeight: 600 }}>{Math.round(autoSellTarget * 100 - 100)}%</span>
                </div>
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                  <input type="number" value={Math.round(autoSellTarget * 100 - 100)}
                    onChange={e => {
                      const pct = Math.max(1, Math.min(10000, Number(e.target.value) || 100))
                      const multiplier = (pct + 100) / 100
                      setAutoSellTarget(multiplier)
                      handleConfigChange({ autoSellTarget: multiplier })
                    }}
                    className="input-field" step="1" min="1" max="10000" placeholder="100"
                    style={{ width: '80px', textAlign: 'center' }} />
                  <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>%</span>
                  {[10, 20, 50, 100, 200, 500].map(pct => (
                    <button key={pct} className={`btn btn-sm ${Math.round(autoSellTarget * 100 - 100) === pct ? 'btn-success' : 'btn-ghost'}`}
                      style={{ fontSize: '10px', padding: '4px 8px', minWidth: '36px' }}
                      onClick={() => { const m = (pct + 100) / 100; setAutoSellTarget(m); handleConfigChange({ autoSellTarget: m }) }}>
                      {pct}%
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 'var(--space-2)' }}>
                  <Tooltip text="Auto-sell if token drops below this %. Protects against rug pulls."><label style={labelSt}>Stop Loss ⓘ</label></Tooltip>
                  <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--color-danger)', fontWeight: 600 }}>-{stopLoss}%</span>
                </div>
                <input type="range" min="10" max="90" value={stopLoss}
                  onChange={e => { setStopLoss(Number(e.target.value)); handleConfigChange({ stopLoss: Number(e.target.value) }) }}
                  className="slider-track" />
              </div>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 'var(--space-2)' }}>
                  <Tooltip text="Slippage tolerance when selling. Higher = more likely to sell quickly."><label style={labelSt}>Sell Slippage ⓘ</label></Tooltip>
                  <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--accent-primary)', fontWeight: 600 }}>{sellSlippage}%</span>
                </div>
                <input type="range" min="5" max="80" value={sellSlippage}
                  onChange={e => { setSellSlippage(Number(e.target.value)); handleConfigChange({ sellSlippage: Number(e.target.value) }) }}
                  className="slider-track" />
              </div>
              <NumInput value={sellTimeout} onChange={v => { setSellTimeout(v); handleConfigChange({ sellTimeout: v }) }}
                label="Timeout ⓘ" step={100} min={100} max={10000} suffix="s" />
              {isSolana && (
                <div>
                  <Tooltip text="Jito priority fee for sell transactions."><label style={labelSt}>Sell Priority Fee (SOL) ⓘ</label></Tooltip>
                  <input type="number" value={priorityFee}
                    onChange={e => { setPriorityFee(Number(e.target.value)); handleConfigChange({ priorityFee: Number(e.target.value) }) }}
                    className="input-field" step="0.0001" min="0" placeholder="0.001" />
                </div>
              )}
              <div style={{ gridColumn: 'span 2' }}>
                <Toggle value={trailingStopLoss} onChange={v => { setTrailingStopLoss(v); handleConfigChange({ trailingStopLoss: v }) }}
                  label="Trailing Stop Loss ⓘ" desc="Move stop loss up as price increases" />
              </div>
            </div>
          )}

          {/* ══════════ SAFETY TAB ══════════ */}
          {activeTab === 'safety' && (
            <div>
              {/* Number-based safety controls */}
              <div className="grid-2" style={{ gap: 'var(--space-3)', marginBottom: 'var(--space-4)' }}>
                <NumInput value={top10HoldersMax} onChange={v => { setTop10HoldersMax(v); handleConfigChange({ top10HoldersMax: v }) }}
                  label="Top 10 Holders Max ⓘ" step={5} min={5} max={100} suffix="%" />
                <NumInput value={bundledMax} onChange={v => { setBundledMax(v); handleConfigChange({ bundledMax: v }) }}
                  label="Bundled Max ⓘ" step={5} min={5} max={100} suffix="%" />
                <NumInput value={maxSameBlockBuys} onChange={v => { setMaxSameBlockBuys(v); handleConfigChange({ maxSameBlockBuys: v }) }}
                  label="Max Same Block Buys ⓘ" step={10} min={1} max={500} />
                <NumInput value={safetyCheckPeriod} onChange={v => { setSafetyCheckPeriod(v); handleConfigChange({ safetyCheckPeriod: v }) }}
                  label="Safety Check Period ⓘ" step={5} min={0} max={120} suffix="s" />
              </div>

              {/* Toggle-based safety controls */}
              <div style={{
                display: 'grid', gridTemplateColumns: '1fr 1fr',
                gap: '4px 16px',
              }}>
                <Toggle value={onlyPumpfunGraduated} onChange={v => { setOnlyPumpfunGraduated(v); handleConfigChange({ onlyPumpfunGraduated: v }) }}
                  label="Only graduated from Pump.fun ⓘ" />
                <Toggle value={socialsRequired} onChange={v => { setSocialsRequired(v); handleConfigChange({ socialsRequired: v }) }}
                  label="Socials added ⓘ" />
                <Toggle value={lpBurnedRequired} onChange={v => { setLpBurnedRequired(v); handleConfigChange({ lpBurnedRequired: v }) }}
                  label="Liquidity burnt ⓘ" />
                <Toggle value={immutableMetadata} onChange={v => { setImmutableMetadata(v); handleConfigChange({ immutableMetadata: v }) }}
                  label="Immutable metadata ⓘ" />
                <Toggle value={mintAuthorityRenounced} onChange={v => { setMintAuthorityRenounced(v); handleConfigChange({ mintAuthorityRenounced: v }) }}
                  label="Mint authority renounced ⓘ" />
                <Toggle value={freezeAuthorityRenounced} onChange={v => { setFreezeAuthorityRenounced(v); handleConfigChange({ freezeAuthorityRenounced: v }) }}
                  label="Freeze authority renounced ⓘ" />
                <Toggle value={checkPoolSize} onChange={v => { setCheckPoolSize(v); handleConfigChange({ checkPoolSize: v }) }}
                  label="Check pool size ⓘ" />
              </div>

              {checkPoolSize && (
                <div style={{ marginTop: 'var(--space-3)' }}>
                  <Tooltip text="Minimum pool liquidity in USD to consider for sniping."><label style={labelSt}>Min Pool Liquidity (USD) ⓘ</label></Tooltip>
                  <input type="number" value={minPoolLiquidity}
                    onChange={e => { setMinPoolLiquidity(Number(e.target.value)); handleConfigChange({ minPoolLiquidity: Number(e.target.value) }) }}
                    className="input-field" step="1000" min="0" placeholder="5000" />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Live Stats */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          <div className="glass-card stat-card">
            <div className="stat-label">Status</div>
            <span className={`badge ${status.isRunning ? 'badge-success' : 'badge-danger'}`}>
              <span className="badge-dot" />
              {status.isRunning ? 'Active' : 'Inactive'}
            </span>
            {status.isRunning && (
              <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginTop: '4px' }}>
                Uptime: {formatUptime(status.uptime)}
              </div>
            )}
          </div>
          <div className="glass-card stat-card">
            <div className="stat-label">Pools Detected</div>
            <div className="stat-value">{status.poolsDetected}</div>
            {(status as any).poolsScanned > 0 && (
              <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{(status as any).poolsScanned} scanned</div>
            )}
          </div>
          <div className="glass-card stat-card">
            <div className="stat-label">Snipes Executed</div>
            <div className="stat-value">{status.snipesExecuted}</div>
            <div className="stat-change positive">{status.snipesSuccessful} successful</div>
          </div>
          <div className="glass-card stat-card">
            <div className="stat-label">Total P&L</div>
            <div className={`stat-value ${status.totalPnl >= 0 ? 'text-profit' : 'text-loss'}`}>
              {status.totalPnl >= 0 ? '+' : ''}${status.totalPnl.toFixed(2)}
            </div>
          </div>
        </div>
      </div>

      {/* ══════════ LIVE POOL FEED ══════════ */}
      <div className="glass-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-4)' }}>
          <h4>Detected Pools</h4>
          {status.isRunning && (
            <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--color-success)', display: 'flex', alignItems: 'center', gap: '4px' }}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--color-success)', animation: 'pulse 1.5s infinite' }} />
              Scanning...
            </span>
          )}
        </div>

        {detectedPools.length === 0 && !status.isRunning ? (
          <div style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
            <div style={{ fontSize: '32px', marginBottom: '8px' }}>🎯</div>
            <p style={{ fontSize: '13px' }}>Start the sniper to detect new liquidity pools</p>
          </div>
        ) : detectedPools.length === 0 && status.isRunning ? (
          <div style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)' }}>
            <div style={{ fontSize: '32px', marginBottom: '8px' }}>👀</div>
            <p style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-secondary)' }}>
              Scanning for new pools on {config.dex}...
            </p>
            <p style={{ fontSize: '11px', marginTop: '6px' }}>New pools will appear here in real-time</p>
            <div style={{
              marginTop: '16px', padding: '12px', borderRadius: '8px',
              background: 'rgba(139, 92, 246, 0.08)', border: '1px solid rgba(139, 92, 246, 0.15)',
              fontSize: '11px', lineHeight: '1.8', color: 'var(--text-secondary)',
            }}>
              <div>⏱️ Uptime: <strong>{formatUptime(status.uptime)}</strong></div>
              <div>🔗 Chain: <strong>{config.chainId === 56 ? 'BSC' : config.chainId === 1 ? 'Ethereum' : config.chainId === 137 ? 'Polygon' : config.chainId === 8453 ? 'Base' : 'Solana'}</strong></div>
              <div>📡 Polling via {config.chainId === -1 ? 'Raydium + Pump.fun + DexScreener' : 'DEX Factory Contract events'}</div>
              <div>🛡️ Mode: <strong>{sniperMode === 'safe' ? 'Safe' : 'Fast'}</strong></div>
            </div>
          </div>
        ) : (
          <div style={{ maxHeight: '350px', overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Token</th>
                  <th>Pair</th>
                  <th>Liquidity</th>
                  <th>Safety</th>
                  <th>Status</th>
                  <th>Chart</th>
                </tr>
              </thead>
              <tbody>
                {detectedPools.map(pool => {
                  const isHoneypot = pool.isHoneypot
                  const sniped = history.some(h => h.poolEvent.id === pool.id && h.success)
                  const failed = history.some(h => h.poolEvent.id === pool.id && !h.success)
                  const poolStatus = isHoneypot ? 'honeypot' : sniped ? 'sniped' : failed ? 'failed' : (pool as any).skipReason ? 'skipped' : 'detected'
                  const tokenAddr = pool.token0.symbol !== 'WETH' && pool.token0.symbol !== 'WBNB' && pool.token0.symbol !== 'SOL'
                    ? pool.token0.address : pool.token1.address
                  const chainSlug = isSolana ? 'solana' : config.chainId === 56 ? 'bsc' : config.chainId === 137 ? 'polygon' : 'ethereum'

                  return (
                    <tr key={pool.id}>
                      <td style={{ fontFamily: 'var(--font-mono)' }}>{formatTime(pool.timestamp)}</td>
                      <td style={{ fontWeight: 500, color: 'var(--text-primary)' }}>
                        {pool.token0.symbol !== 'WETH' && pool.token0.symbol !== 'WBNB' && pool.token0.symbol !== 'SOL'
                          ? pool.token0.name || pool.token0.symbol : pool.token1.name || pool.token1.symbol}
                      </td>
                      <td>{pool.token0.symbol}/{pool.token1.symbol}</td>
                      <td style={{ fontFamily: 'var(--font-mono)' }}>{pool.liquidity || '—'}</td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <div style={{ width: 40, height: 4, borderRadius: 2, background: 'var(--bg-tertiary)', overflow: 'hidden' }}>
                            <div style={{
                              width: `${pool.safetyScore || 0}%`, height: '100%', borderRadius: 2,
                              background: (pool.safetyScore || 0) > 70 ? 'var(--color-success)' : (pool.safetyScore || 0) > 40 ? 'var(--color-warning)' : 'var(--color-danger)',
                            }} />
                          </div>
                          <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>{pool.safetyScore ?? '—'}</span>
                        </div>
                      </td>
                      <td>
                        <span className={`badge ${
                          poolStatus === 'sniped' ? 'badge-success' :
                          poolStatus === 'honeypot' ? 'badge-danger' :
                          poolStatus === 'failed' ? 'badge-warning' :
                          poolStatus === 'skipped' ? 'badge-warning' :
                          'badge-info'
                        }`}>
                          {poolStatus}
                        </span>
                        {(pool as any).skipReason && (
                          <div style={{ fontSize: '9px', color: 'var(--text-muted)', marginTop: '2px', maxWidth: '150px', overflow: 'hidden', textOverflow: 'ellipsis' }}>{(pool as any).skipReason}</div>
                        )}
                      </td>
                      <td>
                        {tokenAddr && tokenAddr.length > 20 && (
                          <a href={`https://dexscreener.com/${chainSlug}/${tokenAddr}`}
                            target="_blank" rel="noopener noreferrer"
                            style={{ fontSize: '10px', color: 'var(--accent-primary)', textDecoration: 'none' }}>
                            📊 DEX
                          </a>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ══════════ DECISION LOG ══════════ */}
      <div className="glass-card" style={{ marginTop: 'var(--space-4)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-4)' }}>
          <h4>📋 Decision Log</h4>
          <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
            {activityLog.length} events
          </span>
        </div>

        {activityLog.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '20px', color: 'var(--text-muted)', fontSize: '12px' }}>
            Actions and skip reasons will appear here when the sniper is running.
          </div>
        ) : (
          <div style={{ maxHeight: '300px', overflowY: 'auto' }}>
            {activityLog.map(entry => {
              const colors: Record<string, string> = {
                detected: 'var(--text-muted)', bought: 'var(--color-success)',
                skipped: 'var(--color-warning)', sold: '#60a5fa',
                rug_alert: 'var(--color-danger)', whale_alert: '#f59e0b',
                scan_cycle: 'var(--text-muted)',
              }
              const icons: Record<string, string> = {
                detected: 'ℹ️', bought: '💰', skipped: '⏭️',
                sold: '📤', rug_alert: '🚨', whale_alert: '🐋',
                scan_cycle: '🔄',
              }
              return (
                <div key={entry.id} style={{
                  padding: '6px 10px', borderBottom: '1px solid var(--bg-tertiary)',
                  display: 'flex', gap: '8px', alignItems: 'flex-start',
                  fontSize: '11px', lineHeight: '1.5',
                }}>
                  <span style={{ flexShrink: 0 }}>{icons[entry.type] || '📝'}</span>
                  <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-muted)', flexShrink: 0, fontSize: '10px', marginTop: '1px' }}>
                    {formatTime(entry.timestamp)}
                  </span>
                  <span style={{ color: colors[entry.type] || 'var(--text-secondary)', flex: 1 }}>
                    {entry.message}
                  </span>
                  {entry.tokenMint && entry.tokenMint.length > 20 && (
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: '9px', color: 'var(--text-muted)', flexShrink: 0 }}>
                      {entry.tokenMint.slice(0, 8)}...
                    </span>
                  )}
                </div>
              )
            })}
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
