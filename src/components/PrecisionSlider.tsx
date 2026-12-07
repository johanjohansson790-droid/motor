import React from 'react';

export interface PrecisionSliderProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  decimals?: number;
  hint?: string;
  disabled?: boolean;
  onChange: (nextValue: number) => void;
}

export const PrecisionSlider: React.FC<PrecisionSliderProps> = ({
  id,
  label,
  value,
  min,
  max,
  step,
  unit,
  decimals = 0,
  hint,
  disabled = false,
  onChange,
}) => {
  const clampRound = (raw: number): number => {
    const clamped = Math.min(max, Math.max(min, raw));
    const precision = Math.pow(10, Math.max(decimals, 4));
    return Math.round(clamped * precision) / precision;
  };

  return (
    <div className="precision-slider">
      <div className="precision-slider-top">
        <label htmlFor={id} className="precision-slider-label">
          {label}
        </label>
        <span className="precision-slider-value" data-testid={`${id}-value`}>
          {value.toFixed(decimals)} {unit}
        </span>
      </div>
      <div className="precision-slider-controls">
        <button
          type="button"
          className="stepper-btn"
          aria-label={`Decrease ${label}`}
          disabled={disabled || value <= min}
          onClick={() => onChange(clampRound(value - step))}
        >
          −
        </button>
        <input
          id={id}
          type="range"
          className="range-input"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(clampRound(Number(e.target.value)))}
        />
        <button
          type="button"
          className="stepper-btn"
          aria-label={`Increase ${label}`}
          disabled={disabled || value >= max}
          onClick={() => onChange(clampRound(value + step))}
        >
          +
        </button>
      </div>
      {hint && <p className="field-hint">{hint}</p>}
    </div>
  );
};
