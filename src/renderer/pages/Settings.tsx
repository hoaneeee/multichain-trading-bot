// ============================================================
// Settings Page — RPC config, security, preferences (wired to real backend)
// ============================================================

import { useState, useEffect } from 'react'
import { useChainStore } from '../stores/chain.store'
import { Tooltip } from '../components/ui/Tooltip'

const CHAIN_RPC_DEFAULTS: Record<number, { name: string; symbol: string; defaultRpc: string }> = {
  1:    { name: 'Ethereum', symbol: 'ETH',   defaultRpc: 'https://eth-mainnet.g.alchemy.com/v2/dd1CKjkXm0B3W9Kc8L9YW' },
  56:   { name: 'BSC',      symbol: 'BNB',   defaultRpc: 'https://bsc-rpc.publicnode.com' },
  137:  { name: 'Polygon',  symbol: 'MATIC', defaultRpc: 'https://polygon-bor-rpc.publicnode.com' },
  8453: { name: 'Base',     symbol: 'ETH',   defaultRpc: 'https://base-rpc.publicnode.com' },
  [-1]: { name: 'Solana',   symbol: 'SOL',   defaultRpc: 'https://solana-mainnet.g.alchemy.com/v2/9XqbGiwT6-W-D8qzx7-cY' },
}

// Testnet uses SAME chain IDs but different RPC URLs
// Backend only knows chain IDs 1, 56, 137, 8453, -1
const TESTNET_RPC: Record<number, { name: string; symbol: string; defaultRpc: string }> = {
  1:    { name: 'Sepolia (ETH Testnet)',    symbol: 'ETH',   defaultRpc: 'https://ethereum-sepolia-rpc.publicnode.com' },
  56:   { name: 'BSC Testnet',              symbol: 'tBNB',  defaultRpc: 'https://data-seed-prebsc-1-s1.binance.org:8545' },
  137:  { name: 'Amoy (Polygon Testnet)',   symbol: 'MATIC', defaultRpc: 'https://rpc-amoy.polygon.technology' },
  8453: { name: 'Base Sepolia',             symbol: 'ETH',   defaultRpc: 'https://base-sepolia-rpc.publicnode.com' },
  [-1]: { name: 'Solana Devnet',           symbol: 'SOL',   defaultRpc: 'https://api.devnet.solana.com' },
}

