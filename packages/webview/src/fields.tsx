import { useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";

const SLIDER_PAD = 7;

export function clampOptional(value: number, min?: number, max?: number): number {
  return Math.min(max ?? Number.POSITIVE_INFINITY, Math.max(min ?? Number.NEGATIVE_INFINITY, value));
}

export function roundStep(value: number, step: number): number {
  const precision = Math.max(0, (String(step).split(".")[1] ?? "").length);
  return Number(value.toFixed(Math.min(8, precision)));
}

/** Right and up both increase the value. Screen Y grows downward, so the vertical term is subtracted. */
export function scrubValue(origin: number, dx: number, dy: number, width: number, span: number, step: number, gain: number, min?: number, max?: number): number {
  const delta = ((dx - dy) / Math.max(width, 1)) * span * gain;
  return roundStep(clampOptional(origin + delta, min, max), step);
}

export function jumpValue(ratio: number, min: number, max: number, step: number): number {
  const clamped = Math.min(1, Math.max(0, ratio));
  return roundStep(clampOptional(min + clamped * (max - min), min, max), step);
}

export function AxisSlider({ value, min, max, step = 1, label, onChange, onCommit }: { value: number; min?: number; max?: number; step?: number; label: string; onChange(value: number): void; onCommit?(): void }) {
  const [thumb, setThumb] = useState<number | null>(null);
  const drag = useRef<{ origin: number; x: number; y: number; width: number; span: number } | null>(null);
  const onChangeRef = useRef(onChange);
  const onCommitRef = useRef(onCommit);
  onChangeRef.current = onChange;
  onCommitRef.current = onCommit;
  const safe = Number.isFinite(value) ? value : 0;
  const bounded = min !== undefined && max !== undefined && max > min;
  const ratio = bounded ? Math.min(1, Math.max(0, (safe - min) / (max - min))) : (thumb ?? 0.5);
  const finish = () => {
    if (!drag.current) return;
    drag.current = null;
    setThumb(null);
    onCommitRef.current?.();
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const width = Math.max(rect.width - SLIDER_PAD * 2, 1);
    let origin = safe;
    if (bounded) {
      origin = jumpValue((event.clientX - rect.left - SLIDER_PAD) / width, min, max, step);
      onChangeRef.current(origin);
    }
    drag.current = { origin, x: event.clientX, y: event.clientY, width, span: bounded ? max - min : Math.max(step * 100, step) };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current) return;
    const gain = event.shiftKey ? 10 : event.altKey ? 0.1 : 1;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    onChangeRef.current(scrubValue(current.origin, dx, dy, current.width, current.span, step, gain, min, max));
    if (!bounded) setThumb(Math.min(0.92, Math.max(0.08, 0.5 + (dx - dy) / current.width)));
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const direction = event.key === "ArrowRight" || event.key === "ArrowUp" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 0;
    if (!direction) return;
    event.preventDefault();
    const gain = event.shiftKey ? 10 : event.altKey ? 0.1 : 1;
    onChangeRef.current(roundStep(clampOptional(safe + direction * step * gain, min, max), step));
  };
  return <div className="axis-slider" role="slider" tabIndex={0} aria-label={`${label} slider`} aria-valuemin={min} aria-valuemax={max} aria-valuenow={safe} title="Drag right or up to increase. Shift ×10, Alt ×0.1." onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={finish} onPointerCancel={finish} onKeyDown={onKeyDown} onKeyUp={(event) => { if (event.key.startsWith("Arrow")) onCommitRef.current?.(); }} onBlur={() => onCommitRef.current?.()} onClick={(event) => { event.preventDefault(); event.stopPropagation(); }}>
    <span className="axis-slider-track" />
    <span className="axis-slider-thumb" style={{ left: `calc(${SLIDER_PAD}px + (100% - ${SLIDER_PAD * 2}px) * ${ratio})` }} />
  </div>;
}

export function NumberField({ label, value, step = 1, min, max, autoFocus = false, className, onChange, onCommit }: { label: string; value: number; step?: number; min?: number; max?: number; autoFocus?: boolean; className?: string; onChange(value: number): void; onCommit?(): void }) {
  const safeValue = Number.isFinite(value) ? value : 0;
  const update = (next: number) => onChange(roundStep(clampOptional(next, min, max), step));
  const nudge = (direction: -1 | 1, event: { shiftKey: boolean; altKey: boolean }) => update(safeValue + direction * step * (event.shiftKey ? 10 : event.altKey ? 0.1 : 1));
  return <label className={className ? `number-field ${className}` : "number-field"}><span>{label}</span><span className="number-control"><button type="button" tabIndex={-1} title={`Decrease ${label} · Shift for ×10`} aria-label={`Decrease ${label}`} onClick={(event) => { nudge(-1, event); onCommit?.(); }}><span className="codicon codicon-remove" /></button><input type="number" aria-label={label} value={safeValue} step={step} min={min} max={max} autoFocus={autoFocus} onFocus={(event) => event.currentTarget.select()} onWheel={(event) => { if (document.activeElement !== event.currentTarget) return; event.preventDefault(); nudge(event.deltaY > 0 ? -1 : 1, event); }} onChange={(event) => update(Number(event.target.value))} onBlur={onCommit} /><button type="button" tabIndex={-1} title={`Increase ${label} · Shift for ×10`} aria-label={`Increase ${label}`} onClick={(event) => { nudge(1, event); onCommit?.(); }}><span className="codicon codicon-add" /></button></span><AxisSlider label={label} value={safeValue} min={min} max={max} step={step} onChange={update} onCommit={onCommit} /></label>;
}

export function RangeField({ label, value, min, max, step = 1, onChange, onCommit, suffix = " px" }: { label: string; value: number; min: number; max: number; step?: number; onChange(value: number): void; onCommit?(): void; suffix?: string }) {
  const shown = roundStep(clampOptional(value, min, max), step);
  return <label className="range-field"><span>{label}<output>{shown}{suffix}</output></span><AxisSlider label={label} value={shown} min={min} max={max} step={step} onChange={onChange} onCommit={onCommit} /></label>;
}
