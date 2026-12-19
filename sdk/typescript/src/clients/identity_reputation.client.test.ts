import { describe, expect, it } from 'vitest';
import { decodeDriverStatus } from './identity_reputation.client';
import { DriverStatus } from '../types/common.types';

describe('decodeDriverStatus', () => {
  it('decodes known Active status', () => {
    expect(decodeDriverStatus('Active')).toBe(DriverStatus.Active);
  });

  it('decodes known Suspended status', () => {
    expect(decodeDriverStatus('Suspended')).toBe(DriverStatus.Suspended);
  });

  it('rejects null', () => {
    expect(() => decodeDriverStatus(null)).toThrow();
  });

  it('rejects unknown status values', () => {
    expect(() => decodeDriverStatus('Unknown')).toThrow();
    expect(() => decodeDriverStatus('active')).toThrow();
    expect(() => decodeDriverStatus('')).toThrow();
    expect(() => decodeDriverStatus(undefined)).toThrow();
  });
});
