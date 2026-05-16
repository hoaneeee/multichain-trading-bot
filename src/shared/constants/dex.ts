// ============================================================
// DEX Constants — Router/Factory addresses per chain
// Complete V2/V3 coverage for all supported DEXs + Solana
//
// ARCHITECTURE:
//   V2 DEXs: factory (PairCreated event) + router (swapExact*)
//   V3 DEXs: factory (PoolCreated event) + swapRouter (exactInputSingle)
//            + quoterV2 (quoteExactInputSingle for price queries)
//   Solana:  Jupiter (aggregator), Raydium (AMM program)
//
// EXTENSION GUIDE — To add a new DEX:
//   1. Add entry to DEX_CONFIGS below
//   2. Set correct factoryAddress, routerAddress
//   3. For V3 DEXs: also set quoterAddress
//   4. Sniper will auto-detect via factory events
//   5. Arbitrage will auto-include in cross-DEX scan
// ============================================================

import { ChainId } from '../types/chain.types'

export interface DEXConfig {
  name: string
  chainId: ChainId
  routerAddress: string
  factoryAddress: string
  /** V3 only: Quoter contract for price queries */
  quoterAddress?: string
  initCodeHash?: string
  iconColor: string
  /** 'v2' | 'v3' — determines event type + swap routing */
  version: 'v2' | 'v3' | 'aggregator'
  /** Wrapped native token address on this chain */
  wrappedNative?: string
}

export const DEX_CONFIGS: Record<string, DEXConfig> = {
  // ──────────────────── Ethereum ────────────────────
  'uniswap-v2': {
    name: 'Uniswap V2',
    chainId: ChainId.ETHEREUM,
    version: 'v2',
    routerAddress: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
    factoryAddress: '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f',
    initCodeHash: '0x96e8ac4277198ff8b6f785478aa9a39f403cb768dd02cbee326c3e7da348845f',
    wrappedNative: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', // WETH
    iconColor: '#FF007A',
  },
  'uniswap-v3': {
    name: 'Uniswap V3',
    chainId: ChainId.ETHEREUM,
    version: 'v3',
    routerAddress: '0xE592427A0AEce92De3Edee1F18E0157C05861564',      // SwapRouter
    factoryAddress: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
    quoterAddress: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',       // QuoterV2
    wrappedNative: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
    iconColor: '#FF007A',
  },
  'sushiswap-eth': {
    name: 'SushiSwap',
    chainId: ChainId.ETHEREUM,
    version: 'v2',
    routerAddress: '0xd9e1cE17f2641f24aE83637ab66a2cca9C378B9F',
    factoryAddress: '0xC0AEe478e3658e2610c5F7A4A2E1777cE9e4f2Ac',
    wrappedNative: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
    iconColor: '#FA52A0',
  },

  // ──────────────────── BSC ────────────────────
  'pancakeswap': {
    name: 'PancakeSwap',
    chainId: ChainId.BSC,
    version: 'v2',
    routerAddress: '0x10ED43C718714eb63d5aA57B78B54704E256024E',
    factoryAddress: '0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73',
    initCodeHash: '0x00fb7f630766e6a796048ea87d01acd3068e8ff67d078148a3fa3f4a84f69bd5',
    wrappedNative: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', // WBNB
    iconColor: '#633001',
  },
  'biswap': {
    name: 'BiSwap',
    chainId: ChainId.BSC,
    version: 'v2',
    routerAddress: '0x3a6d8cA21D1CF76F653A67577FA0D27453350dD8',
    factoryAddress: '0x858E3312ed3A876947EA49d572A7C42DE08af7EE',
    wrappedNative: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
    iconColor: '#1263F1',
  },

  // ──────────────────── Polygon ────────────────────
  'quickswap': {
    name: 'QuickSwap',
    chainId: ChainId.POLYGON,
    version: 'v2',
    routerAddress: '0xa5E0829CaCEd8fFDD4De3c43696c57F7D7A678ff',
    factoryAddress: '0x5757371414417b8C6CAad45bAeF941aBc7d3Ab32',
    wrappedNative: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270', // WMATIC
    iconColor: '#418AC9',
  },
  'sushiswap-polygon': {
    name: 'SushiSwap',
    chainId: ChainId.POLYGON,
    version: 'v2',
    routerAddress: '0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506',
    factoryAddress: '0xc35DADB65012eC5796536bD9864eD8773aBc74C4',
    wrappedNative: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270',
    iconColor: '#FA52A0',
  },

  // ──────────────────── Solana ────────────────────
  'jupiter': {
    name: 'Jupiter',
    chainId: ChainId.SOLANA,
    version: 'aggregator',
    routerAddress: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4',
    factoryAddress: '',
    iconColor: '#19FB9B',
  },
  'raydium': {
    name: 'Raydium',
    chainId: ChainId.SOLANA,
    version: 'aggregator',
    routerAddress: '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8',
    factoryAddress: '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8',
    iconColor: '#2B6AFF',
  },

  // ──────────────────── Base ────────────────────
  'aerodrome': {
    name: 'Aerodrome',
    chainId: ChainId.BASE,
    version: 'v2',
    routerAddress: '0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43',
    factoryAddress: '0x420DD381b31aEf6683db6B902084cB0FFECe40Da',
    wrappedNative: '0x4200000000000000000000000000000000000006', // WETH on Base
    iconColor: '#0052FF',
  },
  'baseswap': {
    name: 'BaseSwap',
    chainId: ChainId.BASE,
    version: 'v2',
    routerAddress: '0x327Df1E6de05895d2ab08513aaDD9313Fe505d86',
    factoryAddress: '0xFDa619b6d20975be80A10332cD39b9a4e9B9E9b4',
    wrappedNative: '0x4200000000000000000000000000000000000006',
    iconColor: '#2563EB',
  },
  'uniswap-base': {
    name: 'Uniswap (Base)',
    chainId: ChainId.BASE,
    version: 'v3',
    routerAddress: '0x2626664c2603336E57B271c5C0b26F421741e481',
    factoryAddress: '0x33128a8fC17869897dcE68Ed026d694621f6FDfD',
    quoterAddress: '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a',
    wrappedNative: '0x4200000000000000000000000000000000000006',
    iconColor: '#FF007A',
  },
}

