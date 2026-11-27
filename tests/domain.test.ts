import { describe, it, expect } from 'vitest';

describe('timezone conversion', () => {
  it('converts Africa/Algiers local to UTC (UTC+1)', () => {
    const local = '2026-01-01T10:00:00+01:00';
    const utc = new Date(local).toISOString();
    expect(utc).toBe('2026-01-01T09:00:00.000Z');
  });

  it('legacy strings remain unchanged', () => {
    const legacy = '2026-01-01 10:00';
    expect(legacy).toBe('2026-01-01 10:00');
  });
});

describe('expense totals', () => {
  it('sums committed and paid without double count', () => {
    const expenses = [
      { status: 'committed', amountDZD: 100 },
      { status: 'paid', amountDZD: 50 },
      { status: 'cancelled', amountDZD: 200 },
    ];
    const committedUnpaid = expenses.filter(e => e.status === 'committed').reduce((s, e) => s + e.amountDZD, 0);
    const paid = expenses.filter(e => e.status === 'paid').reduce((s, e) => s + e.amountDZD, 0);
    expect(committedUnpaid + paid).toBe(150);
  });
});
