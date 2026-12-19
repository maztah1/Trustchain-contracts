import { Keypair } from '@stellar/stellar-sdk';

/**
 * Common types shared across Trustchain-contracts
 */

export enum EscrowStatus {
  Locked = 'Locked',
  Holdback = 'Holdback',
  Released = 'Released',
  Refunded = 'Refunded',
  Paused = 'Paused',
  Split = 'Split',
}

export enum DeliveryStatus {
  Pending = 'Pending',
  Active = 'Active',
  InTransit = 'InTransit',
  Delivered = 'Delivered',
  Disputed = 'Disputed',
  Cancelled = 'Cancelled',
}

export enum DisputeStatus {
  Open = 'Open',
  ResolvedRefund = 'ResolvedRefund',
  ResolvedPayout = 'ResolvedPayout',
  Split = 'Split',
}

export enum DriverTier {
  Bronze = 'Bronze',
  Silver = 'Silver',
  Gold = 'Gold',
}

export enum DriverFleetStatus {
  Pending = 'Pending',
  Active = 'Active',
  Removed = 'Removed',
  /**
   * Invited, but the acceptance window elapsed before the driver accepted.
   * Distinct from `null` (never invited). The fleet may re-invite the driver.
   */
  Expired = 'Expired',
}

/** Mirrors the contract's `DriverStatus` enum in `shared_types`. */
export enum DriverStatus {
  Active = 'Active',
  Suspended = 'Suspended',
}

/**
 * Decode a raw driver-status value into a known `DriverStatus` variant.
 *
 * Fails closed: only explicitly supported variants decode; any other value
 * (including `null`, malformed strings, or future variants) throws rather than
 * being interpreted as an active driver.
 */
export function decodeDriverStatus(value: unknown): DriverStatus {
  switch (value) {
    case DriverStatus.Active:
      return DriverStatus.Active;
    case DriverStatus.Suspended:
      return DriverStatus.Suspended;
    default:
      throw new Error(`Unknown driver status: ${String(value)}`);
  }
}

export interface ProtocolConfig {
  token: string;
  platformFeeBps: number;
  protocolVersion: number;
  slippageToleranceBps: number;
}

export interface EscrowRecord {
  deliveryId: bigint;
  sender: string;
  recipient: string;
  driver: string;
  token: string;
  amount: bigint;
  status: EscrowStatus;
  createdAt: number;
  expiresAt?: number;
  disputedBy?: string;
  disputedAt?: number;
  fleetId?: bigint;
  /**
   * Timestamp at which the escrow entered the `Holdback` state, used together
   * with the configured holdback window to decide when
   * `release_expired_holdback` becomes available.
   */
  holdbackStartedAt?: number;
}

export interface PartyAddresses {
  sender: string;
  driver: string;
  recipient: string;
}

export interface DriverProfile {
  address: string;
  deliveriesCompleted: number;
  reputationScore: number;
  registeredAt: number;
  kycVerified: boolean;
  /**
   * Lifecycle status of the driver, mirroring the contract's `DriverStatus`.
   * `Active` on registration, `Suspended` after an admin `suspend_driver`.
   */
  status: DriverStatus;
}

export interface UserProfile {
  address: string;
  registeredAt: number;
}

export interface ReputationConfig {
  basePoints: number;
  heavyCargoPoints: number;
  fragilePoints: number;
}

export interface FleetProfile {
  fleetId: bigint;
  owner: string;
  treasury: string;
  totalActiveDrivers: number;
  signers: string[];
  signatureThreshold: number;
  active: boolean;
}

export interface PendingTreasuryChange {
  treasury: string;
  activatesAt: number;
}

export interface EvidenceEntry {
  submitter: string;
  hash: string;
}

export interface DisputeCase {
  deliveryId: bigint;
  status: DisputeStatus;
  raisedAt: number;
  raisedBy: string;
  evidenceHashes: EvidenceEntry[];
  resolvedAt?: number;
  resolvedBy?: string;
}

export interface TrustchainError {
  code: number;
  message: string;
}

export const ErrorCodes = {
  Unauthorized: 1,
  AlreadyInitialized: 2,
  NotInitialized: 3,
  DeliveryNotFound: 4,
  InvalidState: 5,
  InsufficientFunds: 6,
  DuplicateDelivery: 8,
  ProviderNotFound: 9,
  ProtocolPaused: 11,
  LimitExceeded: 12,
  TimelockNotElapsed: 13,
  NoPendingContractChange: 14,
  ContractChangeTimelockNotElapsed: 15,
} as const;

export interface ContractInvokeOptions {
  networkPassphrase?: string;
  serverUrl?: string;
  /** RPC request timeout in milliseconds. */
  timeout?: number;
  timeoutSeconds?: number;
  /** Initial delay between transaction status polls, in milliseconds. */
  pollingIntervalMs?: number;
  /** Maximum delay between transaction status polls, in milliseconds. */
  pollingMaxIntervalMs?: number;
  /** Maximum time to wait for a submitted transaction, in milliseconds. */
  pollingTimeoutMs?: number;
  /** Abort an in-progress transaction status wait. */
  signal?: AbortSignal;
  /** Extend persistent storage entries whose remaining TTL is at or below this ledger count. */
  ttlThresholdLedgers?: number;
  /** Minimum TTL, in ledgers, for entries selected for extension. */
  ttlExtendToLedgers?: number;
  fee?: string;
  sourceAccount?: string;
  signer?: Keypair;
  identityContractId?: string;
}
