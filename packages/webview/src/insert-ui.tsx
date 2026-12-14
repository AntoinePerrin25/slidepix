import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { defaultRepeatSpec, repeatGrid, repeatSummary, type RepeatGrid, type RepeatMode, type RepeatSpec } from "./repeat";
import { slideTemplates, templateReference } from "./templates";

export function TemplateMenu({ disabled, blankSlide, onPick }: { disabled: boolean; blankSlide: boolean; onPick(id: string): void }) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return <div className="ribbon-menu-control" ref={menu}>
    <button type="button" className="ribbon-button" aria-haspopup="menu" aria-expanded={open} aria-label="Template" title={disabled ? "Finish editing this layout or component first" : "Insert a slide template"} disabled={disabled} onClick={() => setOpen((value) => !value)}>
      <span className="codicon codicon-layout" /><span>Template</span><span className="codicon codicon-chevron-down" />
    </button>
    {open && <div className="ribbon-menu template-menu" role="menu">
      {slideTemplates.map((template) => <button key={template.id} type="button" role="menuitem" className="template-option" onClick={() => { setOpen(false); onPick(template.id); }}>
        <span className="template-wire" aria-hidden="true">
          {template.regions.map((region) => <span key={region.name} className={`template-wire-cell template-wire-${region.role === "image" ? "image" : region.role === "title" ? "title" : "text"}`} style={{ left: `${region.x / templateReference.width * 100}%`, top: `${region.y / templateReference.height * 100}%`, width: `${region.width / templateReference.width * 100}%`, height: `${region.height / templateReference.height * 100}%` }} />)}
        </span>
        <span className="template-copy"><strong>{template.name}</strong><small>{template.description}</small></span>
      </button>)}
      <p className="template-note">{blankSlide ? "This empty slide will use the template." : "Inserts a new slide after this one."} Click a title or a picture to fill it on this slide. Editing the layout updates every slide that uses it.</p>
    </div>}
  </div>;
}

