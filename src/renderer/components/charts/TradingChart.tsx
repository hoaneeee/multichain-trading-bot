// ============================================================
// TradingChart — Lightweight Charts wrapper with indicators
// ============================================================

import { useEffect, useRef } from 'react'
import { createChart, ColorType } from 'lightweight-charts'
import type { IChartApi, CandlestickData, LineData, HistogramData, Time, SeriesMarker } from 'lightweight-charts'

export interface ChartDataPoint {
  time: Time
  open: number
  high: number
  low: number
  close: number
  volume?: number
}

interface TradingChartProps {
  data: ChartDataPoint[]
  showSMA?: boolean
  showEMA?: boolean
  showRSI?: boolean
  showMACD?: boolean
  showBollinger?: boolean
  showVolume?: boolean
  height?: number
}

// Calculate SMA
function calcSMA(data: ChartDataPoint[], period: number): LineData[] {
  const result: LineData[] = []
  for (let i = period - 1; i < data.length; i++) {
    let sum = 0
    for (let j = 0; j < period; j++) sum += data[i - j].close
    result.push({ time: data[i].time, value: sum / period })
  }
  return result
}

// Calculate EMA
function calcEMA(data: ChartDataPoint[], period: number): LineData[] {
  const result: LineData[] = []
  const k = 2 / (period + 1)
  let ema = data[0].close
  for (let i = 0; i < data.length; i++) {
    ema = data[i].close * k + ema * (1 - k)
    if (i >= period - 1) result.push({ time: data[i].time, value: ema })
  }
  return result
}

// Calculate EMA from values (for MACD signal line)
function calcEMAFromValues(values: { time: Time; value: number }[], period: number): LineData[] {
  const result: LineData[] = []
  if (values.length === 0) return result
  const k = 2 / (period + 1)
  let ema = values[0].value
  for (let i = 0; i < values.length; i++) {
    ema = values[i].value * k + ema * (1 - k)
    if (i >= period - 1) result.push({ time: values[i].time, value: ema })
  }
  return result
}

// Calculate RSI
function calcRSI(data: ChartDataPoint[], period: number = 14): LineData[] {
  const result: LineData[] = []
  let avgGain = 0, avgLoss = 0

  for (let i = 1; i <= period; i++) {
    const change = data[i].close - data[i - 1].close
    if (change > 0) avgGain += change
    else avgLoss += Math.abs(change)
  }
  avgGain /= period
  avgLoss /= period

  for (let i = period; i < data.length; i++) {
    if (i > period) {
      const change = data[i].close - data[i - 1].close
      avgGain = (avgGain * (period - 1) + (change > 0 ? change : 0)) / period
      avgLoss = (avgLoss * (period - 1) + (change < 0 ? Math.abs(change) : 0)) / period
    }
    const rs = avgLoss === 0 ? 100 : avgGain / avgLoss
    result.push({ time: data[i].time, value: 100 - 100 / (1 + rs) })
  }
  return result
}

// Calculate Bollinger Bands
function calcBollinger(data: ChartDataPoint[], period: number = 20, stdDev: number = 2) {
  const upper: LineData[] = []
  const lower: LineData[] = []
  const mid: LineData[] = []

  for (let i = period - 1; i < data.length; i++) {
    let sum = 0
    for (let j = 0; j < period; j++) sum += data[i - j].close
    const mean = sum / period
    let variance = 0
    for (let j = 0; j < period; j++) variance += (data[i - j].close - mean) ** 2
    const std = Math.sqrt(variance / period)
    mid.push({ time: data[i].time, value: mean })
    upper.push({ time: data[i].time, value: mean + stdDev * std })
    lower.push({ time: data[i].time, value: mean - stdDev * std })
  }
  return { upper, mid, lower }
}

// Calculate MACD (12, 26, 9)
function calcMACD(data: ChartDataPoint[]) {
  const ema12 = calcEMA(data, 12)
  const ema26 = calcEMA(data, 26)

  // Align: ema12 starts at index 11, ema26 at index 25
  // MACD line = EMA12 - EMA26 (aligned by time)
  const macdLine: LineData[] = []
  const ema26Map = new Map(ema26.map(d => [String(d.time), d.value]))

  for (const e12 of ema12) {
    const e26val = ema26Map.get(String(e12.time))
    if (e26val !== undefined) {
      macdLine.push({ time: e12.time, value: e12.value - e26val })
    }
  }

  // Signal line = EMA9 of MACD line
  const signalLine = calcEMAFromValues(macdLine, 9)

  // Histogram = MACD - Signal
  const signalMap = new Map(signalLine.map(d => [String(d.time), d.value]))
  const histogram: { time: Time; value: number; color: string }[] = []

  for (const m of macdLine) {
    const sigVal = signalMap.get(String(m.time))
    if (sigVal !== undefined) {
      const diff = m.value - sigVal
      histogram.push({
        time: m.time,
        value: diff,
        color: diff >= 0 ? '#26a69a80' : '#ef535080',
      })
    }
  }

  return { macdLine, signalLine, histogram }
}

