# VQuant — Multi-Chain Trading Bot

<p align="center">
  <strong>Desktop trading terminal for DeFi strategies across Ethereum, BSC, Polygon & Solana</strong>
</p>

---

## Features

| Module | Description |
|:-------|:------------|
| **Coin Sniper** | Detects new liquidity pools on DEXs and auto-buys within seconds of launch |
| **Arbitrage Engine** | Scans price differences across DEXs and executes profitable swaps |
| **MEV Front-Running** | Monitors mempool for large pending swaps and front-runs them |
| **Sandwich Strategy** | Places buy-before + sell-after around target transactions |
| **Price Prediction** | Technical analysis with SMA, EMA, RSI, MACD, Bollinger Bands |
| **TradingView Charts** | Professional candlestick charts with indicator overlays |

## Supported Chains & DEXs

| Chain | DEXs |
|:------|:-----|
| Ethereum | Uniswap V2, Uniswap V3, SushiSwap |
| BSC | PancakeSwap, BiSwap |
| Polygon | QuickSwap, SushiSwap |
| Solana | Jupiter, Raydium |

## Installation

### From Release (.exe)
1. Download `VQuant-Setup-x.x.x.exe` from Releases
2. Run the installer
3. Launch VQuant from Start Menu or Desktop

### From Source
```bash
# Clone repository
git clone <repo-url>
cd multichain-trading-bot

# Install dependencies
npm install

# Run in development mode
npm run dev

# Build for production
npm run build

# Package as .exe
npm run package
```

## Getting Started

### 1. Create or Import Wallet
- Click the **wallet icon** in the top bar
- Choose **Generate New Wallet** or **Import Seed Phrase** / **Import Private Key**
- Set a master password (used to encrypt your keys with AES-256)
- Your private keys are stored locally and never leave your machine

### 2. Configure RPC Endpoints
- Go to **Settings** page
- Enter your RPC URLs for each chain:
  - **Ethereum**: `https://eth-mainnet.g.alchemy.com/v2/YOUR_KEY` or free: `https://ethereum-rpc.publicnode.com`
  - **BSC**: `https://bsc-dataseed1.binance.org` (free)
  - **Polygon**: `https://polygon-rpc.com` (free)
  - **Solana**: `https://api.mainnet-beta.solana.com` (free)
- Click **Connect** for each chain

### 3. Start Coin Sniper
1. Go to **Sniper** page
2. Select target **DEX** (e.g., PancakeSwap on BSC)
3. Set **Buy Amount** (in native token, e.g., 0.05 BNB)
4. Adjust **Slippage** (15-25% recommended for new tokens)
5. Set **Take Profit** target (e.g., 5x) and **Stop Loss** (e.g., -50%)
6. Enable **Honeypot Check** (recommended)
7. Toggle **Auto-Execute** ON
8. Click **▶ Start Sniper**
9. Bot will monitor for new pools and auto-buy when detected

### 4. Start Arbitrage Scanner
1. Go to **Arbitrage** page
2. Select **Chain** and **DEX Pair** (e.g., PancakeSwap ↔ BiSwap on BSC)
3. Set **Max Trade Size** and **Min Profit Threshold**
4. Toggle **Auto-Execute** if desired
5. Click **▶ Start Scanner**
6. Bot scans prices and executes when spread exceeds threshold

### 5. Start MEV Monitor
1. Go to **MEV** page
2. Select **Chain** (Ethereum recommended for MEV)
3. Toggle **Front-Running** and/or **Sandwich**
4. Set **Gas Multiplier** (1.5x default)
5. Set **Min Target Size** ($5,000+ recommended)
6. Click **▶ Start MEV**
7. Bot monitors mempool/blocks for large swap targets

### 6. View Charts & Signals
1. Go to **Charts** page
2. Select coin pair and timeframe
3. Enable indicators: SMA, EMA, RSI, MACD, Bollinger
4. View Buy/Sell markers on chart
5. Check **Price Prediction Signals** panel for aggregate signal

## Architecture

```
┌──────────────────────────────────────────┐
│              Electron Shell              │
├──────────────┬───────────────────────────┤
│   Main       │        Renderer          │
│   Process    │        (React UI)        │
│              │                          │
│  wallet.ts   │   Dashboard.tsx          │
│  crypto.ts   │   Sniper.tsx             │
│  tx-mgr.ts   │   Arbitrage.tsx          │
│              │   MEV.tsx                │
│  chain-      │   Charts.tsx             │
│  adapters/   │   Settings.tsx           │
│  ├ evm       │                          │
│  └ solana    │   stores/ (Zustand)      │
│              │   components/            │
│  strategies/ │                          │
│  ├ sniper    ├───────────────────────────┤
│  ├ arb       │   IPC Bridge (preload)   │
│  └ mev       │   30+ channels           │
└──────────────┴───────────────────────────┘
```

## Security

- **AES-256-GCM** encryption for all private keys
- **PBKDF2** key derivation (100,000 iterations, SHA-512)
- **Auto-lock** after configurable timeout (default: 5 minutes)
- **Secure memory wipe** on lock (`Buffer.fill(0)`)
- **Local-only storage** — keys never leave your machine
- **electron-store** with additional encryption layer

## Configuration

All settings persist across restarts via `electron-store`:

| Setting | Location | Description |
|:--------|:---------|:------------|
| RPC URLs | Settings page | Custom RPC endpoints per chain |
| Auto-lock | Settings page | Wallet lock timeout (1-60 min) |
| Bot configs | Each bot page | Strategy-specific parameters |
| Wallet vault | Local encrypted | AES-256 encrypted private keys |

## Tech Stack

- **Desktop**: Electron 28+
- **Frontend**: React 18 + TypeScript + Vite
- **State**: Zustand
- **Charts**: TradingView Lightweight Charts
- **Blockchain**: ethers.js v6, @solana/web3.js
- **Encryption**: Node.js crypto (AES-256-GCM, PBKDF2)
- **Packaging**: electron-builder

## Risk Disclaimer

> ⚠️ **This software is for educational and research purposes.**
>
> - Trading cryptocurrencies involves substantial risk of loss
> - MEV/Front-running strategies may have legal implications in certain jurisdictions
> - Always test on testnets before using with real funds
> - Start with small amounts when trading on mainnet
> - The developers are not responsible for any financial losses

## License

MIT
