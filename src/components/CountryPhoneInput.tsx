import React from 'react';
import { ChevronDown } from 'lucide-react';
import {
  COUNTRY_PHONE_RULES,
  getCountryPhoneRule,
  getExpectedDigitsLabel,
  sanitizeNationalDigits,
} from '../utils/phone';

interface CountryPhoneInputProps {
  dialCode: string;
  nationalDigits: string;
  onDialCodeChange: (dialCode: string) => void;
  onNationalDigitsChange: (digits: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
  compact?: boolean;
  showHint?: boolean;
}

export const CountryPhoneInput: React.FC<CountryPhoneInputProps> = ({
  dialCode,
  nationalDigits,
  onDialCodeChange,
  onNationalDigitsChange,
  placeholder,
  ariaLabel = 'Mobile number',
  disabled = false,
  className = '',
  compact = false,
  showHint = true,
}) => {
  const rule = getCountryPhoneRule(dialCode);
  const currentLen = nationalDigits.length;
  const isComplete = currentLen >= rule.minDigits && currentLen <= rule.maxDigits;
  const isTooLong = currentLen > rule.maxDigits;
  const isIncomplete = currentLen > 0 && currentLen < rule.minDigits;

  const textSize = compact ? 'text-[13px]' : 'text-[14px]';
  const paddingY = compact ? 'py-2' : 'py-2';
  const borderClass =
    isTooLong
      ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/20'
      : 'border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] focus:border-[var(--sb-accent)] focus:ring-[var(--sb-accent)]/20';

  const handleDialChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const nextCode = e.target.value;
    onDialCodeChange(nextCode);
    // Immediately clamp existing digits to the new country's max digit length
    const clamped = sanitizeNationalDigits(nationalDigits, nextCode);
    if (clamped !== nationalDigits) {
      onNationalDigitsChange(clamped);
    }
  };

  const handleDigitsChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const sanitized = sanitizeNationalDigits(e.target.value, dialCode);
    onNationalDigitsChange(sanitized);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text');
    if (pasted) {
      e.preventDefault();
      const sanitized = sanitizeNationalDigits(pasted, dialCode);
      onNationalDigitsChange(sanitized);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const controlKeys = [
      'Backspace',
      'Delete',
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      'Tab',
      'Home',
      'End',
      'Enter',
    ];
    if (controlKeys.includes(e.key) || e.ctrlKey || e.metaKey) return;

    if (!/^\d$/.test(e.key)) {
      e.preventDefault();
      return;
    }

    const target = e.currentTarget;
    const selectedLen = (target.selectionEnd ?? 0) - (target.selectionStart ?? 0);
    if (currentLen >= rule.maxDigits && selectedLen === 0) {
      e.preventDefault();
    }
  };

  const countLabel =
    rule.minDigits === rule.maxDigits
      ? `${currentLen}/${rule.maxDigits}`
      : `${currentLen}/${rule.minDigits}–${rule.maxDigits}`;

  return (
    <div className={className}>
      <div className="flex items-stretch gap-2">
        <div className="relative shrink-0">
          <select
            value={dialCode}
            onChange={handleDialChange}
            disabled={disabled}
            aria-label={`${ariaLabel} country code`}
            className={`h-full appearance-none pl-2.5 pr-7 ${paddingY} ${textSize} font-medium text-[var(--sb-text-primary)] bg-[var(--sb-elevated)] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)] tabular-nums cursor-pointer disabled:opacity-50`}
          >
            {COUNTRY_PHONE_RULES.map((item) => (
              <option key={item.iso} value={item.dialCode}>
                {item.iso} {item.dialCode}
              </option>
            ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-[var(--sb-text-secondary)] absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>

        <div className="relative flex-1 min-w-0">
          <input
            type="tel"
            inputMode="numeric"
            value={nationalDigits}
            onChange={handleDigitsChange}
            onPaste={handlePaste}
            onKeyDown={handleKeyDown}
            disabled={disabled}
            maxLength={rule.maxDigits}
            placeholder={placeholder || rule.example}
            aria-label={ariaLabel}
            className={`w-full pl-3 pr-14 ${paddingY} ${textSize} font-normal text-[var(--sb-text-primary)] bg-white border ${borderClass} rounded-lg focus:outline-none focus:ring-2 tabular-nums disabled:opacity-50`}
          />
          <span
            className={`absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-semibold tabular-nums pointer-events-none ${
              isComplete
                ? 'text-[var(--sb-accent)]'
                : isTooLong
                ? 'text-rose-600'
                : isIncomplete
                ? 'text-amber-600'
                : 'text-[var(--sb-text-muted)]'
            }`}
          >
            {countLabel}
          </span>
        </div>
      </div>

      {showHint && (
        <p
          className={`text-[11px] mt-1 tabular-nums ${
            isTooLong
              ? 'text-rose-600 font-medium'
              : isIncomplete
              ? 'text-amber-700'
              : 'text-[var(--sb-text-secondary)]'
          }`}
        >
          {isTooLong
            ? `${rule.name} (${rule.dialCode}) allows ${getExpectedDigitsLabel(rule)} only — please remove extra digits.`
            : isIncomplete
            ? `Enter ${getExpectedDigitsLabel(rule)} for ${rule.name} (${rule.dialCode}).`
            : `${rule.name} (${rule.dialCode}): strictly ${getExpectedDigitsLabel(rule)}.`}
        </p>
      )}
    </div>
  );
};
