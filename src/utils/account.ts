/**
 * Account identity validation.
 *
 * Account email addresses are intentionally restricted to Gmail, Yahoo and
 * Outlook. This blocks temporary/disposable mailbox providers and any domain
 * that is not explicitly approved. Add a domain only after deciding it is a
 * provider the institution wants to accept.
 */

const ALLOWED_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.in',
  'yahoo.co.uk',
  'yahoo.in',
  'outlook.com',
  'outlook.in',
]);

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const EMAIL_POLICY_HINT = 'Use a Gmail, Yahoo or Outlook email address.';

export const EMAIL_POLICY_ERROR =
  'Use a Gmail, Yahoo or Outlook email address. Other providers, academic domains and temporary/disposable email services are not accepted.';

export const MOBILE_POLICY_HINT =
  'Include the country code when outside India. Spaces, hyphens and brackets are ignored.';

export function normalizeEmailAddress(value: string): string {
  return value.trim().toLowerCase();
}

export function normalizeMobileNumber(value: string): string {
  // Canonical form keeps a single leading `+` and digits only. A number
  // entered without `+` is still stored with one so `+91...` and `91...`
  // cannot become two different accounts.
  const digits = value.replace(/\D/g, '');
  return digits ? `+${digits}` : '';
}

export function isAllowedEmailDomain(domain: string): boolean {
  return ALLOWED_EMAIL_DOMAINS.has(domain.trim().toLowerCase());
}

/** Returns a user-facing error, or `null` when the email is acceptable. */
export function validateEmailAddress(value: string): string | null {
  const email = normalizeEmailAddress(value);
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
    return 'Enter a valid email address.';
  }

  const domain = email.slice(email.lastIndexOf('@') + 1);
  if (!isAllowedEmailDomain(domain)) {
    return EMAIL_POLICY_ERROR;
  }

  return null;
}

/** Returns a user-facing error, or `null` when the mobile number is acceptable. */
export function validateMobileNumber(value: string): string | null {
  const mobile = normalizeMobileNumber(value);
  if (!/^\+?[0-9]{10,15}$/.test(mobile)) {
    return 'Enter a valid mobile number with 10–15 digits, optionally prefixed with +.';
  }
  return null;
}