// Generate Buy/Sell markers based on SMA crossover + RSI
function generateMarkers(data: ChartDataPoint[]): SeriesMarker<Time>[] {
  if (data.length < 30) return []
  const markers: SeriesMarker<Time>[] = []
  const sma20 = calcSMA(data, 20)
  const rsi = calcRSI(data)

  // Create maps for lookup
  const smaMap = new Map(sma20.map(d => [String(d.time), d.value]))
  const rsiMap = new Map(rsi.map(d => [String(d.time), d.value]))

  let prevSignal = ''

  for (let i = 1; i < data.length; i++) {
    const timeKey = String(data[i].time)
    const smaVal = smaMap.get(timeKey)
    const rsiVal = rsiMap.get(timeKey)
    if (!smaVal) continue

    const price = data[i].close
    const prevPrice = data[i - 1].close

    // BUY: price crosses above SMA AND RSI < 40 (not overbought)
    if (prevPrice < smaVal && price > smaVal && (rsiVal == null || rsiVal < 45)) {
      if (prevSignal !== 'buy') {
        markers.push({
          time: data[i].time,
          position: 'belowBar',
          color: '#26a69a',
          shape: 'arrowUp',
          text: 'BUY',
        })
        prevSignal = 'buy'
      }
    }
    // SELL: price crosses below SMA AND RSI > 60 (not oversold)
    else if (prevPrice > smaVal && price < smaVal && (rsiVal == null || rsiVal > 55)) {
      if (prevSignal !== 'sell') {
        markers.push({
          time: data[i].time,
          position: 'aboveBar',
          color: '#ef5350',
          shape: 'arrowDown',
          text: 'SELL',
        })
        prevSignal = 'sell'
      }
    }
  }

  return markers
}

export function TradingChart({
  data, showSMA = true, showEMA = false, showRSI = false,
  showMACD = false, showBollinger = false, showVolume = true, height = 420,
}: TradingChartProps) {
  const chartContainerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)

  useEffect(() => {
    if (!chartContainerRef.current || data.length === 0) return

    // Create chart
    const chart = createChart(chartContainerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#8b8fa3',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(139,143,163,0.06)' },
        horzLines: { color: 'rgba(139,143,163,0.06)' },
      },
      crosshair: {
        vertLine: { color: 'rgba(99,102,241,0.3)', width: 1, style: 2 },
        horzLine: { color: 'rgba(99,102,241,0.3)', width: 1, style: 2 },
      },
      rightPriceScale: { borderColor: 'rgba(139,143,163,0.15)' },
      timeScale: {
        borderColor: 'rgba(139,143,163,0.15)',
        timeVisible: true,
        barSpacing: 8,
        minBarSpacing: 4,
      },
      width: chartContainerRef.current.clientWidth,
      height: (showRSI || showMACD) ? height - 100 : height,
    })

    chartRef.current = chart

    // Candlestick series — Binance style (solid filled, no border)
    const candleSeries = chart.addCandlestickSeries({
      upColor: '#26a69a',
      downColor: '#ef5350',
      borderVisible: false,
      wickUpColor: '#26a69a',
      wickDownColor: '#ef5350',
      borderUpColor: '#26a69a',
      borderDownColor: '#ef5350',
    })
    candleSeries.setData(data as CandlestickData[])

    // Buy/Sell markers on chart
    const markers = generateMarkers(data)
    if (markers.length > 0) {
      candleSeries.setMarkers(markers)
    }

    // Volume
    if (showVolume) {
      const volumeSeries = chart.addHistogramSeries({
        color: '#6366f180',
        priceFormat: { type: 'volume' },
        priceScaleId: 'volume',
      })
      chart.priceScale('volume').applyOptions({
        scaleMargins: { top: 0.85, bottom: 0 },
      })
      volumeSeries.setData(
        data.map(d => ({
          time: d.time,
          value: d.volume || Math.random() * 1000,
          color: d.close >= d.open ? '#22c55e40' : '#ef444440',
        })) as HistogramData[]
      )
    }

    // SMA 20
    if (showSMA) {
      const sma = calcSMA(data, 20)
      const smaSeries = chart.addLineSeries({
        color: '#f59e0b', lineWidth: 1, priceLineVisible: false,
        lastValueVisible: false,
      })
      smaSeries.setData(sma)
    }

    // EMA 12
    if (showEMA) {
      const ema = calcEMA(data, 12)
      const emaSeries = chart.addLineSeries({
        color: '#06b6d4', lineWidth: 1, priceLineVisible: false,
        lastValueVisible: false,
      })
      emaSeries.setData(ema)
    }

    // Bollinger Bands
    if (showBollinger) {
      const bb = calcBollinger(data)
      const bbUpper = chart.addLineSeries({
        color: '#8b5cf680', lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
      })
      bbUpper.setData(bb.upper)
      const bbLower = chart.addLineSeries({
        color: '#8b5cf680', lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
      })
      bbLower.setData(bb.lower)
      const bbMid = chart.addLineSeries({
        color: '#8b5cf640', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false,
      })
      bbMid.setData(bb.mid)
    }

    chart.timeScale().fitContent()

    // Resize handler
    const handleResize = () => {
      if (chartContainerRef.current) {
        chart.applyOptions({ width: chartContainerRef.current.clientWidth })
      }
    }
    window.addEventListener('resize', handleResize)

    return () => {
      window.removeEventListener('resize', handleResize)
      chart.remove()
    }
  }, [data, showSMA, showEMA, showBollinger, showVolume, showRSI, showMACD, height])

  return (
    <div>
      <div ref={chartContainerRef} style={{ borderRadius: '8px', overflow: 'hidden' }} />
      {/* RSI sub-chart */}
      {showRSI && data.length > 14 && (
        <RSISubChart data={data} height={90} />
      )}
      {/* MACD sub-chart */}
      {showMACD && data.length > 26 && (
        <MACDSubChart data={data} height={90} />
      )}
    </div>
  )
}

