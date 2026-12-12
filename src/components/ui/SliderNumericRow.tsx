import type { ReactNode } from 'react';
import { NumericInput } from '../NumericInput';

interface SliderNumericRowProps {
  id: string;
  label: ReactNode;
  value: number;
  numericValue?: number;
  min: number;
  max: number;
  numericMin?: number;
  numericMax?: number;
  step?: number;
  numericStep?: number;
  integer?: boolean;
  decimals?: number;
  disabled?: boolean;
  fallback?: number;
  numericAriaLabel: string;
  onChange: (value: number) => void;
}

export function SliderNumericRow({
  id,
  label,
  value,
  numericValue,
  min,
  max,
  numericMin,
  numericMax,
  step = 1,
  numericStep,
  integer,
  decimals,
  disabled,
  fallback,
  numericAriaLabel,
  onChange,
}: SliderNumericRowProps) {
  return (
    <div className="slider-row">
      <label className="slider-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <NumericInput
        className="num-input-sm"
        min={numericMin ?? min}
        max={numericMax ?? max}
        step={numericStep}
        integer={integer}
        decimals={decimals}
        disabled={disabled}
        fallback={fallback}
        ariaLabel={numericAriaLabel}
        value={numericValue ?? value}
        onCommit={onChange}
      />
    </div>
  );
}
