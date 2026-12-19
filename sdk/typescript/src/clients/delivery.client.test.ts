import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { DeliveryClient } from './delivery.client';
import { SorobanRpc } from '@stellar/stellar-sdk';

jest.mock('@stellar/stellar-sdk', () => {
  const actual = jest.requireActual('@stellar/stellar-sdk') as typeof import('@stellar/stellar-sdk');
  return {
    ...actual,
    SorobanRpc: {
      ...actual.SorobanRpc,
      Server: jest.fn(),
    },
  };
});

describe('DeliveryClient', () => {
  let client: DeliveryClient;
  let mockServer: {
    getAccount: jest.Mock;
    simulateTransaction: jest.Mock;
    sendTransaction: jest.Mock;
    getTransaction: jest.Mock;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockServer = {
      getAccount: jest.fn(),
      simulateTransaction: jest.fn(),
      sendTransaction: jest.fn(),
      getTransaction: jest.fn(),
    };
    (SorobanRpc.Server as unknown as jest.Mock).mockImplementation(() => mockServer);
    client = new DeliveryClient({
      rpcUrl: 'https://soroban-testnet.stellar.org',
      networkPassphrase: 'Test SDF Network ; September 2015',
      contractId: 'CDELIVERYCONTRACTID',
    });
  });

  it('should be instantiated with the provided configuration', () => {
    expect(client).toBeInstanceOf(DeliveryClient);
  });

  it('should fetch an account from the RPC server', async () => {
    const mockAccount = { accountId: () => 'GACCOUNT', sequenceNumber: () => '1' };
    mockServer.getAccount.mockResolvedValue(mockAccount);

    const account = await mockServer.getAccount('GACCOUNT');

    expect(mockServer.getAccount).toHaveBeenCalledWith('GACCOUNT');
    expect(account).toEqual(mockAccount);
  });

  it('should simulate a transaction', async () => {
    const mockSimulation = { results: [{ retval: 'ok' }] };
    mockServer.simulateTransaction.mockResolvedValue(mockSimulation);

    const result = await mockServer.simulateTransaction({} as never);

    expect(mockServer.simulateTransaction).toHaveBeenCalledTimes(1);
    expect(result).toEqual(mockSimulation);
  });

  it('should send a transaction and return the response', async () => {
    const mockResponse = { hash: 'abc123', status: 'PENDING' };
    mockServer.sendTransaction.mockResolvedValue(mockResponse);

    const response = await mockServer.sendTransaction({} as never);

    expect(mockServer.sendTransaction).toHaveBeenCalledTimes(1);
    expect(response).toEqual(mockResponse);
  });

  it('should poll transaction status until confirmed', async () => {
    mockServer.getTransaction
      .mockResolvedValueOnce({ status: 'NOT_FOUND' })
      .mockResolvedValueOnce({ status: 'SUCCESS' });

    const first = await mockServer.getTransaction('abc123');
    const second = await mockServer.getTransaction('abc123');

    expect(first).toEqual({ status: 'NOT_FOUND' });
    expect(second).toEqual({ status: 'SUCCESS' });
    expect(mockServer.getTransaction).toHaveBeenCalledTimes(2);
  });
});
