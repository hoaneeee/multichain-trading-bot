// ============================================================
// Balance Display — Multi-chain balance view + SPL token list
// ============================================================

import { useEffect, useState } from 'react'
import { useWalletStore } from '../../stores/wallet.store'
import { useChainStore } from '../../stores/chain.store'

const CHAIN_INFO: Record<string, { name: string; symbol: string; color: string }> = {
  '1':    { name: 'Ethereum', symbol: 'ETH',   color: '#627EEA' },
  '56':   { name: 'BSC',      symbol: 'BNB',   color: '#F0B90B' },
  '137':  { name: 'Polygon',  symbol: 'MATIC', color: '#8247E5' },
  '8453': { name: 'Base',     symbol: 'ETH',   color: '#0052FF' },
  '-1':   { name: 'Solana',   symbol: 'SOL',   color: '#14F195' },
}

interface SPLToken {
  mint: string
  symbol: string
  amount: number
  uiAmount: string
}

export function BalanceDisplay() {
  const { balances, activeAddress, fetchBalances } = useWalletStore()
  const { statuses } = useChainStore()
  const [splTokens, setSPLTokens] = useState<SPLToken[]>([])
  const [loadingSPL, setLoadingSPL] = useState(false)

  useEffect(() => {
    if (activeAddress) {
      fetchBalances()
      fetchSPLTokens()
      const interval = setInterval(() => { fetchBalances(); fetchSPLTokens() }, 60000)
      return () => clearInterval(interval)
    }
  }, [activeAddress])

  const fetchSPLTokens = async () => {
    try {
      setLoadingSPL(true)
      const r = await (window as any).api.wallet.getSPLBalances()
      if (r.success && r.tokens) setSPLTokens(r.tokens)
    } catch {} finally {
      setLoadingSPL(false)
    }
  }

  if (!activeAddress) {
    return (
      <div className="glass-card" style={{ padding: '20px', textAlign: 'center' }}>
        <p style={{ color: 'var(--text-muted)', fontSize: '13px' }}>
          Connect a wallet to view balances
        </p>
      </div>
    )
  }

  return (
    <div>
      {/* Native token balances grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '12px' }}>
        {Object.entries(CHAIN_INFO).map(([chainId, info]) => {
          const balance = balances[chainId] || '0'
          const status = statuses.find(s => s.chainId === Number(chainId))
          const connected = status?.status === 'connected'
          const displayBalance = parseFloat(balance).toFixed(4)

          return (
            <div key={chainId} className="glass-card" style={{ padding: '16px', position: 'relative', overflow: 'hidden' }}>
              {/* Chain color accent */}
              <div style={{
                position: 'absolute', top: 0, left: 0, right: 0, height: '3px',
                background: info.color, opacity: connected ? 1 : 0.3,
              }} />

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
                <div style={{
                  width: 28, height: 28, borderRadius: '50%',
                  background: `${info.color}20`, border: `1px solid ${info.color}40`,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: '12px', fontWeight: 700, color: info.color,
                }}>
                  {info.symbol.charAt(0)}
                </div>
                <div>
                  <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)' }}>
                    {info.name}
                  </div>
                  <div style={{ fontSize: '10px', color: connected ? 'var(--color-success)' : 'var(--text-muted)' }}>
                    {connected ? '● Connected' : '○ Offline'}
                  </div>
                </div>
              </div>

              <div style={{ fontSize: '18px', fontWeight: 700, fontFamily: 'var(--font-mono)', color: 'var(--text-primary)' }}>
                {connected ? displayBalance : '—'}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                {info.symbol}
              </div>
            </div>
          )
        })}
      </div>

      {/* SPL Token Balances */}
      {splTokens.length > 0 && (
        <div className="glass-card" style={{ padding: '16px', marginTop: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
            <div style={{
              width: 8, height: 8, borderRadius: '50%', background: '#14F195',
              boxShadow: '0 0 6px rgba(20,241,149,0.5)',
            }} />
            <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)' }}>
              Solana Tokens ({splTokens.length})
            </span>
            {loadingSPL && (
              <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>Refreshing...</span>
            )}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: '8px' }}>
            {splTokens.map(t => (
              <div key={t.mint} style={{
                padding: '10px 12px', borderRadius: '8px',
                background: 'var(--bg-card)', border: '1px solid var(--border-primary)',
              }}>
                <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '2px' }}>
                  {t.symbol}
                </div>
                <div style={{ fontSize: '14px', fontFamily: 'var(--font-mono)', color: 'var(--text-secondary)' }}>
                  {t.uiAmount}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
