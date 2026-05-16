import type { ConnectionStatus } from '@shared/types/chain.types'

export interface IChainAdapter {
  readonly chainId: number
  readonly name: string
  readonly isEVM: boolean
  connect(rpcUrl: string): Promise<void>
  disconnect(): Promise<void>
  getStatus(): ConnectionStatus
  getBlockNumber(): Promise<number>
  getBalance(address: string): Promise<string>
  getGasPrice(): Promise<string>
  sendTransaction(signedTx: string): Promise<string>
  estimateGas(tx: any): Promise<string>
  getLatency(): number | null
}
