// ============================================================
// Charts Page — TradingView + Price Prediction Signals
// ============================================================

import { useState, useEffect } from 'react'
import { TradingChart, type ChartDataPoint } from '../components/charts/TradingChart'
import type { Time } from 'lightweight-charts'

const PAIRS = [
  { label: 'ETH/USDC', symbol: 'ETHUSDT', base: 'ethereum' },
  { label: 'BTC/USDC', symbol: 'BTCUSDT', base: 'bitcoin' },
  { label: 'BNB/USDT', symbol: 'BNBUSDT', base: 'binancecoin' },
  { label: 'SOL/USDC', symbol: 'SOLUSDT', base: 'solana' },
  { label: 'MATIC/USDC', symbol: 'MATICUSDT', base: 'matic-network' },
  { label: 'DOGE/USDT', symbol: 'DOGEUSDT', base: 'dogecoin' },
  { label: 'AVAX/USDT', symbol: 'AVAXUSDT', base: 'avalanche' },
  { label: 'LINK/USDT', symbol: 'LINKUSDT', base: 'chainlink' },
  { label: 'UNI/USDT', symbol: 'UNIUSDT', base: 'uniswap' },
  { label: 'XRP/USDT', symbol: 'XRPUSDT', base: 'ripple' },
  { label: 'ADA/USDT', symbol: 'ADAUSDT', base: 'cardano' },
  { label: 'PEPE/USDT', symbol: 'PEPEUSDT', base: 'pepe' },
]

const TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1d']
const INDICATORS = ['SMA', 'EMA', 'RSI', 'MACD', 'Bollinger', 'Volume']

// Binance kline intervals — direct mapping
const BINANCE_INTERVALS: Record<string, string> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1h': '1h',
  '4h': '4h',
  '1d': '1d',
}

/**
 * Fetch REAL OHLC data from Binance public API (no API key needed)
 * Returns 500 candles at the exact requested interval
 * Price is consistent across all timeframes (always latest market price)
 */
async function fetchOHLCData(symbol: string, timeframe: string): Promise<ChartDataPoint[]> {
  const interval = BINANCE_INTERVALS[timeframe] || '15m'

  try {
    const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=500`
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Binance API ${res.status}`)
    const klines: any[][] = await res.json()

    // Binance kline format:
    // [0] Open time (ms), [1] Open, [2] High, [3] Low, [4] Close,
    // [5] Volume, [6] Close time, [7] Quote asset volume, ...
    if (!Array.isArray(klines) || klines.length < 5) throw new Error('Not enough data')

    return klines.map(k => ({
      time: Math.floor(k[0] / 1000) as Time,
      open: parseFloat(k[1]),
      high: parseFloat(k[2]),
      low: parseFloat(k[3]),
      close: parseFloat(k[4]),
      volume: Math.round(parseFloat(k[5])),
    }))
  } catch (err) {
    console.warn('[Charts] Binance API failed, trying CoinGecko fallback:', err)
    // Fallback to CoinGecko
    return fetchCoinGeckoFallback(symbol, timeframe)
  }
}

/** CoinGecko fallback if Binance is blocked */
async function fetchCoinGeckoFallback(symbol: string, timeframe: string): Promise<ChartDataPoint[]> {
  const coinMap: Record<string, string> = {
    ETHUSDT: 'ethereum', BTCUSDT: 'bitcoin', BNBUSDT: 'binancecoin',
    SOLUSDT: 'solana', MATICUSDT: 'matic-network',
  }
  const coinId = coinMap[symbol] || 'ethereum'
  const days = timeframe === '1m' || timeframe === '5m' || timeframe === '15m' ? 1
    : timeframe === '1h' ? 7 : timeframe === '4h' ? 30 : 180

  try {
    const url = `https://api.coingecko.com/api/v3/coins/${coinId}/ohlc?vs_currency=usd&days=${days}`
    const res = await fetch(url)
    if (!res.ok) throw new Error(`CoinGecko ${res.status}`)
    const ohlc: [number, number, number, number, number][] = await res.json()
    if (!Array.isArray(ohlc) || ohlc.length < 5) return []

    return ohlc.map(item => ({
      time: Math.floor(item[0] / 1000) as Time,
      open: item[1],
      high: item[2],
      low: item[3],
      close: item[4],
      volume: Math.round(500 + Math.random() * 5000),
    }))
  } catch {
    return []
  }
}

