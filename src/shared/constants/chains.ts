import { ChainConfig, ChainId } from '../types/chain.types'

export const CHAIN_CONFIGS: Record<ChainId, ChainConfig> = {
  [ChainId.ETHEREUM]: {
    chainId: ChainId.ETHEREUM, name: 'Ethereum', symbol: 'ETH', decimals: 18,
    rpcUrl: 'https://eth-mainnet.g.alchemy.com/v2/dd1CKjkXm0B3W9Kc8L9YW', wssUrl: 'wss://ethereum-rpc.publicnode.com',
    explorerUrl: 'https://etherscan.io', iconColor: '#627EEA', isEVM: true,
  },
  [ChainId.BSC]: {
    chainId: ChainId.BSC, name: 'BSC', symbol: 'BNB', decimals: 18,
    rpcUrl: 'https://bsc-rpc.publicnode.com', wssUrl: 'wss://bsc-rpc.publicnode.com',
    explorerUrl: 'https://bscscan.com', iconColor: '#F0B90B', isEVM: true,
  },
  [ChainId.POLYGON]: {
    chainId: ChainId.POLYGON, name: 'Polygon', symbol: 'MATIC', decimals: 18,
    rpcUrl: 'https://polygon-bor-rpc.publicnode.com', wssUrl: 'wss://polygon-bor-rpc.publicnode.com',
    explorerUrl: 'https://polygonscan.com', iconColor: '#8247E5', isEVM: true,
  },
  [ChainId.SOLANA]: {
    chainId: ChainId.SOLANA, name: 'Solana', symbol: 'SOL', decimals: 9,
    rpcUrl: 'https://solana-mainnet.g.alchemy.com/v2/9XqbGiwT6-W-D8qzx7-cY',
    explorerUrl: 'https://solscan.io', iconColor: '#14F195', isEVM: false,
  },
  [ChainId.BASE]: {
    chainId: ChainId.BASE, name: 'Base', symbol: 'ETH', decimals: 18,
    rpcUrl: 'https://base-rpc.publicnode.com', wssUrl: 'wss://base-rpc.publicnode.com',
    explorerUrl: 'https://basescan.org', iconColor: '#0052FF', isEVM: true,
  },
}

export const TESTNET_CONFIGS: Partial<Record<ChainId, ChainConfig>> = {
  [ChainId.ETHEREUM]: {
    ...CHAIN_CONFIGS[ChainId.ETHEREUM], name: 'Sepolia Testnet',
    rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com', wssUrl: 'wss://ethereum-sepolia-rpc.publicnode.com',
    explorerUrl: 'https://sepolia.etherscan.io',
  },
  [ChainId.BSC]: {
    ...CHAIN_CONFIGS[ChainId.BSC], name: 'BSC Testnet',
    rpcUrl: 'https://data-seed-prebsc-1-s1.binance.org:8545', explorerUrl: 'https://testnet.bscscan.com',
  },
  [ChainId.POLYGON]: {
    ...CHAIN_CONFIGS[ChainId.POLYGON], name: 'Amoy Testnet',
    rpcUrl: 'https://rpc-amoy.polygon.technology', explorerUrl: 'https://amoy.polygonscan.com',
  },
  [ChainId.SOLANA]: {
    ...CHAIN_CONFIGS[ChainId.SOLANA], name: 'Solana Devnet',
    rpcUrl: 'https://api.devnet.solana.com', explorerUrl: 'https://solscan.io/?cluster=devnet',
  },
  [ChainId.BASE]: {
    ...CHAIN_CONFIGS[ChainId.BASE], name: 'Base Sepolia',
    rpcUrl: 'https://base-sepolia-rpc.publicnode.com', explorerUrl: 'https://sepolia.basescan.org',
  },
}

export const SUPPORTED_CHAINS = [ChainId.ETHEREUM, ChainId.BSC, ChainId.POLYGON, ChainId.BASE, ChainId.SOLANA] as const
