import { config } from './config';

/**
 * Strict Security & Validation Helpers
 */

export const PASSWORD_RULES = [
  { id: 'length', label: '8+ chars', test: (p: string) => p.length >= 8 },
  { id: 'upper', label: 'Uppercase', test: (p: string) => /[A-Z]/.test(p) },
  { id: 'lower', label: 'Lowercase', test: (p: string) => /[a-z]/.test(p) },
  { id: 'number', label: 'Number', test: (p: string) => /\d/.test(p) },
  { id: 'symbol', label: 'Symbol', test: (p: string) => /[^A-Za-z0-9\s]/.test(p) },
] as const;

export function validateEmail(email: string): { valid: boolean; cleaned: string; error?: string } {
  const cleaned = email.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
    return { valid: false, cleaned, error: 'Please enter a valid email address' };
  }
  return { valid: true, cleaned };
}

export function validatePassword(
  password: string,
  mode: 'signin' | 'signup'
): { valid: boolean; error?: string; checks: Array<{ id: string; label: string; met: boolean }> } {
  const checks = PASSWORD_RULES.map((r) => ({ id: r.id, label: r.label, met: r.test(password) }));
  if (!password) {
    return { valid: false, error: 'Please enter your password', checks };
  }
  if (mode === 'signin') {
    if (password.length < 6) {
      return { valid: false, error: 'Password must be at least 6 characters', checks };
    }
    return { valid: true, checks };
  }
  if (/\s/.test(password)) {
    return { valid: false, error: 'Password cannot contain spaces', checks };
  }
  const unmet = checks.filter((c) => !c.met).map((c) => c.label.toLowerCase());
  if (unmet.length > 0) {
    return {
      valid: false,
      error: `Password must include: ${unmet.join(', ')}`,
      checks,
    };
  }
  return { valid: true, checks };
}

export function sanitizeText(input: string, maxLength: number = 200): string {
  if (!input) return '';
  return input
    .replace(/[<>]/g, '') // Strip script injection tags
    .trim()
    .slice(0, maxLength);
}

export function validatePhone(phone: string): { valid: boolean; cleaned: string; error?: string } {
  const cleaned = phone.replace(/\D/g, '');
  const tenDigits = cleaned.length > 10 && cleaned.startsWith('91') ? cleaned.slice(-10) : cleaned;

  if (!config.security.phoneRegex.test(tenDigits)) {
    return {
      valid: false,
      cleaned: tenDigits,
      error: 'Please enter a valid 10-digit Indian mobile number (e.g. 9876543210)',
    };
  }

  return { valid: true, cleaned: tenDigits };
}


export function validateUpi(upi: string): { valid: boolean; formatted: string; error?: string } {
  const formatted = upi.trim().toLowerCase();
  if (!config.security.upiRegex.test(formatted)) {
    return {
      valid: false,
      formatted,
      error: 'Invalid UPI ID format. Expected format: username@bank (e.g., name@okicici)',
    };
  }
  return { valid: true, formatted };
}

export function validateFileUpload(file: File): { valid: boolean; error?: string } {
  if (!file) {
    return { valid: false, error: 'No file selected' };
  }

  // Verify file size limit
  if (file.size > config.security.maxUploadSizeBytes) {
    return {
      valid: false,
      error: `File size exceeds ${(config.security.maxUploadSizeBytes / (1024 * 1024)).toFixed(0)}MB limit. Please choose a smaller photo.`,
    };
  }

  // Verify mime type
  const allowedTypes: readonly string[] = config.security.allowedImageMimeTypes;
  if (!allowedTypes.includes(file.type)) {
    return {
      valid: false,
      error: 'Invalid file format. Only JPEG, PNG, and WebP images are allowed.',
    };
  }

  return { valid: true };
}
