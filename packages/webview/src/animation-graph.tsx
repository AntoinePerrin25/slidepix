import { animationGraph, animationGraphTicks, describeAnimationEffect, type AnimationGraphLane } from "@slidepix/core";
import type { Slide, SlideElement } from "@slidepix/core";

export function AnimationTimelineGraph({ slide, selectedId, selectElement, openClicks, toggleClick }: { slide: Slide; selectedId?: string; selectElement(id?: string): void; openClicks: ReadonlySet<number>; toggleClick(click: number): void }) {
  const clicks = animationGraph(slide.timeline, slide.elements);
  const labels = new Map(slide.elements.map((element) => [element.id, elementLabel(element)]));
  return <section className="animation-graph" aria-label="Animation timing graph">
    {slide.advance === "afterPrevious" && <p className="animation-graph-advance">This slide starts {slide.advanceDelayMs}ms after the previous slide finishes.</p>}
    {clicks.length === 0 ? <p className="panel-help">No animations on this slide.</p> : clicks.map((click) => {
      const span = Math.max(click.endMs, 1);
      const open = openClicks.has(click.click);
      const involved = Boolean(selectedId && click.lanes.some((lane) => lane.targetElementId === selectedId));
      return <div key={click.click} className={`animation-graph-click${involved ? " involves-selection" : ""}`}>
        <header className="animation-graph-click-head">
          <button type="button" className="animation-collapse" aria-expanded={open} onClick={() => toggleClick(click.click)}>
            <span className={`codicon codicon-chevron-${open ? "down" : "right"}`} />
            <strong>{click.repeat > 1 ? `Clicks ${click.click}–${click.clickEnd}` : `Click ${click.click}`}</strong>
            <span>{click.repeat > 1 ? `×${click.repeat} · ` : ""}{click.lanes.length} step{click.lanes.length === 1 ? "" : "s"}</span>
          </button>
        </header>
        {open && <>
        <div className="animation-graph-ruler" aria-hidden="true">
          <span className="animation-graph-label-spacer" />
          <div className="animation-graph-ruler-track">
            {animationGraphTicks(click.endMs).map((tick) => <span key={tick} className="animation-graph-tick" style={{ left: `${(tick / span) * 100}%` }}>{formatMs(tick)}</span>)}
          </div>
        </div>
        {click.lanes.map((lane, index) => {
          const grouped = lane.groupId && click.lanes[index - 1]?.groupId === lane.groupId;
          const groupStart = lane.groupId && click.lanes[index - 1]?.groupId !== lane.groupId;
          return <div key={lane.id} className={`animation-graph-lane${lane.targetElementId === selectedId ? " selected" : ""}${grouped ? " grouped" : ""}${groupStart ? " group-start" : ""}`}>
            <button type="button" className="animation-graph-label" disabled={!labels.has(lane.targetElementId)} onClick={() => selectElement(lane.targetElementId)}>
              <span className="animation-graph-target">{labels.get(lane.targetElementId) ?? "Missing element"}</span>
              <span className="animation-graph-effect">{describeAnimationEffect(lane)}</span>
              <span className="animation-graph-trigger">{triggerLabel(lane)}</span>
            </button>
            <div className="animation-graph-track" role="img" aria-label={laneAria(lane, labels.get(lane.targetElementId))}>
              {lane.offsetMs > 0 && <span className="animation-graph-wait" style={band(0, lane.offsetMs, span)} />}
              {lane.delayMs > 0 && <span className="animation-graph-delay" style={band(lane.offsetMs, lane.delayMs, span)}>{formatMs(lane.delayMs)}</span>}
              <span className="animation-graph-bar" data-effect={lane.effect} data-phase={lane.phase} style={band(lane.playMs, Math.max(lane.durationMs, 0), span, true)}>{lane.durationMs ? formatMs(lane.durationMs) : ""}</span>
            </div>
          </div>;
        })}
        </>}
      </div>;
    })}
  </section>;
}

function band(start: number, length: number, span: number, marker = false): { left: string; width: string } {
  const width = marker && length <= 0 ? Math.max(4, (8 / Math.max(span, 1)) * 100) : (length / span) * 100;
  return { left: `${(start / span) * 100}%`, width: `${Math.max(width, length > 0 ? 1.5 : 0)}%` };
}

function triggerLabel(lane: AnimationGraphLane): string {
  if (lane.trigger === "withPrevious") return "With previous";
  if (lane.trigger === "afterPrevious") return "After previous";
  return "On click";
}

function laneAria(lane: AnimationGraphLane, name?: string): string {
  const wait = lane.offsetMs ? ` waits ${formatMs(lane.offsetMs)} for the previous chain,` : "";
  const delay = lane.delayMs ? ` delay ${formatMs(lane.delayMs)},` : "";
  return `${name ?? "Missing element"} ${describeAnimationEffect(lane)}, ${triggerLabel(lane).toLowerCase()}.${wait}${delay} plays at ${formatMs(lane.playMs)} for ${formatMs(lane.durationMs)}.`;
}

function formatMs(value: number): string {
  return `${Math.round(value)}ms`;
}

function elementLabel(element: SlideElement): string {
  return element.name?.trim() || `${element.type}-${element.id.slice(0, 4)}`;
}
