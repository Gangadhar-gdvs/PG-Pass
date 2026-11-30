import { describe, it, expect } from 'vitest';
import { redactValue, sanitizeObject } from '@/lib/server/monitoring/logger';
import { validateEmail, validatePassword } from '@/lib/security';

describe('PII Masking & Log Sanitization (DPDP Compliance)', () => {
  it('masks Indian phone numbers showing only last 4 digits', () => {
    expect(redactValue('phone', '9876543210')).toBe('******3210');
    expect(redactValue('contactPhone', '+919876543210')).toBe('********3210');
    expect(redactValue('phone', '123')).toBe('***');
  });

  it('redacts sensitive credentials and tokens in logs', () => {
    const raw = {
      user: 'tenant_1',
      phone: '9876543210',
      token: 'secret_token_abc123',
      apiKey: 'key_xyz',
      password: 'super_secret_password',
      creditCard: '1234-5678-9012-3456',
      normalField: 'all good',
    };

    const sanitized = sanitizeObject(raw);

    expect(sanitized.phone).toBe('******3210');
    expect(sanitized.token).toBe('[REDACTED]');
    expect(sanitized.apiKey).toBe('[REDACTED]');
    expect(sanitized.password).toBe('[REDACTED]');
    expect(sanitized.creditCard).toBe('[REDACTED]');
    expect(sanitized.normalField).toBe('all good');
  });

  it('recursively sanitizes nested objects', () => {
    const nested = {
      meta: {
        pin: '1234',
        details: {
          clientPhone: '9988776655',
        },
      },
    };

    const sanitized = sanitizeObject(nested) as {
      meta: { pin: string; details: { clientPhone: string } };
    };
    expect(sanitized.meta.pin).toBe('[REDACTED]');
    expect(sanitized.meta.details.clientPhone).toBe('******6655');
  });
});

describe('Auth Email & Password Validation', () => {
  it('validates email format and trims whitespace', () => {
    expect(validateEmail('  owner@pgpass.in ').valid).toBe(true);
    expect(validateEmail('  owner@pgpass.in ').cleaned).toBe('owner@pgpass.in');
    expect(validateEmail('not-an-email').valid).toBe(false);
    expect(validateEmail('').valid).toBe(false);
  });

  it('enforces strong password rules on signup while rejecting <6 chars on signin', () => {
    expect(validatePassword('12345', 'signin').valid).toBe(false);
    expect(validatePassword('legacy6', 'signin').valid).toBe(true);

    expect(validatePassword('weakpass', 'signup').valid).toBe(false);
    expect(validatePassword('Weakpass1', 'signup').valid).toBe(false); // missing symbol
    expect(validatePassword('Weak pass1!', 'signup').valid).toBe(false); // spaces disallowed
    expect(validatePassword('E2e@PgPass2026', 'signup').valid).toBe(true);
  });
});
