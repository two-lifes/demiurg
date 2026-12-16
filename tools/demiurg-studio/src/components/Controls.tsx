import React from 'react';

interface SliderFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  displayValue?: string;
  onChange: (val: number) => void;
}

export const SliderField: React.FC<SliderFieldProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  displayValue,
  onChange,
}) => {
  return (
    <div className="field-block">
      <div className="field-label-row">
        <span className="field-label">{label}</span>
        <span className="field-value">{displayValue ?? String(value)}</span>
      </div>
      <input
        type="range"
        className="ag-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
    </div>
  );
};

interface ToggleRowProps {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (val: boolean) => void;
}

export const ToggleRow: React.FC<ToggleRowProps> = ({ label, hint, checked, onChange }) => (
  <div className="toggle-row" onClick={() => onChange(!checked)} role="switch" aria-checked={checked}>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      <span className="field-label" style={{ color: checked ? 'var(--text-primary)' : 'var(--text-secondary)' }}>
        {label}
      </span>
      {hint && <span className="section-card-hint">{hint}</span>}
    </div>
    <div className={`toggle-track ${checked ? 'on' : ''}`}>
      <div className="toggle-thumb" />
    </div>
  </div>
);

interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string> {
  label?: string;
  value: T;
  options: SegmentedOption<T>[];
  columns?: number;
  onChange: (val: T) => void;
}

export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  columns,
  onChange,
}: SegmentedControlProps<T>) {
  return (
    <div className="field-block">
      {label && <span className="field-label">{label}</span>}
      <div
        className="segmented"
        style={{ gridTemplateColumns: `repeat(${columns ?? options.length}, minmax(0, 1fr))` }}
      >
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            className={`segmented-btn ${value === opt.value ? 'active' : ''}`}
            onClick={() => onChange(opt.value)}
            title={opt.label}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

interface ColorFieldProps {
  label: string;
  value: string;
  onChange: (hex: string) => void;
}

export const ColorField: React.FC<ColorFieldProps> = ({ label, value, onChange }) => (
  <div className="field-block">
    <span className="field-label">{label}</span>
    <div className="color-field">
      <input
        type="color"
        className="color-swatch"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <input
        type="text"
        className="ag-input mono"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  </div>
);
