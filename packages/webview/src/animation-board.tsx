import { useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from "react";
import { animationGraph } from "@slidepix/core";
import {
  canMoveAnimation,
  dropAnimation,
  insertAnimationGroup,
  insertAnimationStep,
  moveAnimation,
  patchAnimationGroup,
  readAnimationBlocks,
  releaseAnimationGroup,
  removeAnimationStep,
  writeAnimationBlocks,
  type AnimationAddress,
  type AnimationBlock,
  type AnimationDrop
} from "@slidepix/core";
import type { AnimationStep, Slide, SlideElement } from "@slidepix/core";
import { AnimationTimelineGraph } from "./animation-graph";
import { NumberField } from "./fields";

export function AnimationBoard({ slide, selectedId, selectElement, mutate, preview, commit }: { slide: Slide; selectedId?: string; selectElement(id?: string): void; mutate(fn: (slide: Slide) => void): void; preview(fn: (slide: Slide) => void): void; commit(): void }) {
  const dragging = useRef<AnimationAddress | null>(null);
  const [hover, setHover] = useState<AnimationDrop | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [draggingGroup, setDraggingGroup] = useState(false);
  const [openClicks, setOpenClicks] = useState<Set<number>>(() => new Set());
  const [openCards, setOpenCards] = useState<Set<string>>(() => new Set());
  const blocks = readAnimationBlocks(slide);
  const clickIds = useMemo(() => animationGraph(slide.timeline, slide.elements).map((click) => click.click), [slide.timeline, slide.elements]);
  const cardIds = blocks.flatMap((block) => block.kind === "step" ? [block.step.id] : [block.group.id, ...block.members.map((member) => member.id)]);
  const expandAll = () => {
    setOpenClicks(new Set(clickIds));
    setOpenCards(new Set(cardIds));
  };
  const collapseAll = () => {
    setOpenClicks(new Set());
    setOpenCards(new Set());
  };
  const toggleClick = (click: number) => setOpenClicks((current) => {
    const next = new Set(current);
    if (next.has(click)) next.delete(click);
    else next.add(click);
    return next;
  });
  const toggleCard = (id: string) => setOpenCards((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const selected = slide.elements.find((item) => item.id === selectedId);
  useEffect(() => {
    if (!selectedId) return;
    const clicks = animationGraph(slide.timeline, slide.elements);
    setOpenClicks((current) => {
      const next = new Set(current);
      for (const click of clicks) if (click.lanes.some((lane) => lane.targetElementId === selectedId)) next.add(click.click);
      return next;
    });
    setOpenCards((current) => {
      const next = new Set(current);
      for (const block of readAnimationBlocks(slide)) {
        if (block.kind === "step" && block.step.targetElementId === selectedId) next.add(block.step.id);
        if (block.kind === "group" && block.members.some((member) => member.targetElementId === selectedId)) {
          next.add(block.group.id);
          for (const member of block.members) if (member.targetElementId === selectedId) next.add(member.id);
        }
      }
      return next;
    });
  }, [selectedId, slide]);
  const edit = (change: (blocks: AnimationBlock[]) => AnimationBlock[]) => {
    mutate((target) => writeAnimationBlocks(target, change(readAnimationBlocks(target))));
  };
  const patchStep = (stepId: string, patch: Partial<AnimationStep>, live = false) => {
    const apply = (target: Slide) => {
      const step = target.timeline.find((item) => item.id === stepId);
      if (!step) return;
      Object.assign(step, patch);
      if (step.effect === "morph") {
        if (target.morphStates.length < 2) {
          const poses = Object.fromEntries(target.elements.map((element) => [element.id, { x: element.x, y: element.y, width: element.width, height: element.height, rotation: element.rotation, opacity: element.opacity }]));
          if (!target.morphStates.length) target.morphStates.push({ id: crypto.randomUUID(), poses: structuredClone(poses) });
          target.morphStates.push({ id: crypto.randomUUID(), poses: structuredClone(poses) });
        }
        step.morphTo = Math.min(step.morphTo ?? 1, target.morphStates.length - 1);
      }
    };
    if (live) preview(apply);
    else mutate(apply);
  };
  const startDrag = (event: ReactDragEvent, address: AnimationAddress, group: boolean) => {
    dragging.current = address;
    setDragActive(true);
    setDraggingGroup(group);
    event.dataTransfer.setData("application/x-slidepix-animation", JSON.stringify(address));
    event.dataTransfer.effectAllowed = "move";
  };
  const endDrag = () => {
    dragging.current = null;
    setDragActive(false);
    setDraggingGroup(false);
    setHover(null);
  };
  const dropAt = (event: ReactDragEvent, target: AnimationDrop) => {
    event.preventDefault();
    event.stopPropagation();
    const from = dragging.current ?? readAddress(event);
    endDrag();
    if (!from || (draggingGroup && target.kind === "member")) return;
    edit((current) => dropAnimation(current, from, target));
  };
  let clicks = 0;
  const flow = (trigger: AnimationStep["trigger"]) => {
    if (trigger === "withPrevious") return "With previous";
    if (trigger === "afterPrevious") return "After previous";
    clicks += 1;
    return `Click ${clicks}`;
  };
  const groupFlow = (block: Extract<AnimationBlock, { kind: "group" }>) => {
    if (!block.members.length) return "Empty";
    if (block.group.start === "together") return "Together";
    if (block.group.start === "chain") return "Chained";
    clicks += 1;
    return `Click ${clicks}`;
  };
  return <div className={dragActive ? "animation-board dragging" : "animation-board"}>
    <p className="panel-help">Create a group and add elements to it. Members appear all at once or one after another. A group can start on click, together with the previous item, or chained after it. Drag an item to reorder it or move it between groups. On the first item of a group, the left arrow lifts it out in front of the group; the next press puts it at the end of the previous group. The right arrow does the opposite. The graph above the list shows delay, duration, and chaining for this slide.</p>
    <div className="animation-board-toggles">
      <button type="button" className="text-button" onClick={expandAll}>Expand all</button>
      <button type="button" className="text-button" onClick={collapseAll}>Collapse all</button>
    </div>
    <AnimationTimelineGraph slide={slide} selectedId={selectedId} selectElement={selectElement} openClicks={openClicks} toggleClick={toggleClick} />
    <button type="button" className="add-animation" onClick={() => edit((current) => insertAnimationGroup(current, { id: crypto.randomUUID(), mode: "together", start: "click", at: current.length }))}><span className="codicon codicon-group-by-ref-type" /> New group</button>
    <button type="button" className="add-animation" disabled={!selected} onClick={() => selected && edit((current) => insertAnimationStep(current, defaultAnimation(selected)))}><span className="codicon codicon-add" /> Add entrance{selected ? ` for ${elementLabel(selected)}` : ""}</button>
    <div className="animation-list">
      {blocks.map((block, index) => <div key={block.kind === "step" ? block.step.id : block.group.id}>
        <DropZone active={sameDrop(hover, { kind: "block", index })} onOver={() => setHover({ kind: "block", index })} onDrop={(event) => dropAt(event, { kind: "block", index })} />
        {block.kind === "step" ? <StepCard step={block.step} flowLabel={flow(block.step.trigger)} element={slide.elements.find((item) => item.id === block.step.targetElementId)} selected={block.step.targetElementId === selectedId} morphStateCount={Math.max(1, slide.morphStates.length)} showStart open={openCards.has(block.step.id)} onToggle={() => toggleCard(block.step.id)} earlier={canMoveAnimation(blocks, { block: index }, -1)} later={canMoveAnimation(blocks, { block: index }, 1)} selectElement={selectElement} onEarlier={() => edit((current) => moveAnimation(current, { block: index }, -1))} onLater={() => edit((current) => moveAnimation(current, { block: index }, 1))} onDragStart={(event) => startDrag(event, { block: index }, false)} onDragEnd={endDrag} onDragOver={() => setHover({ kind: "block", index })} onItemDrop={(event) => dropAt(event, { kind: "block", index })} patch={(patch, live) => patchStep(block.step.id, patch, live)} commit={commit} remove={() => edit((current) => removeAnimationStep(current, block.step.id))} /> : <GroupCard block={block} index={index} flowLabel={groupFlow(block)} elements={slide.elements} selected={selected} selectedId={selectedId} blocks={blocks} morphStateCount={Math.max(1, slide.morphStates.length)} open={openCards.has(block.group.id)} openCards={openCards} onToggle={() => toggleCard(block.group.id)} onToggleMember={toggleCard} selectElement={selectElement} edit={edit} patchStep={patchStep} commit={commit} startDrag={startDrag} endDrag={endDrag} hover={hover} setHover={setHover} dropAt={dropAt} acceptMembers={!draggingGroup} />}
      </div>)}
      <DropZone active={sameDrop(hover, { kind: "block", index: blocks.length })} onOver={() => setHover({ kind: "block", index: blocks.length })} onDrop={(event) => dropAt(event, { kind: "block", index: blocks.length })} />
    </div>
  </div>;
}

function GroupCard({ block, index, flowLabel, elements, selected, selectedId, blocks, morphStateCount, open, openCards, onToggle, onToggleMember, selectElement, edit, patchStep, commit, startDrag, endDrag, hover, setHover, dropAt, acceptMembers }: {
  block: Extract<AnimationBlock, { kind: "group" }>;
  index: number;
  flowLabel: string;
  elements: SlideElement[];
  selected?: SlideElement;
  selectedId?: string;
  blocks: AnimationBlock[];
  morphStateCount: number;
  open: boolean;
  openCards: ReadonlySet<string>;
  onToggle(): void;
  onToggleMember(id: string): void;
  selectElement(id?: string): void;
  edit(change: (blocks: AnimationBlock[]) => AnimationBlock[]): void;
  patchStep(stepId: string, patch: Partial<AnimationStep>, live?: boolean): void;
  commit(): void;
  startDrag(event: ReactDragEvent, address: AnimationAddress, group: boolean): void;
  endDrag(): void;
  hover: AnimationDrop | null;
  setHover(drop: AnimationDrop | null): void;
  dropAt(event: ReactDragEvent, target: AnimationDrop): void;
  acceptMembers: boolean;
}) {
  const involved = Boolean(selectedId && block.members.some((member) => member.targetElementId === selectedId));
  return <section className={`animation-group${involved ? " involves-selection" : ""}`} onDragOver={(event) => { if (acceptMembers) event.preventDefault(); }} onDrop={(event) => { if (acceptMembers) dropAt(event, { kind: "member", block: index, index: block.members.length }); }}>
    <header className="animation-group-head">
      <button type="button" className="animation-collapse" aria-expanded={open} aria-label={open ? "Collapse group" : "Expand group"} onClick={onToggle}><span className={`codicon codicon-chevron-${open ? "down" : "right"}`} /></button>
      <MoveButtons earlier={canMoveAnimation(blocks, { block: index }, -1)} later={canMoveAnimation(blocks, { block: index }, 1)} onEarlier={() => edit((current) => moveAnimation(current, { block: index }, -1))} onLater={() => edit((current) => moveAnimation(current, { block: index }, 1))} />
      <Grip label="Drag group" onStart={(event) => startDrag(event, { block: index }, true)} onEnd={endDrag} />
      <strong>Group</strong>
      <span className="animation-flow">{flowLabel}</span>
      <button type="button" className="danger-quiet" onClick={() => edit((current) => releaseAnimationGroup(current, index))}>Ungroup</button>
    </header>
    {open && <>
    <label>Start<select aria-label="When the group starts" value={block.group.start} onChange={(event) => edit((current) => patchAnimationGroup(current, index, { start: event.target.value as "click" | "together" | "chain" }))}><option value="click">On click</option><option value="together">Together</option><option value="chain">Chained</option></select></label>
    <label>Members<select aria-label="How the group members appear" value={block.group.mode} onChange={(event) => edit((current) => patchAnimationGroup(current, index, { mode: event.target.value as "together" | "chain" }))}><option value="together">All at once</option><option value="chain">One after another</option></select></label>
    <div className="animation-group-members">
      {block.members.map((member, memberIndex) => <div key={member.id}>
        {acceptMembers && <DropZone active={sameDrop(hover, { kind: "member", block: index, index: memberIndex })} onOver={() => setHover({ kind: "member", block: index, index: memberIndex })} onDrop={(event) => dropAt(event, { kind: "member", block: index, index: memberIndex })} />}
        <StepCard step={member} flowLabel={block.group.mode === "together" ? "All at once" : "One after another"} element={elements.find((item) => item.id === member.targetElementId)} selected={member.targetElementId === selectedId} morphStateCount={morphStateCount} showStart={false} open={openCards.has(member.id)} onToggle={() => onToggleMember(member.id)} earlier={canMoveAnimation(blocks, { block: index, member: memberIndex }, -1)} later={canMoveAnimation(blocks, { block: index, member: memberIndex }, 1)} selectElement={selectElement} onEarlier={() => edit((current) => moveAnimation(current, { block: index, member: memberIndex }, -1))} onLater={() => edit((current) => moveAnimation(current, { block: index, member: memberIndex }, 1))} onDragStart={(event) => startDrag(event, { block: index, member: memberIndex }, false)} onDragEnd={endDrag} onDragOver={() => { if (acceptMembers) setHover({ kind: "member", block: index, index: memberIndex }); }} onItemDrop={(event) => { if (acceptMembers) dropAt(event, { kind: "member", block: index, index: memberIndex }); }} patch={(patch, live) => patchStep(member.id, patch, live)} commit={commit} remove={() => edit((current) => removeAnimationStep(current, member.id))} />
      </div>)}
      {acceptMembers && <DropZone active={sameDrop(hover, { kind: "member", block: index, index: block.members.length })} onOver={() => setHover({ kind: "member", block: index, index: block.members.length })} onDrop={(event) => dropAt(event, { kind: "member", block: index, index: block.members.length })} />}
      {block.members.length === 0 && <p className="panel-help">Drop an element here, or add the selection.</p>}
    </div>
    <button type="button" className="add-animation" disabled={!selected} onClick={() => selected && edit((current) => insertAnimationStep(current, defaultAnimation(selected), index))}>Add {selected ? elementLabel(selected) : "selected element"}</button>
    </>}
  </section>;
}

function StepCard({ step, flowLabel, element, selected, morphStateCount, showStart, open, onToggle, earlier, later, selectElement, onEarlier, onLater, onDragStart, onDragEnd, onDragOver, onItemDrop, patch, commit, remove }: {
  step: AnimationStep;
  flowLabel: string;
  element?: SlideElement;
  selected?: boolean;
  morphStateCount: number;
  showStart: boolean;
  open: boolean;
  onToggle(): void;
  earlier: boolean;
  later: boolean;
  selectElement(id?: string): void;
  onEarlier(): void;
  onLater(): void;
  onDragStart(event: ReactDragEvent): void;
  onDragEnd(): void;
  onDragOver(): void;
  onItemDrop(event: ReactDragEvent): void;
  patch(patch: Partial<AnimationStep>, live?: boolean): void;
  commit(): void;
  remove(): void;
}) {
  return <div className={`animation-row${selected ? " involves-selection" : ""}`} onDragOver={(event) => { event.preventDefault(); event.stopPropagation(); onDragOver(); }} onDrop={onItemDrop}>
    <header>
      <button type="button" className="animation-collapse" aria-expanded={open} aria-label={open ? "Collapse animation" : "Expand animation"} onClick={onToggle}><span className={`codicon codicon-chevron-${open ? "down" : "right"}`} /></button>
      <MoveButtons earlier={earlier} later={later} onEarlier={onEarlier} onLater={onLater} />
      <Grip label={`Drag ${element ? elementLabel(element) : "animation"}`} onStart={onDragStart} onEnd={onDragEnd} />
      <button type="button" className="animation-target" disabled={!element} onClick={() => selectElement(element?.id)}>{element ? elementLabel(element) : "Missing element"}</button>
      <span className="animation-flow">{flowLabel}</span>
    </header>
    <div className="animation-summary">{step.phase} · {step.effect}</div>
    {open && <>
    <label>Effect<select value={step.effect} onChange={(event) => patch({ effect: event.target.value as AnimationStep["effect"], morphTo: event.target.value === "morph" || event.target.value === "count" ? (step.morphTo ?? 1) : undefined, countMode: event.target.value === "count" ? (step.countMode ?? "step") : undefined })}><option value="appear">appear</option><option value="pop">appear with animation</option><option value="fade">fade</option><option value="fly">fly</option><option value="morph">morph</option><option value="count">count</option></select></label>
    {showStart && <label>Start<select value={step.trigger} onChange={(event) => patch({ trigger: event.target.value as AnimationStep["trigger"] })}><option value="onClick">On click</option><option value="withPrevious">With previous</option><option value="afterPrevious">After previous</option></select></label>}
    {step.effect === "fly" && <label>Direction<select value={step.direction ?? "left"} onChange={(event) => patch({ direction: event.target.value as NonNullable<AnimationStep["direction"]> })}><option>left</option><option>right</option><option>up</option><option>down</option></select></label>}
    {step.effect === "morph" && <label>Morph to<select value={step.morphTo ?? 1} onChange={(event) => patch({ morphTo: Number(event.target.value) })}>{Array.from({ length: Math.max(1, morphStateCount) }, (_, index) => <option key={index} value={index}>{index + 1}</option>)}</select></label>}
    {step.effect === "count" && <>
      <label>Count<select value={step.countMode ?? "step"} onChange={(event) => { const countMode = event.target.value as NonNullable<AnimationStep["countMode"]>; patch({ countMode, morphTo: countMode === "state" ? (step.morphTo ?? 1) : step.morphTo }); }}><option value="step">Step</option><option value="stages">Stages</option><option value="state">Morph state</option><option value="to">Go to</option></select></label>
      {(step.countMode ?? "step") === "step" && <NumberField label="Step" value={step.countBy ?? 1} onChange={(countBy) => patch({ countBy }, true)} onCommit={commit} />}
      {step.countMode === "to" && <NumberField label="Target" value={step.countTo ?? 0} onChange={(countTo) => patch({ countTo }, true)} onCommit={commit} />}
      {step.countMode === "stages" && <NumberField label="Stage" value={(step.countStage ?? 0) + 1} min={1} onChange={(stage) => patch({ countStage: Math.max(0, Math.round(stage) - 1) }, true)} onCommit={commit} />}
      {step.countMode === "state" && <label>Morph to<select value={step.morphTo ?? 1} onChange={(event) => patch({ morphTo: Number(event.target.value) })}>{Array.from({ length: Math.max(1, morphStateCount) }, (_, index) => <option key={index} value={index}>{index + 1}</option>)}</select></label>}
      <label>Curve<select value={step.countCurve ?? "linear"} onChange={(event) => patch({ countCurve: event.target.value as NonNullable<AnimationStep["countCurve"]> })}><option value="linear">Linear</option><option value="ease-in">Slow then fast</option><option value="ease-out">Fast then slow</option></select></label>
      <label>Motion<select value={step.countMotion ?? (element?.type === "counter" ? element.motion : "pulse")} onChange={(event) => patch({ countMotion: event.target.value as NonNullable<AnimationStep["countMotion"]> })}><option value="none">None</option><option value="pulse">Grow then shrink</option><option value="slide">Slide digits</option></select></label>
    </>}
    <div className="field-grid"><NumberField label="Delay ms" value={step.delayMs} min={0} max={60000} onChange={(delayMs) => patch({ delayMs }, true)} onCommit={commit} /><NumberField label="Duration ms" value={step.durationMs} min={0} max={60000} onChange={(durationMs) => patch({ durationMs }, true)} onCommit={commit} /></div>
    <button type="button" className="danger-quiet" onClick={remove}>Remove animation</button>
    </>}
  </div>;
}

function MoveButtons({ earlier, later, onEarlier, onLater }: { earlier: boolean; later: boolean; onEarlier(): void; onLater(): void }) {
  return <span className="animation-move">
    <button type="button" aria-label="Move earlier" title="Move earlier" disabled={!earlier} onClick={onEarlier}><span className="codicon codicon-arrow-left" /></button>
    <button type="button" aria-label="Move later" title="Move later" disabled={!later} onClick={onLater}><span className="codicon codicon-arrow-right" /></button>
  </span>;
}

function Grip({ label, onStart, onEnd }: { label: string; onStart(event: ReactDragEvent): void; onEnd(): void }) {
  return <button type="button" className="animation-grip" draggable aria-label={label} title="Drag to move" onDragStart={onStart} onDragEnd={onEnd}><span className="codicon codicon-gripper" /></button>;
}

function DropZone({ active, onOver, onDrop }: { active: boolean; onOver(): void; onDrop(event: ReactDragEvent): void }) {
  return <div className={active ? "animation-drop active" : "animation-drop"} onDragOver={(event) => { event.preventDefault(); event.stopPropagation(); onOver(); }} onDrop={onDrop} />;
}

function sameDrop(hover: AnimationDrop | null, drop: AnimationDrop): boolean {
  if (!hover || hover.kind !== drop.kind) return false;
  return hover.kind === "block" && drop.kind === "block" ? hover.index === drop.index : hover.kind === "member" && drop.kind === "member" && hover.block === drop.block && hover.index === drop.index;
}

function readAddress(event: ReactDragEvent): AnimationAddress | null {
  const raw = event.dataTransfer.getData("application/x-slidepix-animation");
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as AnimationAddress;
    return typeof parsed.block === "number" ? parsed : null;
  } catch {
    return null;
  }
}

function defaultAnimation(element: SlideElement): AnimationStep {
  if (element.type === "counter") return { id: crypto.randomUUID(), targetElementId: element.id, phase: "entrance", effect: "count", trigger: "onClick", countMode: "to", countTo: element.to, countMotion: element.motion, delayMs: 0, durationMs: 800, easing: "ease-out" };
  return { id: crypto.randomUUID(), targetElementId: element.id, phase: "entrance", effect: "fade", trigger: "onClick", delayMs: 0, durationMs: 500, easing: "ease-out" };
}

function elementLabel(element: SlideElement): string {
  return element.name?.trim() || `${element.type}-${element.id.slice(0, 4)}`;
}
