/**
 * Typed SDK client for DeliveryContract
 */

import * as DeliveryTypes from '../types/delivery.types';
import { ContractInvokeOptions } from '../types/common.types';
import { ContractInvoker, address, bool, map, string, symbol, u32, u64 } from './invoker';

export class DeliveryClient {
  private readonly invoker: ContractInvoker;
  private identityInvoker?: ContractInvoker;
  private readonly defaultOptions: ContractInvokeOptions;

  constructor(contractId: string, options: ContractInvokeOptions = {}) {
    this.defaultOptions = { ...options };
    this.invoker = new ContractInvoker(contractId, options);
    if (options.identityContractId) {
      this.identityInvoker = new ContractInvoker(options.identityContractId, options);
    }
  }

  /**
   * Resolve the effective source account for admin operations using the same
   * defaults-and-overrides model as ContractInvoker: per-call options take
   * precedence over constructor defaults.
   */
  private resolveAdminSourceAccount(options?: ContractInvokeOptions): string {
    const sourceAccount = options?.sourceAccount ?? this.defaultOptions.sourceAccount;
    if (!sourceAccount) {
      throw new Error('Admin operation requires a sourceAccount (constructor default or options.sourceAccount)');
    }
    return sourceAccount;
  }

  /**
   * Initialize the delivery contract with escrow and identity contract addresses.
   *
   * Initialization and integration configuration are submitted as two separate
   * transactions. This method is resumable: it queries the current contract
   * state first so that a retry after a partial failure (e.g. the second
   * transaction failing) does not re-invoke `init` and hit `AlreadyInitialized`.
   */
  async init(
    escrowContractId: string,
    identityContractId: string,
    options?: ContractInvokeOptions
  ): Promise<void> {
    const admin = this.resolveAdminSourceAccount(options);
    const effectiveOptions: ContractInvokeOptions = { ...options, sourceAccount: admin };
    this.identityInvoker = new ContractInvoker(identityContractId, effectiveOptions);

    const status = await this.getInitializationStatus(effectiveOptions);

    if (!status.initialized) {
      await this.invoker.call('init', [address(admin), address(escrowContractId)], effectiveOptions);
    }

    if (!status.identityConfigured) {
      await this.invoker.call(
        'set_identity_reputation_contract',
        [address(admin), address(identityContractId)],
        effectiveOptions
      );
    }
  }

  /**
   * Query the current initialization state of the delivery contract so that
   * initialization can be resumed without redeploying or reinitializing.
   */
  async getInitializationStatus(
    options?: ContractInvokeOptions
  ): Promise<DeliveryTypes.DeliveryInitializationStatus> {
    const escrowContract = await this.getEscrowContract(options);
    const identityContract = await this.getIdentityReputationContract(options);
    return {
      initialized: escrowContract !== null,
      escrowContract,
      identityConfigured: identityContract !== null,
      identityContract,
    };
  }

  /**
   * Resume integration configuration after a partial initialization. Safe to
   * call repeatedly; only submits `set_identity_reputation_contract` when the
   * identity contract is not yet wired.
   */
  async configureIdentityReputationContract(
    identityContractId: string,
    options?: ContractInvokeOptions
  ): Promise<void> {
    const admin = this.resolveAdminSourceAccount(options);
    const effectiveOptions: ContractInvokeOptions = { ...options, sourceAccount: admin };
    this.identityInvoker = new ContractInvoker(identityContractId, effectiveOptions);
    const status = await this.getInitializationStatus(effectiveOptions);
    if (status.identityConfigured) {
      return;
    }
    await this.invoker.call(
      'set_identity_reputation_contract',
      [address(admin), address(identityContractId)],
      effectiveOptions
    );
  }

  /**
   * Set the identity reputation contract address (admin only)
   */
  async setIdentityReputationContract(
    identityContractId: string,
    options?: ContractInvokeOptions
  ): Promise<void> {
    const admin = this.resolveAdminSourceAccount(options);
    const effectiveOptions: ContractInvokeOptions = { ...options, sourceAccount: admin };
    this.identityInvoker = new ContractInvoker(identityContractId, effectiveOptions);
    await this.invoker.call(
      'set_identity_reputation_contract',
      [address(admin), address(identityContractId)],
      effectiveOptions
    );
  }

