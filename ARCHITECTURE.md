# VQuant — Architecture & Extension Guide

> **For developers maintaining or extending this codebase**

---

## 1. High-Level Architecture

```
┌─────────────────────────────────────────────────┐
│                   Electron                       │
│ ┌─────────────┐  IPC Bridge  ┌────────────────┐ │
│ │ Main Process│◄────────────►│Renderer Process│ │
│ │  (Node.js)  │  preload.ts  │   (React)      │ │
│ └─────┬───────┘              └───────┬────────┘ │
│       │                              │          │
│  Services Layer                 UI Layer        │
│  ├─ wallet.service.ts          ├─ pages/        │
│  ├─ chain-adapters/            ├─ components/   │
│  │  ├─ evm.adapter.ts         ├─ stores/       │
│  │  ├─ solana.adapter.ts      └─ styles/       │
│  │  └─ index.ts (manager)                      │
│  ├─ strategies/                                 │
│  │  ├─ sniper.strategy.ts                      │
│  │  ├─ sniper-solana.strategy.ts               │
│  │  ├─ arbitrage.strategy.ts                   │
│  │  └─ mev.strategy.ts                         │
│  ├─ tx-manager.ts                              │
│  └─ ipc-handlers.ts                            │
└─────────────────────────────────────────────────┘
```

## 2. IPC Communication Flow

```
Renderer (React)              Preload              Main (Node.js)
─────────────────────────────────────────────────────────────────
store.start(config)  ──►  api.sniper.start()  ──►  ipcMain.handle()
                          ipcRenderer.invoke()      sniperStrategy.start()
                                                          │
                          api.sniper.onNewPool()  ◄──  mainWindow.send()
store.detectedPools  ◄──  ipcRenderer.on()             (event emitter)
```

### Key IPC Channels (src/shared/ipc-channels.ts)

| Module    | Invoke Channels                         | Event Channels            |
|-----------|----------------------------------------|---------------------------|
| Wallet    | CREATE, IMPORT_KEY, UNLOCK, LOCK, etc  | —                         |
| Chain     | CONNECT, GET_STATUS, SET_RPC, GAS      | ON_NEW_BLOCK              |
| Sniper    | START, STOP, GET_STATUS, SET_CONFIG    | ON_NEW_POOL, ON_SNIPE     |
| Arbitrage | START, STOP, GET_OPPORTUNITIES         | ON_OPPORTUNITY            |
| MEV       | START, STOP, GET_STATUS, GET_HISTORY   | ON_PENDING_TX             |
| Price     | GET_HISTORY, GET_INDICATORS            | —                         |

## 3. Chain Adapter Pattern

```typescript
// src/main/services/chain-adapters/evm.adapter.ts
class EVMChainAdapter {
  connect(rpcUrl: string): Promise<void>
  getProvider(): JsonRpcProvider
  getBalance(address: string): Promise<string>
  getGasPrice(): Promise<{ standard, fast, aggressive }>
  sendTransaction(tx: TransactionRequest): Promise<TransactionReceipt>
}

// src/main/services/chain-adapters/solana.adapter.ts  
class SolanaAdapter {
  connect(rpcUrl: string): Promise<void>
  getConnection(): Connection
  getBalance(pubkey: string): Promise<number>
  getJupiterQuote(inputMint, outputMint, amount, slippage): Promise<Quote>
  executeJupiterSwap(inputMint, outputMint, amount, slippage, secretKey): Promise<Result>
}
```

### Adding a New Chain

1. **Create adapter** in `src/main/services/chain-adapters/`
2. **Register** in `chain-adapters/index.ts` (ChainManager)
3. **Add ChainId** to `src/shared/types/chain.types.ts`
4. **Add RPC default** in `src/renderer/pages/Settings.tsx`
5. **Add DEX configs** in `src/shared/constants/dex.ts`

## 4. Strategy Pattern

Each strategy follows this interface:

```typescript
class SomeStrategy {
  setMainWindow(win: BrowserWindow): void   // For emitting events to UI
  getConfig(): Config
  setConfig(config: Partial<Config>): void
  getStatus(): Status
  getHistory(): Result[]
  start(config?: Partial<Config>): Promise<void>
  stop(): Promise<void>
}
```

### Adding a New Strategy

