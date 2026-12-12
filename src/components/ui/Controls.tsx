import { useId, type CSSProperties } from 'react';
import { useSpringTrack } from './useSurfaceMotion';

type Caption = { title: string; description?: string };
function ControlCaption({ title, description, titleId, descriptionId }: Caption & { titleId: string; descriptionId: string }) {
  return <span className="control-caption"><span id={titleId}>{title}</span>
    {description && <small id={descriptionId}>{description}</small>}
  </span>;
}

export function ToggleSwitch({ title, description, checked, onChange }: Caption & { checked: boolean; onChange: (value: boolean) => void }) {
  const id = useId();
  const thumb = useSpringTrack<HTMLSpanElement>(Number(checked), 'switch');
  return <div className="setting-row">
    <ControlCaption title={title} description={description} titleId={id} descriptionId={`${id}-help`} />
    <button type="button" className="toggle-switch" role="switch" aria-checked={checked} aria-labelledby={id}
      aria-describedby={description ? `${id}-help` : undefined} onClick={() => onChange(!checked)}><span ref={thumb} /></button>
  </div>;
}

export function RangeSlider({ title, description, value, min, max, step = 1, unit = '', onChange }: Caption & {
  value: number; min: number; max: number; step?: number; unit?: string; onChange: (value: number) => void;
}) {
  const id = useId();
  const display = `${Number(value.toFixed(2))}${unit}`;
  const progress = Math.max(0, Math.min(1, (value - min) / (max - min || 1)));
  return <label className="setting-row range-row">
    <ControlCaption title={title} description={description} titleId={id} descriptionId={`${id}-help`} />
    <span className="range-control">
      <input type="range" aria-labelledby={id} aria-describedby={description ? `${id}-help` : undefined} aria-valuetext={display}
        min={min} max={max} step={step} value={value} style={{ '--range-pct': `${progress * 100}%` } as CSSProperties}
        onChange={(event) => onChange(event.currentTarget.valueAsNumber)} />
      <output className="range-value" aria-hidden="true">{display}</output>
    </span>
  </label>;
}

export function SegmentedControl<T extends string>({ title, description, value, items, onChange }: Caption & {
  value: T; items: readonly { value: T; label: string }[]; onChange: (value: T) => void;
}) {
  const id = useId();
  const track = useSpringTrack<HTMLDivElement>(items.findIndex(item => item.value === value), 'tabs');
  return <div className="setting-row segment-row">
    <ControlCaption title={title} description={description} titleId={id} descriptionId={`${id}-help`} />
    <div ref={track} role="radiogroup" aria-labelledby={id} aria-describedby={description ? `${id}-help` : undefined} className="segmented-control">
      {items.map((item) => <label key={item.value}>
        <input className="sr-only" type="radio" name={id} value={item.value} checked={value === item.value} onChange={() => onChange(item.value)} />
        <span>{item.label}</span>
      </label>)}
    </div>
  </div>;
}