  /**
   * Set the escrow contract address (admin only)
   */
  async setEscrowContract(
    escrowContractId: string,
    options?: ContractInvokeOptions
  ): Promise<void> {
    const admin = this.resolveAdminSourceAccount(options);
    const effectiveOptions: ContractInvokeOptions = { ...options, sourceAccount: admin };
    await this.invoker.call(
      'set_escrow_contract',
      [address(admin), address(escrowContractId)],
      effectiveOptions
    );
  }

  async confirmEscrowContract(options?: ContractInvokeOptions): Promise<void> {
    await this.invoker.call('confirm_escrow_contract', [], options);
  }

  /**
   * Create a new delivery. The authoritative delivery ID is allocated by the
   * contract (DeliveryCounter) and returned; callers do not supply an ID.
   */
  async createDelivery(
    params: DeliveryTypes.CreateDeliveryParams,
    options?: ContractInvokeOptions
  ): Promise<bigint> {
    const metadata = encodeDeliveryMetadata(params.metadata);
    return BigInt(String(await this.invoker.call('create_delivery', [address(params.sender), address(params.recipient), metadata], options)));
  }

  /**
   * Create multiple deliveries in a single batch. IDs are allocated by the
   * contract and returned in order.
   */
  async createDeliveriesBatch(
    params: DeliveryTypes.CreateDeliveriesBatchParams,
    options?: ContractInvokeOptions
  ): Promise<bigint[]> {
    const metadatas = params.deliveries.map((delivery) =>
      encodeDeliveryMetadata(delivery.metadata)
    );
    const result = await this.invoker.call(
      'create_deliveries_batch',
      [address(params.sender), address(params.recipient), metadatas],
      options
    );
    return decodeIds(result);
  }

  /**
   * Assign a driver to a delivery
   */
  async assignDriver(
    params: DeliveryTypes.AssignDriverParams,
    options?: ContractInvokeOptions
  ): Promise<void> {
    await this.invoker.call('assign_driver', [address(params.caller), u64(params.deliveryId), address(params.driver)], options);
  }

  /**
   * Confirm that a delivery has been completed
   */
  async confirmDelivery(
    params: DeliveryTypes.ConfirmDeliveryParams,
    options?: ContractInvokeOptions
  ): Promise<void> {
    await this.invoker.call('confirm_delivery', [address(params.caller), u64(params.deliveryId)], options);
  }

  /**
   * Cancel a delivery
   */
  async cancelDelivery(
    params: DeliveryTypes.CancelDeliveryParams,
    options?: ContractInvokeOptions
  ): Promise<void> {
    await this.invoker.call('cancel_delivery', [address(params.caller), u64(params.deliveryId)], options);
  }

  /**
   * Reclaim a delivery whose underlying escrow has expired. Invokes the
   * escrow contract's `reclaim_expired_escrow` and, on success, transitions
   * the local delivery record to Cancelled. Callable by anyone once the
   * escrow is eligible for reclaim (no caller authorization is required by
   * the contract).
   */
  async reclaimDeliveryExpiredEscrow(
    deliveryId: bigint,
    options?: ContractInvokeOptions
  ): Promise<void> {
    await this.invoker.call('reclaim_delivery_expired_escrow', [u64(deliveryId)], options);
  }

  /**
   * Mark a delivery as in transit
   */
  async markInTransit(
    params: DeliveryTypes.MarkInTransitParams,
    options?: ContractInvokeOptions
  ): Promise<void> {
    await this.invoker.call('mark_in_transit', [address(params.caller), u64(params.deliveryId)], options);
  }

  /**
   * Update metadata for a Pending delivery. Only the original sender may call
   * this, and only while the delivery is s

  /**
   * Mark a delivery `Disputed` to mirror an administrator escrow freeze.
   *
   * **Peer-only.** The contract accepts this call only when `caller` is the
   * configured escrow contract (normally invoked contract-to-contract from
   * the escrow freeze path); any other caller is rejected with
   * `Unauthorized`. Exposed for integration automation, simulation and
   * tests. Valid from `Pending`, `Active`, `InTransit` and `Delivered`; a
   * delivery that is already `Disputed` is left unchanged, and any other
   * state is rejected with `InvalidState`.
   */
  async syncDisputeFromEscrow(
    params: DeliveryTypes.SyncDisputeFromEscrowParams,
    options?: ContractInvokeOptions
  ): Promise<void> {
    assertContractCaller('syncDisputeFromEscrow', params.caller);
    await this.invoker.call(
      'sync_dispute_from_escrow',
      [address(params.caller), address(params.reporter), u64(params.deliveryId)],
      options
    );
  }