export function RepeatControl({ x, y, width, height, pageWidth, pageHeight, tileCount, onGhosts, onApply }: {
  x: number;
  y: number;
  width: number;
  height: number;
  pageWidth: number;
  pageHeight: number;
  tileCount: number;
  onGhosts(grid: RepeatGrid | undefined): void;
  onApply(spec: RepeatSpec): boolean;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLFormElement>(null);
  const [open, setOpen] = useState(false);
  const [linked, setLinked] = useState(true);
  const [spec, setSpec] = useState<RepeatSpec>(() => defaultRepeatSpec({ x, y, width, height }, { width: pageWidth, height: pageHeight }));
  const [place, setPlace] = useState({ left: 8, top: 40 });
  const grid = useMemo(() => repeatGrid({ x, y }, spec), [x, y, spec]);

  useEffect(() => {
    if (!open) {
      onGhosts(undefined);
      return;
    }
    onGhosts("error" in grid ? undefined : grid);
  }, [open, grid, onGhosts]);
  useEffect(() => () => onGhosts(undefined), [onGhosts]);

  useLayoutEffect(() => {
    if (!open || !anchor.current) return;
    const update = () => {
      const rect = anchor.current?.getBoundingClientRect();
      if (!rect) return;
      const panel = 304;
      setPlace({ left: Math.max(8, Math.min(rect.left, window.innerWidth - panel - 8)), top: rect.bottom + 6 });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (popover.current?.contains(target) || anchor.current?.contains(target)) return;
      setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  const chooseMode = (mode: RepeatMode) => {
    setSpec((current) => {
      if (current.mode === mode) return current;
      const currentGrid = repeatGrid({ x, y }, current);
      if ("error" in currentGrid) return { ...current, mode };
      if (mode === "fit") return { ...current, mode, width: currentGrid.frame.width, height: currentGrid.frame.height };
      return { ...current, mode, width: currentGrid.cell.width, height: currentGrid.cell.height };
    });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if ("error" in grid) return;
    if (onApply(spec)) setOpen(false);
  };

  return <>
    <button ref={anchor} type="button" className="context-icon" aria-pressed={open} aria-haspopup="dialog" aria-label="Repeat" title="Repeat in a grid" onClick={() => {
      if (open) { setOpen(false); return; }
      setLinked(true);
      setSpec(defaultRepeatSpec({ x, y, width, height }, { width: pageWidth, height: pageHeight }));
      setOpen(true);
    }}><span className="codicon codicon-layers" /></button>
    {open && createPortal(<form ref={popover} className="repeat-popover" role="dialog" aria-label="Repeat" style={{ left: place.left, top: place.top }} onSubmit={submit}>
      <div className="segmented-control repeat-mode" role="group" aria-label="How the grid is sized">
        <button type="button" aria-pressed={spec.mode === "step"} onClick={() => chooseMode("step")}>Keep size</button>
        <button type="button" aria-pressed={spec.mode === "fit"} onClick={() => chooseMode("fit")}>Fit in a frame</button>
      </div>
      <div className="repeat-grid">
        <Stepper label="Across" value={spec.columns} min={1} max={16} autoFocus onChange={(columns) => setSpec((current) => ({ ...current, columns }))} />
        <Stepper label="Down" value={spec.rows} min={1} max={16} onChange={(rows) => setSpec((current) => ({ ...current, rows }))} />
      </div>
      <div className="repeat-gap">
        {linked ? <Stepper label="Gap" value={spec.gapX} min={0} max={400} onChange={(gap) => setSpec((current) => ({ ...current, gapX: gap, gapY: gap }))} /> : <>
          <Stepper label="Horizontal gap" value={spec.gapX} min={0} max={400} onChange={(gapX) => setSpec((current) => ({ ...current, gapX }))} />
          <Stepper label="Vertical gap" value={spec.gapY} min={0} max={400} onChange={(gapY) => setSpec((current) => ({ ...current, gapY }))} />
        </>}
        <button type="button" className="repeat-link" aria-pressed={linked} aria-label={linked ? "Set horizontal and vertical gaps separately" : "Use the same gap both ways"} title={linked ? "Set horizontal and vertical gaps separately" : "Use the same gap both ways"} onClick={() => {
          setLinked((value) => {
            if (!value) setSpec((current) => ({ ...current, gapY: current.gapX }));
            return !value;
          });
        }}><span className={`codicon codicon-${linked ? "link" : "debug-disconnect"}`} /></button>
      </div>
      <div className="repeat-grid">
        <Stepper label={spec.mode === "step" ? "Box width" : "Frame width"} value={spec.width} min={1} max={8000} onChange={(boxWidth) => setSpec((current) => ({ ...current, width: boxWidth }))} />
        <Stepper label={spec.mode === "step" ? "Box height" : "Frame height"} value={spec.height} min={1} max={8000} onChange={(boxHeight) => setSpec((current) => ({ ...current, height: boxHeight }))} />
      </div>
      {spec.mode === "fit" && <Stepper label="Padding" value={spec.padding} min={0} max={400} onChange={(padding) => setSpec((current) => ({ ...current, padding }))} />}
      <p className="repeat-summary" aria-live="polite">{"error" in grid ? grid.error : repeatSummary(grid, spec)}</p>
      <p className="repeat-help">{spec.mode === "step" ? "The selection keeps this box size. The grid grows by the gap." : "Copies resize to fill the frame. Padding is the space inside the frame."} {tileCount > 1 ? "Several objects repeat as one tile, and each extra tile is grouped." : "The first cell stays on the selection."}</p>
      <div className="repeat-actions">
        <button type="button" onClick={() => setOpen(false)}>Cancel</button>
        <button type="submit" className="primary" disabled={"error" in grid}>Repeat</button>
      </div>
    </form>, document.body)}
  </>;
}

function Stepper({ label, value, min, max, autoFocus = false, onChange }: { label: string; value: number; min: number; max: number; autoFocus?: boolean; onChange(value: number): void }) {
  const update = (next: number) => {
    if (!Number.isFinite(next)) return;
    onChange(Math.min(max, Math.max(min, Math.round(next))));
  };
  const nudge = (direction: -1 | 1, shift: boolean) => update(value + direction * (shift ? 10 : 1));
  return <label className={`number-field${label === "Gap" ? " span-2" : ""}`}><span>{label}</span><span className="number-control"><button type="button" tabIndex={-1} title={`Decrease ${label}. Shift for 10`} aria-label={`Decrease ${label}`} onClick={(event) => nudge(-1, event.shiftKey)}><span className="codicon codicon-remove" /></button><input aria-label={label} type="number" value={value} min={min} max={max} step={1} autoFocus={autoFocus} onFocus={(event) => event.currentTarget.select()} onWheel={(event) => { if (document.activeElement !== event.currentTarget) return; event.preventDefault(); nudge(event.deltaY > 0 ? -1 : 1, event.shiftKey); }} onChange={(event) => update(Number(event.target.value))} /><button type="button" tabIndex={-1} title={`Increase ${label}. Shift for 10`} aria-label={`Increase ${label}`} onClick={(event) => nudge(1, event.shiftKey)}><span className="codicon codicon-add" /></button></span></label>;
}
