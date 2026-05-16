import { useState, useEffect } from 'react'
import { useWalletStore } from '../../stores/wallet.store'
import { useChainStore } from '../../stores/chain.store'
import { WalletModal } from '../wallet/WalletModal'

const CHAINS = [
  { id: 1, name: 'Ethereum', symbol: 'ETH', color: '#627EEA' },
  { id: 56, name: 'BSC', symbol: 'BNB', color: '#F0B90B' },
  { id: 137, name: 'Polygon', symbol: 'MATIC', color: '#8247E5' },
  { id: 8453, name: 'Base', symbol: 'ETH', color: '#0052FF' },
  { id: -1, name: 'Solana', symbol: 'SOL', color: '#14F195' },
]

export default function Topbar() {
  const [showChainMenu, setShowChainMenu] = useState(false)
  const [showWalletModal, setShowWalletModal] = useState(false)

  const { activeAddress, wallets, isUnlocked, fetchWallets } = useWalletStore()
  const { statuses, selectedChainId, selectChain, fetchStatuses } = useChainStore()

  // Fetch on mount
  useEffect(() => {
    fetchStatuses()
    fetchWallets()

    // Poll chain status every 30s
    const interval = setInterval(fetchStatuses, 30000)
    return () => clearInterval(interval)
  }, [])

  const selectedChain = CHAINS.find(c => c.id === selectedChainId) || CHAINS[0]

  // Get connection status for selected chain
  const chainStatus = statuses.find(s => s.chainId === selectedChainId)
  const isConnected = chainStatus?.status === 'connected'
  const connectionText = chainStatus?.status === 'connected' ? 'Connected'
    : chainStatus?.status === 'connecting' ? 'Connecting...'
    : chainStatus?.status === 'error' ? 'Error'
    : 'Disconnected'
  const connectionColor = isConnected ? 'var(--color-success)' : 'var(--color-warning)'

  // Format address
  const shortAddress = activeAddress
    ? `${activeAddress.slice(0, 6)}...${activeAddress.slice(-4)}`
    : null

  return (
    <div className="app-topbar">
      {/* Left: Chain Selector + Status */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
        <div style={{ ...({ WebkitAppRegion: 'no-drag' } as any) }}>
          {/* Chain Selector */}
          <div style={{ position: 'relative' }}>
            <button
              onClick={() => setShowChainMenu(!showChainMenu)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '6px 14px',
                background: 'var(--glass-bg)',
                border: '1px solid var(--border-secondary)',
                borderRadius: 'var(--radius-md)',
                color: 'var(--text-primary)',
                cursor: 'pointer',
                fontSize: 'var(--fs-sm)',
                fontFamily: 'var(--font-family)',
                fontWeight: 500,
                transition: 'all 150ms ease',
              }}
            >
              <div style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: selectedChain.color,
                boxShadow: `0 0 8px ${selectedChain.color}60`,
              }} />
              {selectedChain.name}
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>

            {/* Dropdown */}
            {showChainMenu && (
              <div style={{
                position: 'absolute',
                top: 'calc(100% + 4px)',
                left: 0,
                minWidth: '200px',
                background: 'var(--bg-secondary)',
                border: '1px solid var(--border-secondary)',
                borderRadius: 'var(--radius-md)',
                padding: '4px',
                zIndex: 200,
                boxShadow: 'var(--shadow-lg)',
                backdropFilter: 'blur(20px)',
              }}>
                {CHAINS.map(chain => {
                  const status = statuses.find(s => s.chainId === chain.id)
                  const connected = status?.status === 'connected'
                  return (
                    <button
                      key={chain.id}
                      onClick={() => {
                        selectChain(chain.id)
                        setShowChainMenu(false)
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px',
                        width: '100%',
                        padding: '8px 12px',
                        background: selectedChainId === chain.id ? 'var(--accent-primary-dim)' : 'transparent',
                        border: 'none',
                        borderRadius: 'var(--radius-sm)',
                        color: 'var(--text-primary)',
                        cursor: 'pointer',
                        fontSize: 'var(--fs-sm)',
                        fontFamily: 'var(--font-family)',
                        textAlign: 'left' as const,
                        transition: 'background 150ms ease',
                      }}
                      onMouseEnter={e => {
                        if (selectedChainId !== chain.id) {
                          e.currentTarget.style.background = 'rgba(255,255,255,0.04)'
                        }
                      }}
                      onMouseLeave={e => {
                        if (selectedChainId !== chain.id) {
                          e.currentTarget.style.background = 'transparent'
                        }
                      }}
                    >
                      <div style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: chain.color,
                        boxShadow: `0 0 6px ${chain.color}60`,
                      }} />
                      <span>{chain.name}</span>
                      <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <div style={{
                          width: 5,
                          height: 5,
                          borderRadius: '50%',
                          background: connected ? 'var(--color-success)' : 'var(--text-muted)',
                        }} />
                        <span style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-xs)' }}>
                          {chain.symbol}
                        </span>
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        {/* Connection Status */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          fontSize: 'var(--fs-xs)',
          color: 'var(--text-muted)',
        }}>
          <div style={{
            width: 6,
            height: 6,
            borderRadius: '50%',
            background: connectionColor,
            boxShadow: isConnected ? '0 0 8px rgba(16,185,129,0.5)' : 'none',
          }} />
          {connectionText}
          {chainStatus?.latency != null && (
            <span style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-xs)' }}>
              ({chainStatus.latency}ms)
            </span>
          )}
        </div>
      </div>

      {/* Right: Wallet + Window Controls */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', ...({ WebkitAppRegion: 'no-drag' } as any) }}>
        {/* Wallet Badge */}
        <button
          onClick={() => setShowWalletModal(true)}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '6px 14px',
            background: shortAddress ? 'var(--glass-bg)' : 'linear-gradient(135deg, var(--accent-primary), #818cf8)',
            border: shortAddress ? '1px solid var(--border-primary)' : 'none',
            borderRadius: 'var(--radius-md)',
            fontSize: 'var(--fs-sm)',
            color: shortAddress ? 'var(--text-secondary)' : 'white',
            cursor: 'pointer',
            fontFamily: 'var(--font-family)',
            fontWeight: shortAddress ? 400 : 600,
            transition: 'all 150ms ease',
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="2" y="4" width="20" height="16" rx="2" />
            <path d="M2 10h20" />
            <path d="M16 14h2" />
          </svg>
          {shortAddress ? (
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-xs)' }}>
              {shortAddress}
            </span>
          ) : (
            <span>Connect Wallet</span>
          )}
        </button>
        {/* Copy Address Button */}
        {activeAddress && (
          <button
            title="Copy full address"
            onClick={async (e) => {
              e.stopPropagation()
              try {
                await navigator.clipboard.writeText(activeAddress)
                const el = e.currentTarget
                el.textContent = '✅'
                setTimeout(() => { el.textContent = '📋' }, 1200)
              } catch {}
            }}
            style={{
              background: 'var(--glass-bg)', border: '1px solid var(--border-primary)',
              borderRadius: '6px', padding: '4px 8px', cursor: 'pointer', fontSize: '13px',
              color: 'var(--text-muted)', transition: 'all 150ms',
            }}
          >📋</button>
        )}

        {/* Window Controls */}
        <div className="window-controls">
          <button onClick={() => (window as any).api?.minimize()} title="Minimize">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="5" y1="12" x2="19" y2="12" /></svg>
          </button>
          <button onClick={() => (window as any).api?.maximize()} title="Maximize">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="18" height="18" rx="2" /></svg>
          </button>
          <button className="btn-close" onClick={() => (window as any).api?.close()} title="Close">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
          </button>
        </div>
      </div>

      {/* Wallet Modal */}
      <WalletModal isOpen={showWalletModal} onClose={() => { setShowWalletModal(false); fetchWallets() }} />
    </div>
  )
}
