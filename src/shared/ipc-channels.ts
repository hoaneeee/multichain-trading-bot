// ============================================================
// IPC Channel Names — Single Source of Truth
// All IPC communication between main ↔ preload ↔ renderer
// MUST use constants from this file. Never hardcode channel names.
// ============================================================

export const IPC_CHANNELS = {
  // Wallet operations
  WALLET: {
    CREATE: 'wallet:create',
    IMPORT_KEY: 'wallet:import-key',
    IMPORT_SEED: 'wallet:import-seed',
    GET_ALL: 'wallet:get-all',
    GET_ACTIVE: 'wallet:get-active',
    SET_ACTIVE: 'wallet:set-active',
    DELETE: 'wallet:delete',
    UNLOCK: 'wallet:unlock',
    LOCK: 'wallet:lock',
    GET_BALANCES: 'wallet:get-balances',
    GET_SPL_BALANCES: 'wallet:get-spl-balances',
    EXPORT_KEY: 'wallet:export-key',
    SEND_TX: 'wallet:send-tx',
    GET_SOLANA_ADDRESS: 'wallet:get-solana-address',
    GET_ERC20_BALANCES: 'wallet:get-erc20-balances',
  },

  // Chain / RPC management
  CHAIN: {
    CONNECT: 'chain:connect',
    DISCONNECT: 'chain:disconnect',
    GET_STATUS: 'chain:get-status',
    SET_RPC: 'chain:set-rpc',
    GET_GAS_PRICE: 'chain:get-gas-price',
    GET_BLOCK: 'chain:get-block',
    SUBSCRIBE_BLOCKS: 'chain:subscribe-blocks',
    ON_NEW_BLOCK: 'chain:on-new-block',
  },

  // Sniper strategy
  SNIPER: {
    START: 'sniper:start',
    STOP: 'sniper:stop',
    GET_STATUS: 'sniper:get-status',
    GET_CONFIG: 'sniper:get-config',
    SET_CONFIG: 'sniper:set-config',
    ON_NEW_POOL: 'sniper:on-new-pool',
    ON_SNIPE_EXECUTED: 'sniper:on-snipe-executed',
    GET_HISTORY: 'sniper:get-history',
  },

  // Arbitrage strategy
  ARBITRAGE: {
    START: 'arbitrage:start',
    STOP: 'arbitrage:stop',
    GET_STATUS: 'arbitrage:get-status',
    GET_CONFIG: 'arbitrage:get-config',
    SET_CONFIG: 'arbitrage:set-config',
    ON_OPPORTUNITY: 'arbitrage:on-opportunity',
    ON_TRADE_EXECUTED: 'arbitrage:on-trade-executed',
    GET_OPPORTUNITIES: 'arbitrage:get-opportunities',
    GET_HISTORY: 'arbitrage:get-history',
  },

  // MEV strategy
  MEV: {
    START: 'mev:start',
    STOP: 'mev:stop',
    GET_STATUS: 'mev:get-status',
    GET_CONFIG: 'mev:get-config',
    SET_CONFIG: 'mev:set-config',
    ON_PENDING_TX: 'mev:on-pending-tx',
    ON_MEV_EXECUTED: 'mev:on-mev-executed',
    GET_HISTORY: 'mev:get-history',
  },

  // Price feed / charts
  PRICE: {
    GET_HISTORY: 'price:get-history',
    SUBSCRIBE: 'price:subscribe',
    UNSUBSCRIBE: 'price:unsubscribe',
    ON_PRICE_UPDATE: 'price:on-price-update',
    GET_INDICATORS: 'price:get-indicators',
  },

  // App-level
  APP: {
    GET_VERSION: 'app:get-version',
    GET_SETTINGS: 'app:get-settings',
    SET_SETTINGS: 'app:set-settings',
    MINIMIZE: 'app:minimize',
    MAXIMIZE: 'app:maximize',
    CLOSE: 'app:close',
  },
} as const

// Type helper for channel names
export type IPCChannel = typeof IPC_CHANNELS
