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

export const SCRUB_SHIFT_GAIN = 1 / 5;

/** Drag scrub uses Shift ÷5. Alt is not a drag modifier; buttons and the wheel use it as ×0.1. */
export function dragScrubGain(shiftKey: boolean): number {
  return shiftKey ? SCRUB_SHIFT_GAIN : 1;
}

/** Whole-number fields hide float noise such as 360.00000000000006. */
export function formatFieldValue(value: number, step: number): string {
  if (!Number.isFinite(value)) return "0";
  if (step >= 1 && Number.isInteger(step)) return String(Math.round(value));
  return String(roundStep(value, step));
}

/** Empty or unfinished text is not a number yet, so a cleared field does not become 0. */
export function parseCommittedNumber(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "-" || trimmed === "." || trimmed === "-." || trimmed.endsWith(".")) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function AxisSlider({ value, min, max, step = 1, label, overlay = false, disabled = false, onChange, onCommit }: { value: number; min?: number; max?: number; step?: number; label: string; overlay?: boolean; disabled?: boolean; onChange(value: number): void; onCommit?(): void }) {
  const [thumb, setThumb] = useState<number | null>(null);
  const drag = useRef<{ origin: number; x: number; y: number; width: number; span: number; moved: boolean } | null>(null);
  const onChangeRef = useRef(onChange);
  const onCommitRef = useRef(onCommit);
  onChangeRef.current = onChange;
  onCommitRef.current = onCommit;
  const safe = Number.isFinite(value) ? value : 0;
  const bounded = min !== undefined && max !== undefined && max > min;
  const ratio = bounded ? Math.min(1, Math.max(0, (safe - min) / (max - min))) : (thumb ?? 0.5);
  const finish = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    setThumb(null);
    if (overlay && !current.moved) {
      const input = event.currentTarget.parentElement?.querySelector("input");
      if (input instanceof HTMLInputElement) {
        input.focus();
        input.select();
      }
      return;
    }
    onCommitRef.current?.();
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const width = Math.max(rect.width - (overlay ? 0 : SLIDER_PAD * 2), 1);
    let origin = safe;
    if (bounded && !overlay) {
      origin = jumpValue((event.clientX - rect.left - SLIDER_PAD) / width, min, max, step);
      onChangeRef.current(origin);
    }
    drag.current = { origin, x: event.clientX, y: event.clientY, width, span: bounded ? max - min : Math.max(step * 100, step), moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current) return;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    if (!current.moved && Math.hypot(dx, dy) < 3) return;
    current.moved = true;
    const gain = dragScrubGain(event.shiftKey);
    onChangeRef.current(scrubValue(current.origin, dx, dy, current.width, current.span, step, gain, min, max));
    if (!bounded && !overlay) setThumb(Math.min(0.92, Math.max(0.08, 0.5 + (dx - dy) / current.width)));
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const direction = event.key === "ArrowRight" || event.key === "ArrowUp" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 0;
    if (!direction) return;
    event.preventDefault();
    event.stopPropagation();
    if (disabled) return;
    const gain = event.shiftKey ? 10 : event.altKey ? 0.1 : 1;
    onChangeRef.current(roundStep(clampOptional(safe + direction * step * gain, min, max), step));
  };
  return <div className="axis-slider" role="slider" tabIndex={overlay || disabled ? -1 : 0} aria-disabled={disabled || undefined} aria-label={`${label} slider`} aria-valuemin={min} aria-valuemax={max} aria-valuenow={safe} title="Drag right or up to increase. Shift makes the drag five times finer." onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={finish} onPointerCancel={finish} onKeyDown={onKeyDown} onKeyUp={(event) => { if (event.key.startsWith("Arrow")) { event.stopPropagation(); if (!disabled) onCommitRef.current?.(); } }} onBlur={() => { if (!overlay && !disabled) onCommitRef.current?.(); }} onClick={(event) => { event.preventDefault(); event.stopPropagation(); }} onWheel={(event) => { if (!overlay || disabled) return; const input = event.currentTarget.parentElement?.querySelector("input"); if (!(input instanceof HTMLInputElement) || document.activeElement !== input) return; event.preventDefault(); const direction = event.deltaY > 0 ? -1 : 1; const gain = event.shiftKey ? 10 : event.altKey ? 0.1 : 1; onChangeRef.current(roundStep(clampOptional(safe + direction * step * gain, min, max), step)); }}>
    {!overlay && <>
      <span className="axis-slider-track" />
      <span className="axis-slider-thumb" style={{ left: `calc(${SLIDER_PAD}px + (100% - ${SLIDER_PAD * 2}px) * ${ratio})` }} />
    </>}
  </div>;
}

export function NumberField({ label, value, step = 1, min, max, autoFocus = false, disabled = false, className, onChange, onCommit }: { label: string; value: number; step?: number; min?: number; max?: number; autoFocus?: boolean; disabled?: boolean; className?: string; onChange(value: number): void; onCommit?(): void }) {
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const safeValue = Number.isFinite(value) ? value : 0;
  const shown = draft ?? formatFieldValue(safeValue, step);
  const update = (next: number) => onChange(roundStep(clampOptional(next, min, max), step));
  const nudge = (direction: -1 | 1, event: { shiftKey: boolean; altKey: boolean }) => update(safeValue + direction * step * (event.shiftKey ? 10 : event.altKey ? 0.1 : 1));
  return <label className={className ? `number-field ${className}` : "number-field"}><span>{label}</span><span className="number-control"><button type="button" tabIndex={-1} disabled={disabled} title={`Decrease ${label} · Shift for ×10, Alt for ×0.1`} aria-label={`Decrease ${label}`} onClick={(event) => { if (disabled) return; setDraft(undefined); nudge(-1, event); onCommit?.(); }}><span className="codicon codicon-remove" /></button><span className="number-scrub"><input type="number" aria-label={label} disabled={disabled} value={shown} step={step} min={min} max={max} autoFocus={autoFocus} onFocus={(event) => event.currentTarget.select()} onChange={(event) => { const parsed = parseCommittedNumber(event.target.value); if (parsed === undefined) { setDraft(event.target.value); return; } setDraft(undefined); update(parsed); }} onBlur={() => { setDraft(undefined); onCommit?.(); }} /><AxisSlider overlay disabled={disabled} label={label} value={safeValue} min={min} max={max} step={step} onChange={(next) => { setDraft(undefined); update(next); }} onCommit={onCommit} /></span><button type="button" tabIndex={-1} disabled={disabled} title={`Increase ${label} · Shift for ×10, Alt for ×0.1`} aria-label={`Increase ${label}`} onClick={(event) => { if (disabled) return; setDraft(undefined); nudge(1, event); onCommit?.(); }}><span className="codicon codicon-add" /></button></span></label>;
}

export function RangeField({ label, value, min, max, step = 1, onChange, onCommit, suffix = " px" }: { label: string; value: number; min: number; max: number; step?: number; onChange(value: number): void; onCommit?(): void; suffix?: string }) {
  const shown = roundStep(clampOptional(value, min, max), step);
  return <label className="range-field"><span>{label}<output>{shown}{suffix}</output></span><AxisSlider label={label} value={shown} min={min} max={max} step={step} onChange={onChange} onCommit={onCommit} /></label>;
}
