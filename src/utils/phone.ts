export interface CountryPhoneRule {
  dialCode: string;
  iso: string;
  name: string;
  minDigits: number;
  maxDigits: number;
  example: string;
}

export const COUNTRY_PHONE_RULES: CountryPhoneRule[] = [
  { dialCode: '+91', iso: 'IN', name: 'India', minDigits: 10, maxDigits: 10, example: '9876543210' },
  { dialCode: '+1', iso: 'US', name: 'US / Canada', minDigits: 10, maxDigits: 10, example: '4155550199' },
  { dialCode: '+44', iso: 'GB', name: 'United Kingdom', minDigits: 10, maxDigits: 10, example: '7700900123' },
  { dialCode: '+971', iso: 'AE', name: 'UAE', minDigits: 9, maxDigits: 9, example: '501234567' },
  { dialCode: '+65', iso: 'SG', name: 'Singapore', minDigits: 8, maxDigits: 8, example: '81234567' },
  { dialCode: '+61', iso: 'AU', name: 'Australia', minDigits: 9, maxDigits: 9, example: '412345678' },
  { dialCode: '+60', iso: 'MY', name: 'Malaysia', minDigits: 9, maxDigits: 10, example: '123456789' },
  { dialCode: '+966', iso: 'SA', name: 'Saudi Arabia', minDigits: 9, maxDigits: 9, example: '501234567' },
  { dialCode: '+974', iso: 'QA', name: 'Qatar', minDigits: 8, maxDigits: 8, example: '33123456' },
  { dialCode: '+968', iso: 'OM', name: 'Oman', minDigits: 8, maxDigits: 8, example: '92123456' },
  { dialCode: '+965', iso: 'KW', name: 'Kuwait', minDigits: 8, maxDigits: 8, example: '50123456' },
  { dialCode: '+973', iso: 'BH', name: 'Bahrain', minDigits: 8, maxDigits: 8, example: '39123456' },
  { dialCode: '+49', iso: 'DE', name: 'Germany', minDigits: 10, maxDigits: 11, example: '15123456789' },
  { dialCode: '+33', iso: 'FR', name: 'France', minDigits: 9, maxDigits: 9, example: '612345678' },
  { dialCode: '+39', iso: 'IT', name: 'Italy', minDigits: 9, maxDigits: 10, example: '3123456789' },
  { dialCode: '+34', iso: 'ES', name: 'Spain', minDigits: 9, maxDigits: 9, example: '612345678' },
  { dialCode: '+31', iso: 'NL', name: 'Netherlands', minDigits: 9, maxDigits: 9, example: '612345678' },
  { dialCode: '+41', iso: 'CH', name: 'Switzerland', minDigits: 9, maxDigits: 9, example: '791234567' },
  { dialCode: '+46', iso: 'SE', name: 'Sweden', minDigits: 9, maxDigits: 9, example: '701234567' },
  { dialCode: '+353', iso: 'IE', name: 'Ireland', minDigits: 9, maxDigits: 9, example: '871234567' },
  { dialCode: '+81', iso: 'JP', name: 'Japan', minDigits: 10, maxDigits: 10, example: '9012345678' },
  { dialCode: '+82', iso: 'KR', name: 'South Korea', minDigits: 9, maxDigits: 10, example: '1012345678' },
  { dialCode: '+86', iso: 'CN', name: 'China', minDigits: 11, maxDigits: 11, example: '13800138000' },
  { dialCode: '+64', iso: 'NZ', name: 'New Zealand', minDigits: 8, maxDigits: 10, example: '211234567' },
  { dialCode: '+62', iso: 'ID', name: 'Indonesia', minDigits: 9, maxDigits: 12, example: '81234567890' },
  { dialCode: '+63', iso: 'PH', name: 'Philippines', minDigits: 10, maxDigits: 10, example: '9171234567' },
  { dialCode: '+66', iso: 'TH', name: 'Thailand', minDigits: 9, maxDigits: 9, example: '812345678' },
  { dialCode: '+92', iso: 'PK', name: 'Pakistan', minDigits: 10, maxDigits: 10, example: '3001234567' },
  { dialCode: '+880', iso: 'BD', name: 'Bangladesh', minDigits: 10, maxDigits: 10, example: '1712345678' },
  { dialCode: '+94', iso: 'LK', name: 'Sri Lanka', minDigits: 9, maxDigits: 9, example: '712345678' },
  { dialCode: '+977', iso: 'NP', name: 'Nepal', minDigits: 10, maxDigits: 10, example: '9841234567' },
  { dialCode: '+27', iso: 'ZA', name: 'South Africa', minDigits: 9, maxDigits: 9, example: '821234567' },
  { dialCode: '+234', iso: 'NG', name: 'Nigeria', minDigits: 10, maxDigits: 10, example: '8021234567' },
  { dialCode: '+7', iso: 'RU', name: 'Russia / KZ', minDigits: 10, maxDigits: 10, example: '9123456789' },
  { dialCode: '+55', iso: 'BR', name: 'Brazil', minDigits: 10, maxDigits: 11, example: '11987654321' },
  { dialCode: '+52', iso: 'MX', name: 'Mexico', minDigits: 10, maxDigits: 10, example: '5512345678' },
];

