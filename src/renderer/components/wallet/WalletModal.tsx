// ============================================================
// Wallet Modal — Smart: manage if unlocked, unlock if locked, create if none
// ============================================================

import React, { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useWalletStore } from '../../stores/wallet.store'

interface WalletModalProps {
  isOpen: boolean
  onClose: () => void
}

type ModalStep = 'manage' | 'choose' | 'create' | 'import-key' | 'import-seed' | 'unlock' | 'success'

export function WalletModal({ isOpen, onClose }: WalletModalProps) {
  const {
    wallets, activeWalletId, isUnlocked,
    createWallet, unlockVault, lockVault, setActiveWallet, deleteWallet, isLoading,
  } = useWalletStore()

  const getInitialStep = (): ModalStep => {
    if (isUnlocked && wallets.length > 0) return 'manage'
    if (wallets.length > 0) return 'unlock'
    return 'choose'
  }

  const [step, setStep] = useState<ModalStep>(getInitialStep())
  const [label, setLabel] = useState('My Wallet')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [privateKey, setPrivateKey] = useState('')
  const [seedPhrase, setSeedPhrase] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const prevOpenRef = useRef(false)

  useEffect(() => {
    // Only reset step when modal OPENS (false → true), not on every state change
    if (isOpen && !prevOpenRef.current) {
      setStep(getInitialStep())
      resetForm()
    }
    prevOpenRef.current = isOpen
  }, [isOpen])

  if (!isOpen) return null

  function resetForm() {
    setLabel('My Wallet'); setPassword(''); setConfirmPassword('')
    setPrivateKey(''); setSeedPhrase(''); setError(null); setDeletingId(null)
  }

  const handleClose = () => { resetForm(); onClose() }

  const validatePassword = () => {
    if (password.length < 8) { setError('Password must be at least 8 characters'); return false }
    if (password !== confirmPassword) { setError('Passwords do not match'); return false }
    return true
  }

  const handleCreate = async () => {
    if (!validatePassword()) return
    setError(null)
    const result = await createWallet({ label, password, method: 'generate' })
    if (result.success) setStep('success')
    else setError(result.error || 'Failed to create wallet')
  }

  const handleImportKey = async () => {
    if (!validatePassword()) return
    if (!privateKey.trim()) { setError('Private key is required'); return }
    setError(null)
    const result = await createWallet({ label, password, method: 'private-key', privateKey: privateKey.trim() })
    if (result.success) setStep('success')
    else setError(result.error || 'Invalid private key')
  }

  const handleImportSeed = async () => {
    if (!validatePassword()) return
    if (!seedPhrase.trim()) { setError('Seed phrase is required'); return }
    const words = seedPhrase.trim().split(/\s+/)
    if (words.length !== 12 && words.length !== 24) { setError('Seed phrase must be 12 or 24 words'); return }
    setError(null)
    const result = await createWallet({ label, password, method: 'seed-phrase', seedPhrase: seedPhrase.trim() })
    if (result.success) setStep('success')
    else setError(result.error || 'Invalid seed phrase')
  }

  const handleUnlock = async () => {
    if (!password) { setError('Password is required'); return }
    setError(null)
    const success = await unlockVault(password)
    if (success) handleClose()
    else setError('Invalid password')
  }

  const shortAddr = (addr: string) => `${addr.slice(0, 6)}...${addr.slice(-4)}`

  return createPortal(
    <div style={overlayStyle} onClick={handleClose}>
      <div key={step} style={modalStyle} onClick={(e) => e.stopPropagation()}>
        <div style={headerStyle}>
          <h2 style={{ fontSize: '18px', fontWeight: 700, color: 'var(--text-primary)' }}>
            {step === 'manage' && '👛 Wallet Manager'}
            {step === 'choose' && '🔐 Wallet Setup'}
            {step === 'create' && '✨ Create New Wallet'}
            {step === 'import-key' && '🔑 Import Private Key'}
            {step === 'import-seed' && '📝 Import Seed Phrase'}
            {step === 'unlock' && '🔓 Unlock Wallet'}
            {step === 'success' && '✅ Wallet Created!'}
          </h2>
          <button onClick={handleClose} style={closeBtnStyle}>✕</button>
        </div>

        {error && <div style={errorStyle}>⚠️ {error}</div>}

        {/* MANAGE */}
        {step === 'manage' && (
          <div style={bodyStyle}>
            <div style={{ fontSize: '11px', textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: '8px', fontWeight: 600 }}>
              Your Wallets ({wallets.length})
            </div>
            {wallets.map(w => (
              <div key={w.id} style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '10px 14px', marginBottom: '6px',
                background: w.id === activeWalletId ? 'var(--accent-primary-dim)' : 'var(--bg-card)',
                border: `1px solid ${w.id === activeWalletId ? 'var(--accent-primary)' : 'var(--border-primary)'}`,
                borderRadius: '10px',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div style={{ width: 32, height: 32, borderRadius: '50%', background: 'linear-gradient(135deg, var(--accent-primary), #818cf8)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '14px', color: 'white', fontWeight: 700 }}>
                    {w.label.charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)' }}>
                      {w.label}
                      {w.id === activeWalletId && <span style={{ fontSize: '10px', color: 'var(--color-success)', marginLeft: '6px' }}>● ACTIVE</span>}
                    </div>
                    <div
                      style={{ fontSize: '11px', fontFamily: 'var(--font-mono)', color: 'var(--text-muted)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
                      title={`Click to copy: ${w.evmAddress}`}
                      onClick={async (e) => {
                        e.stopPropagation()
                        try {
                          await navigator.clipboard.writeText(w.evmAddress)
                          const el = e.currentTarget
                          const orig = el.textContent
                          el.textContent = '✅ Copied!'
                          el.style.color = 'var(--color-success)'
                          setTimeout(() => { el.textContent = orig || ''; el.style.color = 'var(--text-muted)' }, 1500)
                        } catch { /* clipboard access denied */ }
                      }}
                    >
                      {shortAddr(w.evmAddress)} <span style={{ fontSize: '10px', opacity: 0.6 }}>📋</span>
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  {w.id !== activeWalletId && (
                    <button onClick={() => setActiveWallet(w.id)} style={{ ...smallBtnStyle, color: 'var(--accent-primary)' }}>✓ Use</button>
                  )}
                  {deletingId === w.id ? (
                    <>
                      <button onClick={async () => {
                        setDeletingId(null)
                        await deleteWallet(w.id)
                        if (wallets.length <= 1) { resetForm(); setStep('choose') }
                      }} style={{ ...smallBtnStyle, color: 'white', background: 'var(--color-danger)', borderColor: 'var(--color-danger)' }}>Sure?</button>
                      <button onClick={() => setDeletingId(null)} style={{ ...smallBtnStyle, color: 'var(--text-muted)' }}>✕</button>
                    </>
                  ) : (
                    <button onClick={() => setDeletingId(w.id)} style={{ ...smallBtnStyle, color: 'var(--color-danger)' }} title="Delete wallet">🗑</button>
                  )}
                </div>
              </div>
            ))}
            <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
              <button style={{ ...primaryBtnStyle, flex: 1, fontSize: '12px', padding: '10px' }} onClick={() => setStep('choose')}>＋ Add Wallet</button>
              <button style={{ ...backBtnStyle, padding: '10px 16px', fontSize: '12px' }} onClick={async () => { await lockVault(); handleClose() }}>🔒 Lock</button>
            </div>
          </div>
        )}

        {/* CHOOSE */}
        {step === 'choose' && (
          <div style={bodyStyle}>
            <p style={descStyle}>Choose how to set up your wallet. Keys encrypted with AES-256-GCM.</p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
              <button style={optionBtnStyle} onClick={() => setStep('create')}>
                <span style={{ fontSize: '28px' }}>✨</span>
                <span style={{ fontSize: '13px', fontWeight: 600 }}>Create New</span>
                <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Generate with seed phrase</span>
              </button>
              <button style={optionBtnStyle} onClick={() => setStep('import-key')}>
                <span style={{ fontSize: '28px' }}>🔑</span>
                <span style={{ fontSize: '13px', fontWeight: 600 }}>Import Key</span>
                <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>From private key</span>
              </button>
              <button style={optionBtnStyle} onClick={() => setStep('import-seed')}>
                <span style={{ fontSize: '28px' }}>📝</span>
                <span style={{ fontSize: '13px', fontWeight: 600 }}>Import Seed</span>
                <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>12 or 24 words</span>
              </button>
            </div>
            {wallets.length > 0 && isUnlocked && (
              <button style={{ ...backBtnStyle, width: '100%', marginTop: '10px', textAlign: 'center' }} onClick={() => setStep('manage')}>← Back to Wallet Manager</button>
            )}
          </div>
        )}

        {/* CREATE / IMPORT FORMS */}
        {(step === 'create' || step === 'import-key' || step === 'import-seed') && (
          <div style={bodyStyle}>
            <div style={fieldGroup}>
              <label style={labelStyle}>Wallet Label</label>
              <input style={inputStyle} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="My Wallet" />
            </div>
            {step === 'import-key' && (
              <div style={fieldGroup}>
                <label style={labelStyle}>Private Key</label>
                <input style={inputStyle} type="password" value={privateKey} onChange={(e) => setPrivateKey(e.target.value)} placeholder="0x..." />
              </div>
            )}
            {step === 'import-seed' && (
              <div style={fieldGroup}>
                <label style={labelStyle}>Seed Phrase</label>
                <textarea style={{ ...inputStyle, height: '80px', resize: 'none' }} value={seedPhrase} onChange={(e) => setSeedPhrase(e.target.value)} placeholder="word1 word2 word3 ... word12" />
              </div>
            )}
            <div style={fieldGroup}>
              <label style={labelStyle}>Master Password</label>
              <input style={inputStyle} type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Min 8 characters" />
            </div>
            <div style={fieldGroup}>
              <label style={labelStyle}>Confirm Password</label>
              <input style={inputStyle} type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Re-enter password" />
            </div>
            <div style={securityNote}>🔒 AES-256-GCM · PBKDF2 100K iterations · Password never stored</div>
            <div style={btnRow}>
              <button style={backBtnStyle} onClick={() => { setStep(isUnlocked ? 'manage' : 'choose'); setError(null) }}>← Back</button>
              <button style={primaryBtnStyle} onClick={step === 'create' ? handleCreate : step === 'import-key' ? handleImportKey : handleImportSeed} disabled={isLoading}>
                {isLoading ? '⏳ Processing...' : step === 'create' ? 'Create Wallet' : 'Import Wallet'}
              </button>
            </div>
          </div>
        )}

        {/* UNLOCK */}
        {step === 'unlock' && (
          <div style={bodyStyle}>
            <p style={descStyle}>Enter your master password to unlock the wallet vault.</p>
            <div style={fieldGroup}>
              <label style={labelStyle}>Password</label>
              <input style={inputStyle} type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter master password" onKeyDown={(e) => e.key === 'Enter' && handleUnlock()} />
            </div>
            <div style={btnRow}>
              <button style={primaryBtnStyle} onClick={handleUnlock} disabled={isLoading}>
                {isLoading ? '⏳ Unlocking...' : '🔓 Unlock'}
              </button>
            </div>
          </div>
        )}

        {/* SUCCESS */}
        {step === 'success' && (
          <div style={bodyStyle}>
            <div style={{ textAlign: 'center', padding: '20px 0 24px' }}>
              <div style={{ fontSize: '48px', marginBottom: '12px' }}>🎉</div>
              <h3 style={{ color: 'var(--color-success)', marginBottom: '8px' }}>Wallet Created Successfully!</h3>
              <p style={{ color: 'var(--text-muted)', fontSize: '13px' }}>Your wallet is encrypted and stored securely.</p>
            </div>
            <button style={{ ...primaryBtnStyle, width: '100%' }} onClick={() => setStep('manage')}>View My Wallets</button>
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}

// Styles
const overlayStyle = { position: 'fixed' as const, top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(8px)', display: 'flex' as const, alignItems: 'center' as const, justifyContent: 'center' as const, zIndex: 9999, WebkitAppRegion: 'no-drag' } as React.CSSProperties
const modalStyle = { width: '480px', maxHeight: '85vh', overflowY: 'auto' as const, background: 'var(--bg-secondary)', border: '1px solid var(--border-secondary)', borderRadius: '16px', boxShadow: '0 25px 50px rgba(0,0,0,0.5)', WebkitAppRegion: 'no-drag' } as React.CSSProperties
const headerStyle: React.CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '20px 24px 0' }
const closeBtnStyle: React.CSSProperties = { background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: '18px', cursor: 'pointer', padding: '4px 8px', borderRadius: '6px' }
const bodyStyle: React.CSSProperties = { padding: '20px 24px 24px' }
const descStyle: React.CSSProperties = { color: 'var(--text-muted)', fontSize: '13px', marginBottom: '16px' }
const optionBtnStyle: React.CSSProperties = { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', padding: '16px 12px', background: 'var(--bg-card)', border: '1px solid var(--border-primary)', borderRadius: '12px', cursor: 'pointer', transition: 'all 0.2s', color: 'var(--text-primary)', textAlign: 'center' }
const fieldGroup: React.CSSProperties = { marginBottom: '14px' }
const labelStyle: React.CSSProperties = { display: 'block', fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.5px' }
const inputStyle: React.CSSProperties = { width: '100%', padding: '10px 14px', background: 'var(--bg-input)', border: '1px solid var(--border-primary)', borderRadius: '8px', color: 'var(--text-primary)', fontSize: '14px', outline: 'none', fontFamily: 'var(--font-family)' }
const securityNote: React.CSSProperties = { fontSize: '11px', color: 'var(--text-muted)', textAlign: 'center', padding: '10px', background: 'rgba(99,102,241,0.05)', borderRadius: '8px', marginBottom: '16px' }
const btnRow: React.CSSProperties = { display: 'flex', gap: '10px', justifyContent: 'flex-end' }
const backBtnStyle: React.CSSProperties = { padding: '10px 20px', background: 'transparent', border: '1px solid var(--border-secondary)', borderRadius: '8px', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '13px', fontWeight: 500 }
const primaryBtnStyle: React.CSSProperties = { padding: '10px 24px', background: 'linear-gradient(135deg, var(--accent-primary), #818cf8)', border: 'none', borderRadius: '8px', color: 'white', cursor: 'pointer', fontSize: '13px', fontWeight: 600, boxShadow: '0 0 20px rgba(99,102,241,0.3)' }
const smallBtnStyle: React.CSSProperties = { padding: '4px 10px', background: 'transparent', border: '1px solid var(--border-primary)', borderRadius: '6px', cursor: 'pointer', fontSize: '11px', fontWeight: 500 }
const errorStyle: React.CSSProperties = { margin: '12px 24px 0', padding: '8px 12px', background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '8px', color: '#f87171', fontSize: '12px' }