1. **Create** `src/main/services/strategies/my-strategy.ts`
2. **Export singleton**: `export const myStrategy = new MyStrategy()`
3. **Add IPC channels** to `src/shared/ipc-channels.ts`
4. **Add IPC handlers** in `src/main/services/ipc-handlers.ts`
5. **Add preload bridge** in `src/preload/index.ts`
6. **Create Zustand store** in `src/renderer/stores/my.store.ts`
7. **Create page** in `src/renderer/pages/MyStrategy.tsx`
8. **Add route** in `src/renderer/App.tsx`

## 5. DEX Configuration Map

### Chains ↔ DEXs ↔ Routers

| Chain    | DEX              | Version | Factory (Events)               | Router (Swaps)                 |
|----------|------------------|---------|---------------------------------|--------------------------------|
| Ethereum | Uniswap V2      | v2      | `0x5C69...6f`                  | `0x7a25...8D`                  |
| Ethereum | Uniswap V3      | v3      | `0x1F98...84`                  | `0xE592...64` + QuoterV2       |
| Ethereum | SushiSwap        | v2      | `0xC0AE...Ac`                  | `0xd9e1...9F`                  |
| BSC      | PancakeSwap      | v2      | `0xcA14...73`                  | `0x10ED...4E`                  |
| BSC      | BiSwap           | v2      | `0x858E...EE`                  | `0x3a6d...d8`                  |
| Polygon  | QuickSwap        | v2      | `0x5757...32`                  | `0xa5E0...ff`                  |
| Polygon  | SushiSwap        | v2      | `0xc35D...C4`                  | `0x1b02...06`                  |
| Solana   | Jupiter          | agg     | — (aggregator)                 | `JUP6...V4` (program)         |
| Solana   | Raydium          | agg     | `675k...1Mp8` (AMM program)   | — (via Jupiter routing)       |

### Wrapped Native Tokens

| Chain    | Symbol | Address                                    |
|----------|--------|--------------------------------------------|
| Ethereum | WETH   | `0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2` |
| BSC      | WBNB   | `0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c` |
| Polygon  | WMATIC | `0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270` |

## 6. Transaction Manager (tx-manager.ts)

Centralized transaction lifecycle:

```
getGasParams(chainId, priority) → { maxFeePerGas, maxPriorityFeePerGas } (EIP-1559)
                                  { gasPrice } (legacy/BSC)

ensureApproval(chainId, token, spender, amount, signer)
  → check allowance → approve if needed → wait receipt

getNonce(chainId, address) → managed nonce with auto-increment
```

## 7. Security Model

```
Master Password → PBKDF2 (100K iterations) → AES-256-GCM key
                                               ↓
                                    Encrypt private keys
                                    Store in electron-store (local file)
                                               ↓
                                    On unlock: decrypt → signer
                                    After use: wipe memory (fill(0))
                                    Auto-lock after 5 min inactivity
```

## 8. Signal Rule Engine

| Indicator       | BUY Condition              | SELL Condition             |
|-----------------|----------------------------|----------------------------|
| SMA(20)         | Price > SMA × 1.005        | Price < SMA × 0.995        |
| EMA(12)         | Price > EMA × 1.003        | Price < EMA × 0.997        |
| RSI(14)         | RSI < 30 (oversold)        | RSI > 70 (overbought)      |
| Bollinger(20,2) | Price < Lower Band         | Price > Upper Band          |
| MACD(12,26,9)   | Histogram > 0              | Histogram < 0               |
| **OVERALL**     | ≥3 indicators say BUY      | ≥3 indicators say SELL      |

## 9. Arbitrage Model

- **Scope**: Same-chain only (no cross-chain bridges)
- **Execution**: Sequential 2-leg (not atomic flash-loan)
- **Flow**: Buy on DEX A → Approve → Sell on DEX B
- **Intermediate**: Chain's wrapped native (WETH/WBNB/WMATIC)
- **Profit calc**: `Leg2_output - Leg1_input - gas_cost_both_legs`

## 10. MEV Model

- **Monitoring**: Public mempool via WebSocket `pending` subscription + block-poll fallback
- **Targets**: 16 swap function selectors (V2 + V3 + Universal Router)
- **Execution**: Gas-priority competition (configurable multiplier)
- **Limitation**: No Flashbots/Jito bundle support (desktop app limitation)
- **Best for**: BSC/Polygon where mempool is more accessible

## 11. Build & Package

```bash
# Development
npm run dev                    # Start electron-vite dev server + HMR

# Production build
npx electron-vite build        # Compile main + preload + renderer
npm run package                # Create VQuant Trading Bot Setup 1.0.0.exe

# Output
dist/VQuant Trading Bot Setup 1.0.0.exe   # NSIS installer (~82 MB)
dist/win-unpacked/                         # Portable version
```
