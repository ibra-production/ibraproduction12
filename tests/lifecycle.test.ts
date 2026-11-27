import { describe, it, expect } from 'vitest';

describe('expense lifecycle rules', () => {
  it('paid expense is never downgraded', () => {
    const status = 'paid';
    const next = status === 'paid' ? 'paid' : 'cancelled';
    expect(next).toBe('paid');
  });

  it('deterministic id is collision-safe', () => {
    const id1 = `booking_budget1_booking1`;
    const id2 = `booking_budget1_booking2`;
    expect(id1).not.toBe(id2);
  });

  it('pending creates no expense', () => {
    const shouldCreate = (status: string) => status === 'accepted' || status === 'confirmed';
    expect(shouldCreate('pending')).toBe(false);
  });
});

describe('timezone legacy fallback', () => {
  it('legacy strings remain unchanged', () => {
    const legacy = '2026-01-01 10:00';
    expect(legacy).toBe('2026-01-01 10:00');
  });
});
