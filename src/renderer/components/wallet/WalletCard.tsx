// ============================================================
// Wallet Card — Active wallet with copy address + view explorer
// ============================================================

import { useState } from 'react'
import { useWalletStore } from '../../stores/wallet.store'
import { useChainStore } from '../../stores/chain.store'

const EXPLORERS: Record<number, string> = {
  1: 'https://etherscan.io/address/',
  56: 'https://bscscan.com/address/',
  137: 'https://polygonscan.com/address/',
  8453: 'https://basescan.org/address/',
  [-1]: 'https://solscan.io/account/',
}

export function WalletCard() {
  const { activeAddress, wallets, activeWalletId } = useWalletStore()
  const { selectedChainId } = useChainStore()
  const [copied, setCopied] = useState(false)

  const activeWallet = wallets.find(w => w.id === activeWalletId)

  if (!activeAddress || !activeWallet) {
    return null
  }

  const shortAddress = `${activeAddress.slice(0, 6)}...${activeAddress.slice(-4)}`
  const explorerBase = EXPLORERS[selectedChainId] || EXPLORERS[1]

  const handleCopy = async () => {
    await navigator.clipboard.writeText(activeAddress)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleExplorer = () => {
    const url = `${explorerBase}${activeAddress}`
    window.open(url, '_blank')
  }

  return (
    <div className="glass-card" style={{ padding: '16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
        {/* Avatar */}
        <div style={{
          width: 40, height: 40, borderRadius: '50%',
          background: 'linear-gradient(135deg, var(--accent-primary), #818cf8)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: '16px', color: 'white', fontWeight: 700,
        }}>
          {activeWallet.label.charAt(0).toUpperCase()}
        </div>
        <div>
          <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)' }}>
            {activeWallet.label}
          </div>
          <div style={{ fontSize: '12px', fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
            {shortAddress}
          </div>
        </div>
      </div>

      {/* Actions */}
      <div style={{ display: 'flex', gap: '6px' }}>
        <button
          onClick={async () => {
            if (window.confirm('WARNING: Never share your private key with anyone. Do you want to view it now?')) {
              const res = await useWalletStore.getState().exportPrivateKey(activeWallet.id)
              if (res.success && res.privateKey) {
                alert(`PRIVATE KEY:\n\n${res.privateKey}\n\nKeep this safe!`)
              } else {
                alert(`Failed to export: ${res.error}`)
              }
            }
          }}
          style={{
            padding: '6px 12px', borderRadius: '6px', fontSize: '11px', fontWeight: 500,
            background: 'var(--bg-card)', border: '1px solid var(--color-danger)',
            color: 'var(--color-danger)', cursor: 'pointer', transition: 'all 0.15s',
            fontFamily: 'var(--font-family)',
          }}
        >
          🔑 Export Key
        </button>
        <button
          onClick={handleCopy}
          style={{
            padding: '6px 12px', borderRadius: '6px', fontSize: '11px', fontWeight: 500,
            background: copied ? 'var(--color-success-dim)' : 'var(--bg-card)',
            border: `1px solid ${copied ? 'var(--color-success)' : 'var(--border-primary)'}`,
            color: copied ? 'var(--color-success)' : 'var(--text-secondary)',
            cursor: 'pointer', transition: 'all 0.15s',
            fontFamily: 'var(--font-family)',
          }}
        >
          {copied ? '✓ Copied' : '📋 Copy'}
        </button>
        <button
          onClick={handleExplorer}
          style={{
            padding: '6px 12px', borderRadius: '6px', fontSize: '11px', fontWeight: 500,
            background: 'var(--bg-card)', border: '1px solid var(--border-primary)',
            color: 'var(--text-secondary)', cursor: 'pointer', transition: 'all 0.15s',
            fontFamily: 'var(--font-family)',
          }}
        >
          🔗 Explorer
        </button>
      </div>
    </div>
  )
}
