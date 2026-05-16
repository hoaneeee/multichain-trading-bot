import { ethers } from 'ethers'
import type { IChainAdapter } from './base.adapter'
import type { ConnectionStatus } from '@shared/types/chain.types'

export class EVMAdapter implements IChainAdapter {
  readonly chainId: number
  readonly name: string
  readonly isEVM = true
  private provider: ethers.JsonRpcProvider | null = null
  private status: ConnectionStatus = 'disconnected'
  private latency: number | null = null
  public currentRpcUrl: string = ''

  constructor(chainId: number, name: string) {
    this.chainId = chainId
    this.name = name
  }

  async connect(rpcUrl: string): Promise<void> {
    this.status = 'connecting'
    try {
      const startTime = Date.now()
      this.provider = new ethers.JsonRpcProvider(rpcUrl, this.chainId, { staticNetwork: true, batchMaxCount: 1 })
      await this.provider.getBlockNumber()
      this.latency = Date.now() - startTime
      this.status = 'connected'
      this.currentRpcUrl = rpcUrl
      console.log(`[${this.name}] Connected via ${rpcUrl} (${this.latency}ms)`)
    } catch (error) {
      this.status = 'error'
      this.provider = null
      console.error(`[${this.name}] Connection failed:`, error)
      throw error
    }
  }

  async disconnect(): Promise<void> {
    if (this.provider) { this.provider.destroy(); this.provider = null }
    this.status = 'disconnected'
    this.latency = null
  }

  getStatus(): ConnectionStatus { return this.status }
  getLatency(): number | null { return this.latency }
  getProvider(): ethers.JsonRpcProvider | null { return this.provider }

  async getBlockNumber(): Promise<number> {
    if (!this.provider) throw new Error(`${this.name} not connected`)
    return this.provider.getBlockNumber()
  }

  async getBalance(address: string): Promise<string> {
    if (!this.provider) throw new Error(`${this.name} not connected`)
    const balance = await this.provider.getBalance(address)
    return ethers.formatEther(balance)
  }

  async getGasPrice(): Promise<string> {
    if (!this.provider) throw new Error(`${this.name} not connected`)
    const feeData = await this.provider.getFeeData()
    return feeData.gasPrice ? ethers.formatUnits(feeData.gasPrice, 'gwei') : '0'
  }

  async sendTransaction(signedTx: string): Promise<string> {
    if (!this.provider) throw new Error(`${this.name} not connected`)
    const response = await this.provider.broadcastTransaction(signedTx)
    return response.hash
  }

  async estimateGas(tx: ethers.TransactionRequest): Promise<string> {
    if (!this.provider) throw new Error(`${this.name} not connected`)
    const gas = await this.provider.estimateGas(tx)
    return gas.toString()
  }

  createSigner(privateKey: string): ethers.Wallet {
    if (!this.provider) throw new Error(`${this.name} not connected`)
    return new ethers.Wallet(privateKey, this.provider)
  }

  /**
   * Get ERC20 token balances for common tokens on this chain.
   * Returns array of { address, symbol, name, decimals, balance, balanceFormatted }
   */
  async getERC20Balances(walletAddress: string): Promise<Array<{
    address: string; symbol: string; name: string; decimals: number;
    balance: string; balanceFormatted: string;
  }>> {
    if (!this.provider) return []

    const ERC20_ABI = [
      'function balanceOf(address) view returns (uint256)',
      'function symbol() view returns (string)',
      'function name() view returns (string)',
      'function decimals() view returns (uint8)',
    ]

    // Common tokens per chain
    const COMMON_TOKENS: Record<number, Array<{ address: string; symbol: string; name: string; decimals: number }>> = {
      // BSC
      56: [
        { address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', symbol: 'WBNB', name: 'Wrapped BNB', decimals: 18 },
        { address: '0x55d398326f99059fF775485246999027B3197955', symbol: 'USDT', name: 'Tether USD', decimals: 18 },
        { address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', symbol: 'USDC', name: 'USD Coin', decimals: 18 },
        { address: '0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56', symbol: 'BUSD', name: 'Binance USD', decimals: 18 },
        { address: '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82', symbol: 'CAKE', name: 'PancakeSwap', decimals: 18 },
        { address: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8', symbol: 'ETH', name: 'Ethereum Token', decimals: 18 },
      ],
      // Ethereum
      1: [
        { address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18 },
        { address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', symbol: 'USDT', name: 'Tether USD', decimals: 6 },
        { address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', name: 'USD Coin', decimals: 6 },
        { address: '0x6B175474E89094C44Da98b954EedeAC495271d0F', symbol: 'DAI', name: 'Dai Stablecoin', decimals: 18 },
        { address: '0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984', symbol: 'UNI', name: 'Uniswap', decimals: 18 },
      ],
      // Polygon
      137: [
        { address: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270', symbol: 'WMATIC', name: 'Wrapped MATIC', decimals: 18 },
        { address: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', symbol: 'USDT', name: 'Tether USD', decimals: 6 },
        { address: '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174', symbol: 'USDC', name: 'USD Coin', decimals: 6 },
        { address: '0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18 },
      ],
      // Base
      8453: [
        { address: '0x4200000000000000000000000000000000000006', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18 },
        { address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', symbol: 'USDC', name: 'USD Coin', decimals: 6 },
      ],
    }

    const tokens = COMMON_TOKENS[this.chainId] || []
    const results: Array<{
      address: string; symbol: string; name: string; decimals: number;
      balance: string; balanceFormatted: string;
    }> = []

    // Query all balances in parallel
    const balancePromises = tokens.map(async (token) => {
      try {
        const contract = new ethers.Contract(token.address, ERC20_ABI, this.provider!)
        const balance: bigint = await contract.balanceOf(walletAddress)
        if (balance > 0n) {
          return {
            address: token.address,
            symbol: token.symbol,
            name: token.name,
            decimals: token.decimals,
            balance: balance.toString(),
            balanceFormatted: ethers.formatUnits(balance, token.decimals),
          }
        }
        return null
      } catch {
        return null
      }
    })

    const settled = await Promise.allSettled(balancePromises)
    for (const result of settled) {
      if (result.status === 'fulfilled' && result.value) {
        results.push(result.value)
      }
    }

    return results
  }
}
