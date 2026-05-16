import { ChainId } from '@shared/types/chain.types'
import { CHAIN_CONFIGS, TESTNET_CONFIGS } from '@shared/constants/chains'
import { EVMAdapter } from './evm.adapter'
import { SolanaAdapter } from './solana.adapter'
import type { IChainAdapter } from './base.adapter'
import type { ConnectionStatus } from '@shared/types/chain.types'

export interface ChainStatusInfo {
  chainId: number
  name: string
  status: ConnectionStatus
  latency: number | null
  blockNumber: number | null
  gasPrice: string | null
  rpcUrl?: string
}

class ChainManager {
  private adapters = new Map<number, IChainAdapter>()
  private useTestnet = false

  constructor() {
    this.adapters.set(ChainId.ETHEREUM, new EVMAdapter(ChainId.ETHEREUM, 'Ethereum'))
    this.adapters.set(ChainId.BSC, new EVMAdapter(ChainId.BSC, 'BSC'))
    this.adapters.set(ChainId.POLYGON, new EVMAdapter(ChainId.POLYGON, 'Polygon'))
    this.adapters.set(ChainId.BASE, new EVMAdapter(ChainId.BASE, 'Base'))
    this.adapters.set(ChainId.SOLANA, new SolanaAdapter())
  }

  setTestnetMode(enabled: boolean): void { this.useTestnet = enabled }

  private getConfig(chainId: ChainId) {
    if (this.useTestnet && TESTNET_CONFIGS[chainId]) return TESTNET_CONFIGS[chainId]!
    return CHAIN_CONFIGS[chainId]
  }

  async connect(chainId: number, customRpcUrl?: string): Promise<void> {
    const adapter = this.adapters.get(chainId)
    if (!adapter) throw new Error(`Unsupported chain: ${chainId}`)
    const config = this.getConfig(chainId as ChainId)
    await adapter.connect(customRpcUrl || config.rpcUrl)
  }

  async disconnect(chainId: number): Promise<void> {
    const adapter = this.adapters.get(chainId)
    if (adapter) await adapter.disconnect()
  }

  async connectAll(): Promise<void> {
    const results = await Promise.allSettled([
      this.connect(ChainId.ETHEREUM), this.connect(ChainId.BSC),
      this.connect(ChainId.POLYGON), this.connect(ChainId.BASE),
      this.connect(ChainId.SOLANA),
    ])
    const chains = [ChainId.ETHEREUM, ChainId.BSC, ChainId.POLYGON, ChainId.BASE, ChainId.SOLANA]
    results.forEach((r, i) => {
      if (r.status === 'rejected') console.warn(`[ChainManager] Failed to connect ${chains[i]}:`, r.reason?.message)
    })
  }

  async disconnectAll(): Promise<void> {
    await Promise.allSettled(Array.from(this.adapters.values()).map(a => a.disconnect()))
  }

  getAdapter(chainId: number): IChainAdapter | undefined { return this.adapters.get(chainId) }
  getEVMAdapter(chainId: number): EVMAdapter | undefined {
    const a = this.adapters.get(chainId)
    return a?.isEVM ? a as EVMAdapter : undefined
  }
  getSolanaAdapter(): SolanaAdapter | undefined {
    const a = this.adapters.get(ChainId.SOLANA)
    return a && !a.isEVM ? a as SolanaAdapter : undefined
  }

  async getBalance(chainId: number, address: string): Promise<string> {
    const adapter = this.adapters.get(chainId)
    if (!adapter) throw new Error(`Unsupported chain: ${chainId}`)
    return adapter.getBalance(address)
  }

  async getAllStatus(): Promise<ChainStatusInfo[]> {
    const statuses: ChainStatusInfo[] = []
    for (const [chainId, adapter] of this.adapters) {
      const status = adapter.getStatus()
      let blockNumber: number | null = null
      let gasPrice: string | null = null
      if (status === 'connected') {
        try { blockNumber = await adapter.getBlockNumber(); gasPrice = await adapter.getGasPrice() } catch {}
      }
      // Include current RPC URL
      const config = this.getConfig(chainId as ChainId)
      const rpcUrl = (adapter as any).currentRpcUrl || config?.rpcUrl || ''
      statuses.push({ chainId, name: adapter.name, status, latency: adapter.getLatency(), blockNumber, gasPrice, rpcUrl })
    }
    return statuses
  }
}

export const chainManager = new ChainManager()
