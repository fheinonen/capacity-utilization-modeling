import React, { useEffect, useRef, useState } from 'react';

interface NumericInputProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  integer?: boolean;
  className?: string;
  style?: React.CSSProperties;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
}

/**
 * Controlled numeric input that allows clearing the field completely and typing
 * partial numbers (including decimal points/commas or intermediate digits below `min`)
 * without snapping back to defaults mid-keystroke. Clamping and empty-field fallback
 * happen cleanly on blur or Enter.
 */
export const NumericInput: React.FC<NumericInputProps> = ({
  value,
  onChange,
  min,
  max,
  integer = false,
  className = 'input mono',
  style,
  placeholder,
  ariaLabel,
  disabled,
}) => {
  const [raw, setRaw] = useState<string>(() => (Number.isFinite(value) ? String(value) : ''));
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) {
      setRaw(Number.isFinite(value) ? String(value) : '');
    }
  }, [value]);

  const allowNegative = min === undefined || min < 0;

  const clamp = (n: number): number => {
    let out = integer ? Math.round(n) : n;
    if (min !== undefined) out = Math.max(min, out);
    if (max !== undefined) out = Math.min(max, out);
    return out;
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value;

    // Allow empty string so the user can delete the entire number freely
    if (next === '') {
      setRaw('');
      return;
    }

    // Permit digits, optional single decimal separator (. or ,), and optional leading minus
    const pattern = integer
      ? allowNegative
        ? /^-?\d*$/
        : /^\d*$/
      : allowNegative
        ? /^-?\d*[.,]?\d*$/
        : /^\d*[.,]?\d*$/;

    if (!pattern.test(next)) {
      return;
    }

    setRaw(next);

    // Wait until the user finishes typing intermediate markers like "-", ".", or "0."
    const normalized = next.replace(',', '.');
    if (normalized === '-' || normalized === '.' || normalized === '-.' || normalized.endsWith('.')) {
      return;
    }

    const parsed = Number(normalized);
    if (!Number.isFinite(parsed)) {
      return;
    }

    // Only emit live updates when within bounds so typing e.g. "1" -> "160" when min=80
    // doesn't prematurely overwrite or clamp the field mid-keystroke.
    const inLower = min === undefined || parsed >= min;
    const inUpper = max === undefined || parsed <= max;
    if (inLower && inUpper) {
      const nextVal = integer ? Math.round(parsed) : parsed;
      if (nextVal !== value) {
        onChange(nextVal);
      }
    }
  };

  const commit = () => {
    const trimmed = raw.trim().replace(',', '.');
    if (trimmed === '' || trimmed === '-' || trimmed === '.' || trimmed === '-.') {
      // Restore last valid value if left blank on blur
      setRaw(Number.isFinite(value) ? String(value) : '');
      return;
    }

    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setRaw(Number.isFinite(value) ? String(value) : '');
      return;
    }

    const clamped = clamp(parsed);
    setRaw(String(clamped));
    if (clamped !== value) {
      onChange(clamped);
    }
  };

  return (
    <input
      type="text"
      inputMode={integer ? 'numeric' : 'decimal'}
      className={className}
      style={style}
      value={raw}
      placeholder={placeholder}
      aria-label={ariaLabel}
      disabled={disabled}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onChange={handleChange}
      onBlur={() => {
        focusedRef.current = false;
        commit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          (e.currentTarget as HTMLInputElement).blur();
        } else if (e.key === 'Escape') {
          setRaw(Number.isFinite(value) ? String(value) : '');
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
    />
  );
};

interface OptionalNumericInputProps {
  value: number | null | undefined;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
  className?: string;
  style?: React.CSSProperties;
  placeholder?: string;
  ariaLabel?: string;
}

/**
 * Clearable numeric input for optional overrides (e.g. per-customer bill rates):
 * leaving the field blank emits `null` so the model falls back to the global default.
 */
export const OptionalNumericInput: React.FC<OptionalNumericInputProps> = ({
  value,
  onChange,
  min,
  max,
  className = 'input mono',
  style,
  placeholder,
  ariaLabel,
}) => {
  const [raw, setRaw] = useState<string>(() => (value != null && Number.isFinite(value) ? String(value) : ''));
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) {
      setRaw(value != null && Number.isFinite(value) ? String(value) : '');
    }
  }, [value]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value;
    if (next === '') {
      setRaw('');
      if (value != null) onChange(null);
      return;
    }
    if (!/^\d*[.,]?\d*$/.test(next)) return;
    setRaw(next);
    const norm = next.replace(',', '.');
    if (norm === '.' || norm.endsWith('.')) return;
    const parsed = Number(norm);
    if (!Number.isFinite(parsed)) return;
    const inLow = min === undefined || parsed >= min;
    const inHigh = max === undefined || parsed <= max;
    if (inLow && inHigh && parsed !== value) {
      onChange(parsed);
    }
  };

  const commit = () => {
    const trimmed = raw.trim().replace(',', '.');
    if (trimmed === '' || trimmed === '.') {
      setRaw('');
      if (value != null) onChange(null);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setRaw(value != null ? String(value) : '');
      return;
    }
    let out = parsed;
    if (min !== undefined) out = Math.max(min, out);
    if (max !== undefined) out = Math.min(max, out);
    setRaw(String(out));
    if (out !== value) onChange(out);
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      className={className}
      style={style}
      value={raw}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onChange={handleChange}
      onBlur={() => {
        focusedRef.current = false;
        commit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          (e.currentTarget as HTMLInputElement).blur();
        } else if (e.key === 'Escape') {
          setRaw(value != null ? String(value) : '');
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
    />
  );
};