export const DEFAULT_DIAL_CODE = '+91';

// Sorted by longest dial code digits first so prefix matching picks +971 before +9 / +1
const RULES_BY_LONGEST_CODE = [...COUNTRY_PHONE_RULES].sort(
  (a, b) => b.dialCode.length - a.dialCode.length
);

export function getCountryPhoneRule(dialCode: string): CountryPhoneRule {
  return (
    COUNTRY_PHONE_RULES.find((r) => r.dialCode === dialCode) ||
    COUNTRY_PHONE_RULES[0]
  );
}

export function getExpectedDigitsLabel(rule: CountryPhoneRule): string {
  return rule.minDigits === rule.maxDigits
    ? `${rule.maxDigits} digits`
    : `${rule.minDigits}–${rule.maxDigits} digits`;
}

/**
 * Strips non-digits and strictly clamps to the selected country's max digit length.
 * If a pasted string starts with the selected dial code prefix (or leading trunk 0)
 * and exceeds maxDigits, that prefix is removed before clamping.
 */
export function sanitizeNationalDigits(raw: string, dialCode: string): string {
  const rule = getCountryPhoneRule(dialCode);
  const codeDigits = rule.dialCode.slice(1);
  let digits = String(raw || '').replace(/\D/g, '');

  const trimmed = String(raw || '').trim();
  if (
    (trimmed.startsWith('+') || trimmed.startsWith('00')) &&
    digits.startsWith('00' + codeDigits)
  ) {
    digits = digits.slice(2 + codeDigits.length);
  } else if (
    (trimmed.startsWith('+') || digits.length > rule.maxDigits) &&
    digits.startsWith(codeDigits) &&
    digits.length - codeDigits.length >= rule.minDigits &&
    digits.length - codeDigits.length <= rule.maxDigits
  ) {
    digits = digits.slice(codeDigits.length);
  } else if (
    digits.startsWith('0') &&
    digits.length === rule.maxDigits + 1
  ) {
    digits = digits.slice(1);
  }

  return digits.slice(0, rule.maxDigits);
}

/**
 * Splits a saved phone string into { dialCode, nationalDigits } while preserving
 * excess digits on initial load so validation can flag previously malformed values.
 */
export function parsePhoneWithCountry(raw?: string | null): {
  dialCode: string;
  nationalDigits: string;
} {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return { dialCode: DEFAULT_DIAL_CODE, nationalDigits: '' };
  }

  const hasIntlPrefix = trimmed.startsWith('+') || trimmed.startsWith('00');
  let digits = trimmed.replace(/\D/g, '');
  if (trimmed.startsWith('00')) {
    digits = digits.slice(2);
  }

  if (hasIntlPrefix) {
    const matched = RULES_BY_LONGEST_CODE.find((r) =>
      digits.startsWith(r.dialCode.slice(1))
    );
    if (matched) {
      return {
        dialCode: matched.dialCode,
        nationalDigits: digits.slice(matched.dialCode.length - 1),
      };
    }
  }

  // Exact match for stored E.164 digits without '+' (e.g. "919876543210")
  if (digits.length > 10) {
    const matched = RULES_BY_LONGEST_CODE.find((r) => {
      const code = r.dialCode.slice(1);
      if (!digits.startsWith(code)) return false;
      const restLen = digits.length - code.length;
      return restLen >= r.minDigits && restLen <= r.maxDigits;
    });
    if (matched) {
      return {
        dialCode: matched.dialCode,
        nationalDigits: digits.slice(matched.dialCode.length - 1),
      };
    }
  }

  return {
    dialCode: DEFAULT_DIAL_CODE,
    nationalDigits: digits,
  };
}

export function formatFullPhone(dialCode: string, nationalDigits: string): string {
  const digits = String(nationalDigits || '').replace(/\D/g, '');
  if (!digits) return '';
  return `${dialCode} ${digits}`;
}

export function validatePhoneWithCountry(
  dialCode: string,
  nationalDigits: string,
  fieldLabel = 'Mobile Number'
): string | null {
  const digits = String(nationalDigits || '').replace(/\D/g, '');
  if (!digits) return null;

  const rule = getCountryPhoneRule(dialCode);
  if (digits.length < rule.minDigits || digits.length > rule.maxDigits) {
    const requirement =
      rule.minDigits === rule.maxDigits
        ? `exactly ${rule.maxDigits} digits`
        : `between ${rule.minDigits} and ${rule.maxDigits} digits`;
    return `${fieldLabel} for ${rule.name} (${rule.dialCode}) must be ${requirement} (currently ${digits.length}).`;
  }
  return null;
}

/**
 * Validates a raw full phone string (e.g. "+91 9876543210" or "919876543210").
 * Used on the server as well to enforce country-code digit lengths end-to-end.
 */
export function validateRawPhoneNumber(
  raw?: string | null,
  fieldLabel = 'Mobile Number'
): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const { dialCode, nationalDigits } = parsePhoneWithCountry(trimmed);
  return validatePhoneWithCountry(dialCode, nationalDigits, fieldLabel);
}