// Fallback demo data generator
function generateDemoData(basePrice: number, count: number = 200, intervalSec: number = 300): ChartDataPoint[] {
  const data: ChartDataPoint[] = []
  let price = basePrice
  const now = Math.floor(Date.now() / 1000)
  for (let i = 0; i < count; i++) {
    const change = (Math.random() - 0.48) * basePrice * 0.015
    const open = price
    const close = price + change
    const high = Math.max(open, close) + Math.random() * basePrice * 0.006
    const low = Math.min(open, close) - Math.random() * basePrice * 0.006
    data.push({
      time: (now - (count - i) * intervalSec) as Time,
      open: Math.round(open * 100) / 100,
      high: Math.round(high * 100) / 100,
      low: Math.round(low * 100) / 100,
      close: Math.round(close * 100) / 100,
      volume: Math.round(Math.random() * 3000 + 500),
    })
    price = close
  }
  return data
}

// ============================================================
// Signal Rule Engine — Documented Buy/Sell/Hold Logic
//
// Each indicator generates an independent signal based on clear rules.
// The OVERALL signal uses majority voting (3 out of 5 = consensus).
// Tie-break: HOLD (conservative — avoid false signals).
//
// RULES:
//   SMA(20):     BUY if price > SMA*1.005, SELL if price < SMA*0.995
//   EMA(12):     BUY if price > EMA*1.003, SELL if price < EMA*0.997
//   RSI(14):     BUY if RSI < 30 (oversold), SELL if RSI > 70 (overbought)
//   Bollinger:   BUY if price < lower band, SELL if price > upper band
//   MACD(12,26,9): BUY if MACD > signal line, SELL if MACD < signal line
//   OVERALL:     Majority vote. ≥3 BUY = BUY, ≥3 SELL = SELL, else HOLD
// ============================================================
function calcSignals(data: ChartDataPoint[]) {
  if (data.length < 30) return []

  const closes = data.map(d => d.close)
  const last = closes[closes.length - 1]

  // ── SMA 20 ──
  // Rule: Price above SMA+0.5% = uptrend (BUY), below SMA-0.5% = downtrend (SELL)
  const sma20 = closes.slice(-20).reduce((s, v) => s + v, 0) / 20
  const smaSignal = last > sma20 * 1.005 ? 'BUY' : last < sma20 * 0.995 ? 'SELL' : 'HOLD'

  // ── EMA 12 ──
  // Rule: Price above EMA+0.3% = bullish momentum (BUY), below EMA-0.3% = bearish (SELL)
  const k = 2 / 13
  let ema = closes[0]
  for (const c of closes) ema = c * k + ema * (1 - k)
  const emaSignal = last > ema * 1.003 ? 'BUY' : last < ema * 0.997 ? 'SELL' : 'HOLD'

  // ── RSI 14 ──
  // Rule: RSI < 30 = oversold (BUY opportunity), RSI > 70 = overbought (SELL signal)
  let avgGain = 0, avgLoss = 0
  for (let i = closes.length - 14; i < closes.length; i++) {
    const ch = closes[i] - closes[i - 1]
    if (ch > 0) avgGain += ch; else avgLoss += Math.abs(ch)
  }
  avgGain /= 14; avgLoss /= 14
  const rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss)
  const rsiSignal = rsi > 70 ? 'SELL' : rsi < 30 ? 'BUY' : 'HOLD'

  // ── Bollinger Bands (20, 2σ) ──
  // Rule: Price below lower band = oversold (BUY), above upper band = overbought (SELL)
  const bbSlice = closes.slice(-20)
  const bbMean = bbSlice.reduce((s, v) => s + v, 0) / 20
  const bbStd = Math.sqrt(bbSlice.reduce((s, v) => s + (v - bbMean) ** 2, 0) / 20)
  const bbUpper = bbMean + 2 * bbStd
  const bbLower = bbMean - 2 * bbStd
  const bbSignal = last > bbUpper ? 'SELL' : last < bbLower ? 'BUY' : 'HOLD'

  // ── MACD (12, 26, 9) ──
  // Rule: MACD line above signal line = bullish (BUY), below = bearish (SELL)
  const k12 = 2 / 13, k26 = 2 / 27, k9 = 2 / 10
  let ema12 = closes[0], ema26 = closes[0]
  const macdHistory: number[] = []
  for (const c of closes) {
    ema12 = c * k12 + ema12 * (1 - k12)
    ema26 = c * k26 + ema26 * (1 - k26)
    macdHistory.push(ema12 - ema26)
  }
  const macdVal = macdHistory[macdHistory.length - 1]
  // Signal line = EMA(9) of MACD values
  let macdSignalLine = macdHistory[0]
  for (const m of macdHistory) macdSignalLine = m * k9 + macdSignalLine * (1 - k9)
  const macdHistogram = macdVal - macdSignalLine
  const macdSignalVal = macdHistogram > 0 ? 'BUY' : macdHistogram < 0 ? 'SELL' : 'HOLD'

  // ── Overall — Majority Voting (3/5 consensus) ──
  const signals = [smaSignal, emaSignal, rsiSignal, bbSignal, macdSignalVal]
  const buys = signals.filter(s => s === 'BUY').length
  const sells = signals.filter(s => s === 'SELL').length
  const overall = buys >= 3 ? 'BUY' : sells >= 3 ? 'SELL' : 'HOLD'

  return [
    { label: 'SMA (20)', signal: smaSignal, value: sma20.toFixed(2) },
    { label: 'EMA (12)', signal: emaSignal, value: ema.toFixed(2) },
    { label: `RSI (${rsi.toFixed(0)})`, signal: rsiSignal, value: rsi.toFixed(1) },
    { label: 'MACD', signal: macdSignalVal, value: macdVal.toFixed(2) },
    { label: 'Bollinger', signal: bbSignal, value: `${bbLower.toFixed(0)}–${bbUpper.toFixed(0)}` },
    { label: 'OVERALL', signal: overall, value: `${buys}B/${sells}S` },
  ]
}