  /**
   * Move a delivery from `Disputed` to `Resolved`.
   *
   * **Peer-only.** The contract accepts this call only when `caller` is the
   * configured dispute resolution contract (invoked when a verdict is
   * executed); any other caller is rejected with `Unauthorized`. Also
   * rejected while the escrow is paused, and with `InvalidState` when the
   * delivery is not `Disputed`.
   */
  async resolveDispute(
    params: DeliveryTypes.ResolveDeliveryDisputeParams,
    options?: ContractInvokeOptions
  ): Promise<void> {
    assertContractCaller('resolveDispute', params.caller);
    await this.invoker.call(
      'resolve_dispute',
      [address(params.caller), u64(params.deliveryId)],
      options
    );
  }

  /**
   * Get a delivery record
   */
  async getDelivery(deliveryId: bigint, options?: ContractInvokeOptions): Promise<DeliveryTypes.DeliveryRecord> {
    return decodeDelivery(await this.invoker.call('get_delivery', [u64(deliveryId)], options));
  }

  /**
   * Get the escrow contract address
   */
  async getEscrowContract(options?: ContractInvokeOptions): Promise<string | null> {
    return decodeOptional(await this.invoker.call('get_escrow_contract', [], options));
  }

  /**
   * Set the dispute resolution contract address (admin only).
   */
  async setDisputeResolutionContract(
    disputeResolutionContractId: string,
    options?: ContractInvokeOptions
  ): Promise<void> {
    const admin = options?.sourceAccount;
    if (!admin) {
      throw new Error('setDisputeResolutionContract requires options.sourceAccount as admin');
    }
    await this.invoker.call(
      'set_dispute_resolution_contract',
      [address(admin), address(disputeResolutionContractId)],
      options
    );
  }

  /**
   * Get the dispute resolution contract address
   */
  async getDisputeResolutionContract(options?: ContractInvokeOptions): Promise<string | null> {
    return decodeOptional(await this.invoker.call('get_dispute_resolution_contract', [], options));
  }

  /**
   * Set the identity reputation contract address (admin only)
   */
  async setIdentityContract(
    identityContractId: string,
    options?: ContractInvokeOptions
  ): Promise<void> {
    const admin = options?.sourceAccount;
    if (!admin) {
      throw new Error('setIdentityContract requires options.sourceAccount as admin');
    }
    this.identityInvoker = new ContractInvoker(identityContractId, options);
    await this.invoker.call(
      'set_identity_reputation_contract',
      [address(admin), address(identityContractId)],
      options
    );
  }

  /**
   * Get the identity reputation contract address
   */
  async getIdentityContract(options?: ContractInvokeOptions): Promise<string | null> {
    return decodeOptional(await this.invoker.call('get_identity_reputation_contract', [], options));
  }

  /**
   * Check whether a user has a registered profile in the identity contract.
   *
   * Only a defined not-found response from the identity contract yields
   * `false`. Transport, simulation, authorization, and other RPC failures
   * are propagated to the caller rather than being masked as a missing
   * profile.
   */
  async isUserRegistered(user: string, options?: ContractInvokeOptions): Promise<boolean> {
    if (!this.identityInvoker) {
      throw new Error('Identity contract not configured for DeliveryClient');
    }
    try {
      const result = await this.identityInvoker.call(
        'get_user_profile',
        [address(user)],
        options
      );
      return result !== null && result !== undefined;
    } catch (error) {
      if (isNotFoundError(error)) {
        return false;
      }
      throw error;
    }
  }

  /**
   * Get the current delivery count
   */
  async getDeliveryCount(options?: ContractInvokeOptions): Promise<bigint> {
    return BigInt(String(await this.invoker.call('get_delivery_count', [], options)));
  }

  /**
   * Get the current escrow contract address
   */
  async getEscrowContractAddress(options?: ContractInvokeOptions): Promise<string | null> {
    return decodeOptional(await this.invoker.call('get_escrow_contract', [], options));
  }