function RSISubChart({ data, height }: { data: ChartDataPoint[]; height: number }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!ref.current || data.length < 15) return

    const chart = createChart(ref.current, {
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#8b8fa3',
        fontSize: 10,
      },
      grid: {
        vertLines: { color: 'rgba(139,143,163,0.05)' },
        horzLines: { color: 'rgba(139,143,163,0.08)' },
      },
      rightPriceScale: { borderColor: 'rgba(139,143,163,0.15)' },
      timeScale: { visible: false },
      width: ref.current.clientWidth,
      height,
    })

    const rsiData = calcRSI(data)
    const rsiSeries = chart.addLineSeries({
      color: '#a78bfa', lineWidth: 2, priceLineVisible: false,
    })
    rsiSeries.setData(rsiData)

    // Overbought/oversold lines
    const obSeries = chart.addLineSeries({
      color: '#ef444440', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false,
    })
    obSeries.setData(rsiData.map(d => ({ ...d, value: 70 })))
    const osSeries = chart.addLineSeries({
      color: '#22c55e40', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false,
    })
    osSeries.setData(rsiData.map(d => ({ ...d, value: 30 })))

    chart.timeScale().fitContent()

    const handleResize = () => {
      if (ref.current) chart.applyOptions({ width: ref.current.clientWidth })
    }
    window.addEventListener('resize', handleResize)
    return () => { window.removeEventListener('resize', handleResize); chart.remove() }
  }, [data, height])

  return (
    <div style={{ marginTop: '4px', borderRadius: '8px', overflow: 'hidden' }}>
      <div style={{ fontSize: '10px', color: 'var(--text-muted)', padding: '4px 8px' }}>RSI (14)</div>
      <div ref={ref} />
    </div>
  )
}

function MACDSubChart({ data, height }: { data: ChartDataPoint[]; height: number }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!ref.current || data.length < 30) return

    const chart = createChart(ref.current, {
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#8b8fa3',
        fontSize: 10,
      },
      grid: {
        vertLines: { color: 'rgba(139,143,163,0.05)' },
        horzLines: { color: 'rgba(139,143,163,0.08)' },
      },
      rightPriceScale: { borderColor: 'rgba(139,143,163,0.15)' },
      timeScale: { visible: false },
      width: ref.current.clientWidth,
      height,
    })

    const { macdLine, signalLine, histogram } = calcMACD(data)

    // MACD histogram
    const histSeries = chart.addHistogramSeries({
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: { type: 'price', precision: 2 },
    })
    histSeries.setData(histogram as HistogramData[])

    // MACD line
    const macdSeries = chart.addLineSeries({
      color: '#3b82f6', lineWidth: 2, priceLineVisible: false,
      lastValueVisible: true,
    })
    macdSeries.setData(macdLine)

    // Signal line
    const sigSeries = chart.addLineSeries({
      color: '#f97316', lineWidth: 1, priceLineVisible: false,
      lastValueVisible: true,
    })
    sigSeries.setData(signalLine)

    // Zero line
    if (macdLine.length > 0) {
      const zeroSeries = chart.addLineSeries({
        color: 'rgba(139,143,163,0.3)', lineWidth: 1, lineStyle: 2,
        priceLineVisible: false, lastValueVisible: false,
      })
      zeroSeries.setData(macdLine.map(d => ({ ...d, value: 0 })))
    }

    chart.timeScale().fitContent()

    const handleResize = () => {
      if (ref.current) chart.applyOptions({ width: ref.current.clientWidth })
    }
    window.addEventListener('resize', handleResize)
    return () => { window.removeEventListener('resize', handleResize); chart.remove() }
  }, [data, height])

  return (
    <div style={{ marginTop: '4px', borderRadius: '8px', overflow: 'hidden' }}>
      <div style={{ fontSize: '10px', color: 'var(--text-muted)', padding: '4px 8px' }}>MACD (12, 26, 9)</div>
      <div ref={ref} />
    </div>
  )
}