export default function Settings() {
  const { statuses, setRpc, fetchStatuses } = useChainStore()
  const [rpcInputs, setRpcInputs] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState<string | null>(null)
  const [autoLock, setAutoLock] = useState(() => localStorage.getItem('vq_autoLock') !== 'false')
  const [autoLockMin, setAutoLockMin] = useState(() => Number(localStorage.getItem('vq_autoLockMin')) || 5)
  const [testnetMode, setTestnetMode] = useState(() => localStorage.getItem('vq_testnetMode') === 'true')
  const [notifications, setNotifications] = useState(() => localStorage.getItem('vq_notifications') !== 'false')
  const [switching, setSwitching] = useState(false)

  useEffect(() => { localStorage.setItem('vq_autoLock', String(autoLock)) }, [autoLock])
  useEffect(() => { localStorage.setItem('vq_autoLockMin', String(autoLockMin)) }, [autoLockMin])
  useEffect(() => { localStorage.setItem('vq_testnetMode', String(testnetMode)) }, [testnetMode])
  useEffect(() => { localStorage.setItem('vq_notifications', String(notifications)) }, [notifications])

  useEffect(() => {
    fetchStatuses().then(() => {
      // Sync initial RPC inputs from current status
      const { statuses } = useChainStore.getState()
      const newInputs: Record<string, string> = {}
      statuses.forEach((s: any) => {
        if (s.rpcUrl) newInputs[s.chainId.toString()] = s.rpcUrl
      })
      setRpcInputs(prev => ({ ...prev, ...newInputs }))
    })
  }, [])

  const handleSaveRpc = async (chainId: number) => {
    const url = rpcInputs[chainId.toString()]
    if (!url || !url.trim().startsWith('http')) {
      alert('Please enter a valid RPC URL starting with http:// or https://')
      return
    }

    setSaving(chainId.toString())
    const result = await setRpc(chainId, url.trim())
    setSaving(null)
    if (result) {
      alert(`✅ RPC updated successfully for chain ${chainId}`)
    } else {
      alert(`❌ Failed to connect with this RPC. Check URL and try again.`)
    }
  }

  // Toggle testnet mode — switch RPC URLs on the SAME chain IDs
  const handleTestnetToggle = async () => {
    const newMode = !testnetMode
    setTestnetMode(newMode)
    setSwitching(true)

    const rpcs = newMode ? TESTNET_RPC : CHAIN_RPC_DEFAULTS
    for (const [chainId, config] of Object.entries(rpcs)) {
      try {
        await setRpc(Number(chainId), config.defaultRpc)
      } catch (err) {
        console.warn(`Failed to switch chain ${chainId}:`, err)
      }
    }

    await fetchStatuses()
    setSwitching(false)
  }

  const activeRpcs = testnetMode ? TESTNET_RPC : CHAIN_RPC_DEFAULTS

  return (
    <div className="animate-fade-in">
      <div className="page-header">
        <div>
          <h1>Settings</h1>
          <p className="page-subtitle">RPC endpoints, security & preferences</p>
        </div>
        {testnetMode && (
          <span className="badge badge-warning" style={{ fontSize: '12px' }}>⚠️ TESTNET MODE</span>
        )}
      </div>

      {/* RPC Endpoints */}
      <div className="glass-card" style={{ marginBottom: '20px' }}>
        <h3 style={{ marginBottom: '16px' }}><Tooltip text="Custom RPC endpoints for each blockchain. Use your own Alchemy/Infura/QuickNode URL for faster and more reliable connections. Free public RPCs may rate-limit under heavy bot activity.">🌐 RPC Endpoints {testnetMode ? '(Testnet)' : '(Mainnet)'}</Tooltip></h3>
        <p style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', marginBottom: '16px' }}>
          {testnetMode
            ? '🧪 Testnet mode active. Using free testnet RPCs — no real funds at risk.'
            : 'Pre-configured with free public RPCs. Paste your own for better performance.'
          }
        </p>
        {Object.entries(activeRpcs).map(([chainId, config]) => {
          const status = statuses.find(s => s.chainId === Number(chainId))
          const connected = status?.status === 'connected'
          return (
            <div key={chainId} style={{ marginBottom: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--text-primary)' }}>
                    {config.name} ({config.symbol})
                  </span>
                  <div style={{
                    width: 6, height: 6, borderRadius: '50%',
                    background: connected ? 'var(--color-success)' : 'var(--color-danger)',
                  }} />
                  {status?.latency != null && (
                    <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{status.latency}ms</span>
                  )}
                </div>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <input
                  className="input-field"
                  placeholder={config.defaultRpc}
                  value={rpcInputs[chainId] || ''}
                  onChange={e => setRpcInputs(prev => ({ ...prev, [chainId]: e.target.value }))}
                  style={{ flex: 1, fontSize: 'var(--fs-xs)', fontFamily: 'var(--font-mono)' }}
                />
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={() => handleSaveRpc(Number(chainId))}
                  disabled={saving === chainId}
                >
                  {saving === chainId ? '⏳' : '💾 Save'}
                </button>
              </div>
            </div>
          )
        })}
      </div>

      <div className="grid-2" style={{ marginBottom: '20px' }}>
        {/* Security */}
        <div className="glass-card">
          <h3 style={{ marginBottom: '16px' }}>🔐 Security</h3>

          <div className="toggle-wrapper" style={{ marginBottom: '14px' }}>
            <div className={`toggle ${autoLock ? 'active' : ''}`} onClick={() => setAutoLock(!autoLock)}>
              <div className="toggle-knob" />
            </div>
            <Tooltip text="Automatically lock your wallet after a period of inactivity. When locked, private keys are wiped from memory and bots cannot execute trades until you re-enter your password."><span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-secondary)' }}>Auto-Lock Wallet</span></Tooltip>
          </div>

          {autoLock && (
            <div className="slider-container" style={{ marginBottom: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-sm)', color: 'var(--text-secondary)' }}>
                <Tooltip text="How many minutes of inactivity before the wallet automatically locks. Lower values are more secure but require re-entering your password more often."><span>Lock After</span></Tooltip>
                <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--accent-primary)' }}>{autoLockMin} min</span>
              </div>
              <input type="range" className="slider-track" min="1" max="60" step="1"
                value={autoLockMin} onChange={e => setAutoLockMin(Number(e.target.value))} />
            </div>
          )}
        </div>

        {/* Preferences */}
        <div className="glass-card">
          <h3 style={{ marginBottom: '16px' }}>⚙️ Preferences</h3>

          <div className="toggle-wrapper" style={{ marginBottom: '14px' }}>
            <div className={`toggle ${testnetMode ? 'active' : ''}`} onClick={handleTestnetToggle} style={switching ? { opacity: 0.5, pointerEvents: 'none' } : {}}>
              <div className="toggle-knob" />
            </div>
            <div>
              <Tooltip text="When enabled, the app will use testnet RPC endpoints (Sepolia, BSC Testnet, Amoy, Devnet) instead of mainnet. Recommended for testing strategies without risking real funds."><span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-secondary)' }}>Testnet Mode</span></Tooltip>
              {switching && <span style={{ fontSize: '10px', color: 'var(--color-warning)', marginLeft: '8px' }}>Switching...</span>}
            </div>
          </div>

          <div className="toggle-wrapper" style={{ marginBottom: '14px' }}>
            <div className={`toggle ${notifications ? 'active' : ''}`} onClick={() => setNotifications(!notifications)}>
              <div className="toggle-knob" />
            </div>
            <Tooltip text="Enable desktop notifications for important events: new pools detected, trades executed, TP/SL triggered, arbitrage opportunities found."><span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text-secondary)' }}>Notifications</span></Tooltip>
          </div>
        </div>
      </div>

      {/* About */}
      <div className="glass-card" style={{ padding: '16px 20px' }}>
        <h4 style={{ marginBottom: '8px' }}>About VQuant</h4>
        <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
          <p>Version: 1.0.0-alpha</p>
          <p>Runtime: Electron + React + TypeScript</p>
          <p>Supported Chains: Ethereum, BSC, Polygon, Base, Solana</p>
        </div>
      </div>
    </div>
  )
}
