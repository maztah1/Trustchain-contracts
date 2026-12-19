export enum SettlementError {
  SwapNotImplemented = 1,
  InvalidSettlementAmount = 2,
  SettlementAlreadyExecuted = 3,
  InvalidSettlementRecipient = 4,
  SettlementExpired = 5,
  InvalidSettlementToken = 6,
  InvalidPreference = 7,
  InvalidPreferenceToken = 8,
  SwapAlreadySettled = 9,
  PreferenceMismatch = 10,
  InvalidSwapRecipient = 11,
}

export const SETTLEMENT_ERROR_MESSAGES: Record<SettlementError, string> = {
  [SettlementError.SwapNotImplemented]: 'Swap settlement is not implemented',
  [SettlementError.InvalidSettlementAmount]: 'Invalid settlement amount',
  [SettlementError.SettlementAlreadyExecuted]: 'Settlement has already been executed',
  [SettlementError.InvalidSettlementRecipient]: 'Invalid settlement recipient',
  [SettlementError.SettlementExpired]: 'Settlement has expired',
  [SettlementError.InvalidSettlementToken]: 'Invalid settlement token',
  [SettlementError.InvalidPreference]: 'Invalid settlement preference',
  [SettlementError.InvalidPreferenceToken]: 'Invalid preference token',
  [SettlementError.SwapAlreadySettled]: 'Swap has already been settled',
  [SettlementError.PreferenceMismatch]: 'Settlement preference does not match',
  [SettlementError.InvalidSwapRecipient]: 'Invalid swap recipient',
};

export function getSettlementErrorMessage(code: number): string {
  return (
    SETTLEMENT_ERROR_MESSAGES[code as SettlementError] ??
    `Unknown settlement error (${code})`
  );
}