// ──────────────────── V3 Router ABI ────────────────────
// Used by Sniper (V3 buy) and Arbitrage (V3 quotes)
export const V3_SWAP_ROUTER_ABI = [
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) payable returns (uint256 amountOut)',
  'function exactInput((bytes path, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum)) payable returns (uint256 amountOut)',
]

export const V3_QUOTER_ABI = [
  'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96)) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
]

// ──────────────────── Arbitrage Config ────────────────────
// Defines supported intermediate tokens per chain for arb routing
export interface ArbPairConfig {
  chainId: ChainId
  intermediateToken: string      // WETH/WBNB/WMATIC — base for arb pairs
  intermediateSymbol: string
  stablecoins: string[]          // USDC/USDT on each chain
  minProfitBps: number           // Minimum profit in basis points (100 = 1%)
}

export const ARB_CHAIN_CONFIGS: Record<number, ArbPairConfig> = {
  [ChainId.ETHEREUM]: {
    chainId: ChainId.ETHEREUM,
    intermediateToken: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
    intermediateSymbol: 'WETH',
    stablecoins: [
      '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', // USDC
      '0xdAC17F958D2ee523a2206206994597C13D831ec7', // USDT
    ],
    minProfitBps: 50, // 0.5% after gas
  },
  [ChainId.BSC]: {
    chainId: ChainId.BSC,
    intermediateToken: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
    intermediateSymbol: 'WBNB',
    stablecoins: [
      '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', // USDC
      '0x55d398326f99059fF775485246999027B3197955', // USDT
    ],
    minProfitBps: 30,
  },
  [ChainId.POLYGON]: {
    chainId: ChainId.POLYGON,
    intermediateToken: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270',
    intermediateSymbol: 'WMATIC',
    stablecoins: [
      '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174', // USDC
      '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', // USDT
    ],
    minProfitBps: 30,
  },
  [ChainId.BASE]: {
    chainId: ChainId.BASE,
    intermediateToken: '0x4200000000000000000000000000000000000006',
    intermediateSymbol: 'WETH',
    stablecoins: [
      '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', // USDC on Base
      '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb', // DAI on Base
    ],
    minProfitBps: 30,
  },
}

// ──────────────────── Architecture Notes ────────────────────
// Arbitrage Model:
//   - Same-chain only (no cross-chain bridges)
//   - Sequential 2-leg execution (not atomic flash-loan)
//   - Leg 1: Buy token on DEX A (route: WETH → Token)
//   - Leg 2: Sell token on DEX B (route: Token → WETH)
//   - Profit = Leg2 output - Leg1 input - gas costs
//   - Intermediate asset: chain's wrapped native (WETH/WBNB/WMATIC)
//
// MEV Model:
//   - Public mempool only (no Flashbots/Jito bundles)
//   - Effective on chains with public pending TX (BSC/Polygon)
//   - Not atomic (front-run and sandwich are separate TXs)
//   - Gas-priority based competition

// ──────────────────── Helpers ────────────────────

/** Get DEXs for a specific chain */
export function getDexesForChain(chainId: ChainId): DEXConfig[] {
  return Object.values(DEX_CONFIGS).filter(d => d.chainId === chainId)
}

/** Get DEX by key */
export function getDex(key: string): DEXConfig | undefined {
  return DEX_CONFIGS[key]
}

/** Get DEX key by name for a chain */
export function getDexKey(name: string, chainId: ChainId): string | undefined {
  return Object.entries(DEX_CONFIGS).find(
    ([, d]) => d.name === name && d.chainId === chainId
  )?.[0]
}

/** Check if DEX is V3 */
export function isV3Dex(key: string): boolean {
  return DEX_CONFIGS[key]?.version === 'v3'
}

/** Get wrapped native for chain */
export function getWrappedNativeForChain(chainId: ChainId): string | undefined {
  const dex = Object.values(DEX_CONFIGS).find(d => d.chainId === chainId && d.wrappedNative)
  return dex?.wrappedNative
}