// Fallback prices only used if API fails
const FALLBACK_PRICES: Record<string, number> = {
  ethereum: 2600, bitcoin: 85000, binancecoin: 580, 'matic-network': 0.42, solana: 130,
}

export default function Charts() {
  const [selectedPairIdx, setSelectedPairIdx] = useState(0)
  const [selectedTimeframe, setSelectedTimeframe] = useState('15m')
  const [activeIndicators, setActiveIndicators] = useState<string[]>(['SMA', 'Volume'])
  const [chartData, setChartData] = useState<ChartDataPoint[]>([])
  const [loading, setLoading] = useState(false)
  const [dexScreenerToken, setDexScreenerToken] = useState('')
  const [dexScreenerChain, setDexScreenerChain] = useState('solana')

  const selectedPair = PAIRS[selectedPairIdx]

  useEffect(() => {
    let cancelled = false

    const loadData = () => {
      setLoading(true)
      fetchOHLCData(selectedPair.symbol, selectedTimeframe).then(data => {
        if (cancelled) return
        if (data.length > 5) {
          setChartData(data)
        } else {
          // Fallback to demo data
          const fallback = FALLBACK_PRICES[selectedPair.base] || 100
          const intervalSec = selectedTimeframe === '1m' ? 60 : selectedTimeframe === '5m' ? 300
            : selectedTimeframe === '15m' ? 900 : selectedTimeframe === '1h' ? 3600
            : selectedTimeframe === '4h' ? 14400 : 86400
          setChartData(generateDemoData(fallback, 500, intervalSec))
        }
        setLoading(false)
      })
    }

    loadData()

    // Auto-refresh every 30 seconds for real-time updates
    const refreshTimer = setInterval(loadData, 30000)

    return () => { cancelled = true; clearInterval(refreshTimer) }
  }, [selectedPairIdx, selectedTimeframe])

  const toggleIndicator = (ind: string) => {
    setActiveIndicators(prev =>
      prev.includes(ind) ? prev.filter(i => i !== ind) : [...prev, ind]
    )
  }

  const signals = calcSignals(chartData)
  const lastPrice = chartData.length > 0 ? chartData[chartData.length - 1].close : 0
  const prevPrice = chartData.length > 1 ? chartData[chartData.length - 2].close : lastPrice
  const priceChange = lastPrice - prevPrice
  const priceChangePercent = prevPrice > 0 ? (priceChange / prevPrice) * 100 : 0

  return (
    <div className="animate-fade-in">
      <div className="page-header">
        <div>
          <h1>Charts</h1>
          <p className="page-subtitle">Technical analysis & price prediction</p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <span style={{ fontSize: '24px', fontWeight: 700, fontFamily: 'var(--font-mono)', color: 'var(--text-primary)' }}>
            ${lastPrice.toFixed(2)}
          </span>
          <span style={{
            fontSize: '13px', fontWeight: 600, fontFamily: 'var(--font-mono)',
            color: priceChange >= 0 ? 'var(--color-success)' : 'var(--color-danger)',
          }}>
            {priceChange >= 0 ? '+' : ''}{priceChange.toFixed(2)} ({priceChangePercent.toFixed(2)}%)
          </span>
        </div>
      </div>

      {/* Controls */}
      <div className="glass-card" style={{ marginBottom: '12px', padding: '12px 20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
          {/* Pair Selector */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', textTransform: 'uppercase' }}>Pair</span>
            <select
              value={selectedPairIdx}
              onChange={e => setSelectedPairIdx(Number(e.target.value))}
              className="input-field"
              style={{ padding: '6px 10px', fontSize: 'var(--fs-sm)', minWidth: '120px' }}
            >
              {PAIRS.map((p, i) => <option key={i} value={i}>{p.label}</option>)}
            </select>
          </div>

          <div style={{ width: '1px', height: '20px', background: 'var(--border-primary)' }} />

          {/* Timeframe */}
          <div style={{ display: 'flex', gap: '4px' }}>
            {TIMEFRAMES.map(tf => (
              <button
                key={tf}
                className={`btn btn-sm ${selectedTimeframe === tf ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setSelectedTimeframe(tf)}
                style={{ minWidth: '40px' }}
              >
                {tf}
              </button>
            ))}
          </div>

          <div style={{ width: '1px', height: '20px', background: 'var(--border-primary)' }} />

          {/* Indicators */}
          <div style={{ display: 'flex', gap: '4px' }}>
            {INDICATORS.map(ind => (
              <button
                key={ind}
                className={`btn btn-sm ${activeIndicators.includes(ind) ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => toggleIndicator(ind)}
              >
                {ind}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Chart Area */}
      <div className="glass-card" style={{ marginBottom: '12px', padding: '12px' }}>
        {chartData.length > 0 ? (
          <TradingChart
            data={chartData}
            showSMA={activeIndicators.includes('SMA')}
            showEMA={activeIndicators.includes('EMA')}
            showRSI={activeIndicators.includes('RSI')}
            showMACD={activeIndicators.includes('MACD')}
            showBollinger={activeIndicators.includes('Bollinger')}
            showVolume={activeIndicators.includes('Volume')}
            height={420}
          />
        ) : (
          <div style={{ height: '420px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
            Loading chart data...
          </div>
        )}
      </div>

      {/* Signal Bar */}
      {signals.length > 0 && (
        <div className="glass-card" style={{ padding: '16px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <h4>Price Prediction Signals</h4>
            <div style={{ display: 'flex', gap: '16px' }}>
              {signals.map((s, i) => (
                <div key={i} style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginBottom: '4px' }}>{s.label}</div>
                  <span className={`badge ${
                    s.signal === 'BUY' ? 'badge-success' : s.signal === 'SELL' ? 'badge-danger' : 'badge-warning'
                  }`} style={i === signals.length - 1 ? { fontWeight: 700, fontSize: '12px' } : {}}>
                    {s.signal}
                  </span>
                  <div style={{ fontSize: '9px', color: 'var(--text-muted)', marginTop: '2px' }}>{s.value}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ══════════ DEX SCREENER ══════════ */}
      <div className="glass-card" style={{ marginTop: '12px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <h4>🔍 DEX Screener</h4>
          <a href="https://dexscreener.com" target="_blank" rel="noopener noreferrer"
            style={{ fontSize: '11px', color: 'var(--accent-primary)', textDecoration: 'none' }}>
            Open DexScreener ↗
          </a>
        </div>
        <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
          <input
            className="input-field"
            placeholder="Paste token address to view chart (e.g., Solana mint address)..."
            value={dexScreenerToken}
            onChange={e => setDexScreenerToken(e.target.value)}
            style={{ flex: 1 }}
          />
          <select className="input-field" value={dexScreenerChain} onChange={e => setDexScreenerChain(e.target.value)}
            style={{ width: '120px' }}>
            <option value="solana">Solana</option>
            <option value="ethereum">Ethereum</option>
            <option value="bsc">BSC</option>
            <option value="polygon">Polygon</option>
          </select>
        </div>
        {dexScreenerToken ? (
          <div style={{ borderRadius: '8px', overflow: 'hidden', border: '1px solid var(--border-primary)' }}>
            <iframe
              src={`https://dexscreener.com/${dexScreenerChain}/${dexScreenerToken}?embed=1&theme=dark&trades=0&info=0`}
              style={{ width: '100%', height: '500px', border: 'none' }}
              title="DEX Screener Chart"
              allow="clipboard-write"
            />
          </div>
        ) : (
          <div style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)', fontSize: '12px' }}>
            <div style={{ fontSize: '24px', marginBottom: '8px' }}>📊</div>
            Paste a token contract address above to view its DEX chart.
            <div style={{ marginTop: '8px', fontSize: '11px' }}>
              Supports: Solana, Ethereum, BSC, Polygon tokens
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
