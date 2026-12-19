import { DeliveryErrorCode, DeliveryErrorCodes } from '../types/delivery.types';

/**
 * Canonical error name map for the delivery contract.
 *
 * Every entry must correspond to a variant in the current Rust contract enums
 * (`contracts/delivery_contract/lib.rs` and `contracts/shared_types/lib.rs`).
 * Stale names from removed variants must not be listed here.
 */
export const ERROR_NAMES: Record<number, string> = {
  [DeliveryErrorCode.None]: 'None',
  [DeliveryErrorCode.Unauthorized]: 'Unauthorized',
  [DeliveryErrorCode.InvalidState]: 'InvalidState',
  [DeliveryErrorCode.InvalidInput]: 'InvalidInput',
  [DeliveryErrorCode.NotFound]: 'NotFound',
  [DeliveryErrorCode.AlreadyExists]: 'AlreadyExists',
  [DeliveryErrorCode.InsufficientFunds]: 'InsufficientFunds',
  [DeliveryErrorCode.DeadlinePassed]: 'DeadlinePassed',
  [DeliveryErrorCode.NotAllowed]: 'NotAllowed',
};

/**
 * Resolve a numeric error code to its canonical name.
 * Falls back to the shared DeliveryErrorCodes map, then to 'Unknown'.
 */
export function getErrorName(code: number): string {
  return ERROR_NAMES[code] ?? DeliveryErrorCodes[code] ?? 'Unknown';
}

/**
 * Identify the emitting contract for a given error code where possible.
 */
export function getErrorContract(code: number): 'delivery_contract' | 'shared_types' | undefined {
  if (code === DeliveryErrorCode.InvalidState) {
    return 'shared_types';
  }
  if (code in ERROR_NAMES) {
    return 'delivery_contract';
  }
  return undefined;
}