  /**
   * Get the current identity contract address
   */
  async getIdentityContractAddress(options?: ContractInvokeOptions): Promise<string | null> {
    return decodeOptional(await this.invoker.call('get_identity_reputation_contract', [], options));
  }

  /**
   * Get the current dispute resolution contract address
   */
  async getDisputeResolutionContractAddress(options?: ContractInvokeOptions): Promise<string | null> {
    return decodeOptional(await this.invoker.call('get_dispute_resolution_contract', [], options));
  }

  /**
   * Get the current admin address
   */
  async getAdmin(options?: ContractInvokeOptions): Promise<string | null> {
    return decodeOptional(await this.invoker.call('get_admin', [], options));
  }

  /**
   * Get the current paused state
   */
  async isPaused(options?: ContractInvokeOptions): Promise<boolean> {
    return Boolean(await this.invoker.call('is_paused', [], options));
  }

  /**
   * Pause the contract (admin only)
   */
  async pause(options?: ContractInvokeOptions): Promise<void> {
    const admin = options?.sourceAccount;
    if (!admin) {
      throw new Error('pause requires options.sourceAccount as admin');
    }
    await this.invoker.call('pause', [address(admin)], options);
  }

  /**
   * Unpause the contract (admin only)
   */
  async unpause(options?: ContractInvokeOptions): Promise<void> {
    const admin = options?.sourceAccount;
    if (!admin) {
      throw new Error('unpause requires options.sourceAccount as admin');
    }
    await this.invoker.call('unpause', [address(admin)], options);
  }

  /**
   * Get the delivery contract version
   */
  async getVersion(options?: ContractInvokeOptions): Promise<string> {
    return String(await this.invoker.call('get_version', [], options));
  }
}

/**
 * Determine whether an error represents a defined not-found response from the
 * identity contract (e.g. `ProviderNotFound` / `UserNotFound`). Transport,
 * simulation, and authorization failures return false so they propagate.
 */
function isNotFoundError(error: unknown): boolean {
  if (!error) {
    return false;
  }
  const message = error instanceof Error ? error.message : String(error);
  const normalized = message.toLowerCase();
  return (
    normalized.includes('providernotfound') ||
    normalized.includes('provider_not_found') ||
    normalized.includes('usernotfound') ||
    normalized.includes('user_not_found') ||
    normalized.includes('not found')
  );
}

function assertContractCaller(method: string, caller: string): void {
  if (!caller) {
    throw new Error(`${method} requires a caller address`);
  }
}

function encodeDeliveryMetadata(deliveryId: bigint, metadata: DeliveryTypes.DeliveryMetadata): unknown {
  return map([
    ['delivery_id', u64(deliveryId)],
    ['sender', address(metadata.sender)],
    ['recipient', address(metadata.recipient)],
    ['driver', metadata.driver ? address(metadata.driver) : address('')],
    ['status', symbol(metadata.status)],
    ['created_at', u64(metadata.createdAt)],
    ['updated_at', u64(metadata.updatedAt)],
    ['notes', string(metadata.notes ?? '')],
    ['priority', u32(metadata.priority ?? 0)],
    ['is_fragile', bool(metadata.isFragile ?? false)],
  ]);
}

function decodeIds(result: unknown): bigint[] {
  if (!Array.isArray(result)) {
    return [];
  }
  return result.map((id) => BigInt(String(id)));
}

function decodeOptional(result: unknown): string | null {
  if (result === null || result === undefined) {
    return null;
  }
  return String(result);
}

function decodeDelivery(result: unknown): DeliveryTypes.DeliveryRecord {
  const record = result as Record<string, unknown>;
  return {
    deliveryId: BigInt(String(record.delivery_id ?? record.deliveryId ?? 0)),
    sender: String(record.sender ?? ''),
    recipient: String(record.recipient ?? ''),
    driver: record.driver ? String(record.driver) : null,
    status: String(record.status ?? ''),
    createdAt: BigInt(String(record.created_at ?? record.createdAt ?? 0)),
    updatedAt: BigInt(String(record.updated_at ?? record.updatedAt ?? 0)),
    notes: String(record.notes ?? ''),
    priority: Number(record.priority ?? 0),
    isFragile: Boolean(record.is_fragile ?? record.isFragile ?? false),
  };
}
