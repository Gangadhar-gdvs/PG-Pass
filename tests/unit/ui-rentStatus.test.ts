import { describe, it, expect } from 'vitest';
import { isOwed, balanceDuePaise } from '@/lib/client/rentStatus';

describe('isOwed', () => {
  it('pending and verify bills are owed', () => {
    expect(isOwed({ status: 'pending' })).toBe(true);
    expect(isOwed({ status: 'verify' })).toBe(true);
  });
  it('paid and cancelled bills are never owed', () => {
    expect(isOwed({ status: 'paid' })).toBe(false);
    expect(isOwed({ status: 'cancelled' })).toBe(false);
  });
  it('no record means nothing owed', () => {
    expect(isOwed(undefined)).toBe(false);
    expect(isOwed(null)).toBe(false);
  });
});

describe('balanceDuePaise', () => {
  it('is due minus already paid after a part payment', () => {
    expect(balanceDuePaise({ status: 'pending', amountDuePaise: 1_000_000, amountPaidPaise: 400_000 })).toBe(600_000);
  });
  it('never goes negative on overpayment', () => {
    expect(balanceDuePaise({ status: 'pending', amountDuePaise: 500_000, amountPaidPaise: 600_000 })).toBe(0);
  });
  it('is zero for paid and cancelled bills', () => {
    expect(balanceDuePaise({ status: 'paid', amountDuePaise: 800_000, amountPaidPaise: 800_000 })).toBe(0);
    expect(balanceDuePaise({ status: 'cancelled', amountDuePaise: 800_000, amountPaidPaise: 0 })).toBe(0);
  });
  it('treats missing amounts as zero', () => {
    expect(balanceDuePaise({ status: 'pending' })).toBe(0);
    expect(balanceDuePaise({ status: 'pending', amountDuePaise: 800_000 })).toBe(800_000);
  });
});
