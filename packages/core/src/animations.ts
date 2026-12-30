import { countPlayCount } from "./counter.js";
import type { AnimationStep, Slide, SlideElement } from "./schema.js";

export type AnimationGroup = Slide["animationGroups"][number];
export type AnimationBlock =
  | { kind: "step"; step: AnimationStep }
  | { kind: "group"; group: AnimationGroup; members: AnimationStep[] };
export type AnimationAddress = { block: number; member?: number };
export type AnimationDrop =
  | { kind: "block"; index: number }
  | { kind: "member"; block: number; index: number };

export function readAnimationBlocks(slide: Pick<Slide, "timeline" | "animationGroups">): AnimationBlock[] {
  const groups = new Map(slide.animationGroups.map((group) => [group.id, { ...group }]));
  const consumed = new Set<number>();
  const blocks: AnimationBlock[] = [];
  for (let index = 0; index < slide.timeline.length; index += 1) {
    if (consumed.has(index)) continue;
    const step = slide.timeline[index]!;
    const group = step.groupId ? groups.get(step.groupId) : undefined;
    if (step.groupId && group && !blocks.some((block) => block.kind === "group" && block.group.id === group.id)) {
      const members: AnimationStep[] = [];
      for (let memberIndex = index; memberIndex < slide.timeline.length; memberIndex += 1) {
        const candidate = slide.timeline[memberIndex]!;
        if (candidate.groupId !== step.groupId) break;
        consumed.add(memberIndex);
        members.push({ ...candidate });
      }
      blocks.push({ kind: "group", group, members });
      continue;
    }
    consumed.add(index);
    blocks.push({ kind: "step", step: loosen(step) });
  }
  const used = new Set(blocks.flatMap((block) => block.kind === "group" ? [block.group.id] : []));
  const empties = slide.animationGroups
    .map((group, index) => ({ group: { ...group }, index }))
    .filter(({ group }) => !used.has(group.id))
    .sort((left, right) => right.group.at - left.group.at || right.index - left.index);
  for (const { group } of empties) {
    const at = Math.min(Math.max(group.at, 0), blocks.length);
    blocks.splice(at, 0, { kind: "group", group, members: [] });
  }
  return blocks;
}

export function writeAnimationBlocks(slide: Slide, blocks: readonly AnimationBlock[]): void {
  const timeline: AnimationStep[] = [];
  const groups: AnimationGroup[] = [];
  blocks.forEach((block, index) => {
    if (block.kind === "step") {
      timeline.push(loosen(block.step));
      return;
    }
    groups.push({ ...block.group, at: index });
    block.members.forEach((member, memberIndex) => {
      timeline.push({
        ...member,
        groupId: block.group.id,
        trigger: memberIndex === 0 ? triggerFor(block.group.start) : block.group.mode === "together" ? "withPrevious" : "afterPrevious"
      });
    });
  });
  slide.timeline = timeline;
  slide.animationGroups = groups;
}

export function dropAnimationTargets(slide: Slide, removed: ReadonlySet<string>): void {
  if (removed.size === 0) return;
  const blocks = readAnimationBlocks(slide).flatMap((block): AnimationBlock[] => {
    if (block.kind === "step") return removed.has(block.step.targetElementId) ? [] : [block];
    return [{ ...block, members: block.members.filter((step) => !removed.has(step.targetElementId)) }];
  });
  writeAnimationBlocks(slide, blocks);
}

export function canMoveAnimation(blocks: readonly AnimationBlock[], address: AnimationAddress, direction: -1 | 1): boolean {
  const block = blocks[address.block];
  if (!block) return false;
  if (block.kind === "group" && address.member !== undefined) {
    return address.member >= 0 && address.member < block.members.length && (direction < 0 || address.member < block.members.length);
  }
  if (direction < 0) return address.block > 0;
  return address.block < blocks.length - 1;
}

export function moveAnimation(blocks: readonly AnimationBlock[], address: AnimationAddress, direction: -1 | 1): AnimationBlock[] {
  const next = cloneBlocks(blocks);
  const block = next[address.block];
  if (!block) return next;
  if (block.kind === "group" && address.member !== undefined) {
    const member = address.member;
    const item = block.members[member];
    if (!item) return next;
    if (direction < 0 && member > 0) {
      block.members.splice(member - 1, 2, item, block.members[member - 1]!);
      return next;
    }
    if (direction > 0 && member < block.members.length - 1) {
      block.members.splice(member, 2, block.members[member + 1]!, item);
      return next;
    }
    block.members.splice(member, 1);
    const loose = { kind: "step" as const, step: detach(item) };
    next.splice(direction < 0 ? address.block : address.block + 1, 0, loose);
    return next;
  }
  if (direction < 0) {
    if (address.block === 0) return cloneBlocks(blocks);
    const previous = next[address.block - 1]!;
    if (block.kind === "step" && previous.kind === "group") {
      previous.members.push(block.step);
      next.splice(address.block, 1);
      return next;
    }
    next.splice(address.block - 1, 2, block, previous);
    return next;
  }
  if (address.block >= next.length - 1) return cloneBlocks(blocks);
  const following = next[address.block + 1]!;
  if (block.kind === "step" && following.kind === "group") {
    following.members.unshift(block.step);
    next.splice(address.block, 1);
    return next;
  }
  next.splice(address.block, 2, following, block);
  return next;
}

export function dropAnimation(blocks: readonly AnimationBlock[], from: AnimationAddress, to: AnimationDrop): AnimationBlock[] {
  const source = blocks[from.block];
  if (!source) return cloneBlocks(blocks);
  if (source.kind === "group" && from.member === undefined && to.kind === "member") return cloneBlocks(blocks);
  if (isSameDrop(source, from, to)) return cloneBlocks(blocks);
  const next = cloneBlocks(blocks);
  const moving = take(next, from);
  if (!moving) return cloneBlocks(blocks);
  insert(next, from, moving, to);
  return next;
}

export function releaseAnimationGroup(blocks: readonly AnimationBlock[], index: number): AnimationBlock[] {
  const next = cloneBlocks(blocks);
  const block = next[index];
  if (!block || block.kind !== "group") return next;
  next.splice(index, 1, ...block.members.map((step) => ({ kind: "step" as const, step: detach(step) })));
  return next;
}

export function removeAnimationStep(blocks: readonly AnimationBlock[], stepId: string): AnimationBlock[] {
  return cloneBlocks(blocks).flatMap((block): AnimationBlock[] => {
    if (block.kind === "step") return block.step.id === stepId ? [] : [block];
    return [{ ...block, members: block.members.filter((step) => step.id !== stepId) }];
  });
}

export function insertAnimationStep(blocks: readonly AnimationBlock[], step: AnimationStep, groupIndex?: number): AnimationBlock[] {
  const next = cloneBlocks(blocks);
  if (groupIndex !== undefined && next[groupIndex]?.kind === "group") {
    next[groupIndex].members.push(step);
    return next;
  }
  next.push({ kind: "step", step: loosen(step) });
  return next;
}

export function insertAnimationGroup(blocks: readonly AnimationBlock[], group: AnimationGroup): AnimationBlock[] {
  const next = cloneBlocks(blocks);
  next.push({ kind: "group", group: { ...group, at: next.length }, members: [] });
  return next;
}

export function patchAnimationGroup(blocks: readonly AnimationBlock[], index: number, patch: Partial<Pick<AnimationGroup, "mode" | "start">>): AnimationBlock[] {
  const next = cloneBlocks(blocks);
  const block = next[index];
  if (block?.kind !== "group") return next;
  block.group = { ...block.group, ...patch };
  return next;
}

export type AnimationGraphLane = {
  id: string;
  targetElementId: string;
  groupId?: string;
  phase: AnimationStep["phase"];
  effect: AnimationStep["effect"];
  trigger: AnimationStep["trigger"];
  direction?: AnimationStep["direction"];
  morphTo?: number;
  countMode?: AnimationStep["countMode"];
  countBy?: number;
  countTo?: number;
  delayMs: number;
  durationMs: number;
  /** Start of the wait relative to this click, from `animationOffsets`. */
  offsetMs: number;
  /** When the effect starts: offset plus delay. */
  playMs: number;
  /** When the effect ends. */
  endMs: number;
};

export type AnimationGraphClick = {
  click: number;
  /** Last presentation click covered by this panel when step counts are compacted. */
  clickEnd: number;
  /** How many presentation clicks this panel stands for. */
  repeat: number;
  endMs: number;
  lanes: AnimationGraphLane[];
};

/** Start offset of each step in one click. `withPrevious` shares the previous step's start. `afterPrevious` waits for the latest end of the steps that started together. */
export function animationOffsets(steps: readonly Pick<AnimationStep, "trigger" | "delayMs" | "durationMs">[]): number[] {
  const offsets: number[] = [];
  let start = 0;
  let end = 0;
  for (const step of steps) {
    const offset = step.trigger === "withPrevious" ? start : step.trigger === "afterPrevious" ? end : 0;
    const finished = offset + step.delayMs + step.durationMs;
    offsets.push(offset);
    if (step.trigger === "withPrevious") end = Math.max(end, finished);
    else {
      start = offset;
      end = finished;
    }
  }
  return offsets;
}

/** Derived Gantt view of a slide timeline. Click sequences match presentation `advance()`; times come from `animationOffsets`. Step and stages counts compact into one panel, unless two counters share clicks and then finish at different times. */
export function animationGraph(steps: readonly AnimationStep[], elements: readonly SlideElement[] = []): AnimationGraphClick[] {
  if (!steps.length) return [];
  const offsets = animationOffsets(steps);
  const groups: AnimationGraphClick[] = [];
  steps.forEach((step, index) => {
    if (step.trigger === "onClick" || groups.length === 0) {
      groups.push({ click: groups.length + 1, clickEnd: groups.length + 1, repeat: 1, endMs: 0, lanes: [] });
    }
    const click = groups[groups.length - 1]!;
    const offsetMs = offsets[index] ?? 0;
    const playMs = offsetMs + step.delayMs;
    const endMs = playMs + step.durationMs;
    click.lanes.push({
      id: step.id,
      targetElementId: step.targetElementId,
      groupId: step.groupId,
      phase: step.phase,
      effect: step.effect,
      trigger: step.trigger,
      direction: step.direction,
      morphTo: step.morphTo,
      countMode: step.countMode,
      countBy: step.countBy,
      countTo: step.countTo,
      delayMs: step.delayMs,
      durationMs: step.durationMs,
      offsetMs,
      playMs,
      endMs
    });
    click.endMs = Math.max(click.endMs, endMs);
  });
  const clicks: AnimationGraphClick[] = [];
  let nextClick = 1;
  for (const group of groups) {
    const remaining = group.lanes.map((lane) => countLanePlays(lane, elements));
    let first = true;
    while (first || remaining.some((plays) => plays > 0)) {
      const countRemaining = remaining.filter((plays, index) => group.lanes[index]?.effect === "count" && plays > 0);
      const repeat = countRemaining.length ? Math.min(...countRemaining) : 1;
      const lanes = group.lanes.filter((lane, index) => lane.effect !== "count" ? first : remaining[index]! > 0)
        .map((lane) => first ? lane : { ...lane, trigger: "onClick" as const, offsetMs: 0, playMs: lane.delayMs, endMs: lane.delayMs + lane.durationMs });
      if (!lanes.length) break;
      clicks.push({
        click: nextClick,
        clickEnd: nextClick + repeat - 1,
        repeat,
        endMs: Math.max(...lanes.map((lane) => lane.endMs), 0),
        lanes
      });
      nextClick += repeat;
      for (let index = 0; index < remaining.length; index += 1) {
        if (group.lanes[index]?.effect === "count" && remaining[index]! > 0) remaining[index]! -= repeat;
      }
      first = false;
    }
  }
  return clicks;
}

function countLanePlays(lane: AnimationGraphLane, elements: readonly SlideElement[]): number {
  if (lane.effect !== "count") return 0;
  const counter = elements.find((element) => element.id === lane.targetElementId);
  if (counter?.type !== "counter") return 1;
  return countPlayCount(counter, { countMode: lane.countMode, countBy: lane.countBy, countTo: lane.countTo, morphTo: lane.morphTo });
}

export function describeAnimationEffect(step: Pick<AnimationStep, "effect" | "direction" | "morphTo" | "countMode">): string {
  if (step.effect === "fly") return `fly ${step.direction ?? "left"}`;
  if (step.effect === "morph") return `morph to ${(step.morphTo ?? 1) + 1}`;
  if (step.effect === "pop") return "appear with animation";
  if (step.effect === "count") return `count ${step.countMode ?? "step"}`;
  return step.effect;
}

export function animationGraphTicks(endMs: number): number[] {
  if (endMs <= 0) return [0];
  const step = endMs <= 400 ? 100 : endMs <= 1200 ? 200 : endMs <= 3000 ? 500 : 1000;
  const ticks = [0];
  for (let time = step; time < endMs; time += step) ticks.push(time);
  const last = ticks[ticks.length - 1] ?? 0;
  if (last !== endMs) {
    if (endMs - last < step * 0.75) ticks[ticks.length - 1] = endMs;
    else ticks.push(endMs);
  }
  return ticks;
}

function triggerFor(start: AnimationGroup["start"]): AnimationStep["trigger"] {
  if (start === "together") return "withPrevious";
  if (start === "chain") return "afterPrevious";
  return "onClick";
}

function loosen(step: AnimationStep): AnimationStep {
  const next = { ...step, trigger: step.trigger };
  delete next.groupId;
  return next;
}

function cloneBlocks(blocks: readonly AnimationBlock[]): AnimationBlock[] {
  return structuredClone(blocks) as AnimationBlock[];
}

function isSameDrop(source: AnimationBlock, from: AnimationAddress, to: AnimationDrop): boolean {
  if (source.kind === "group" && from.member !== undefined) {
    return to.kind === "member" && to.block === from.block && (to.index === from.member || to.index === from.member + 1);
  }
  return to.kind === "block" && (to.index === from.block || to.index === from.block + 1);
}

function take(blocks: AnimationBlock[], from: AnimationAddress): AnimationBlock | undefined {
  const source = blocks[from.block];
  if (!source) return undefined;
  if (source.kind === "group" && from.member !== undefined) {
    const [step] = source.members.splice(from.member, 1);
    return step ? { kind: "step", step: detach(step) } : undefined;
  }
  const [block] = blocks.splice(from.block, 1);
  if (!block) return undefined;
  return block.kind === "step" ? { kind: "step", step: detach(block.step) } : block;
}

function detach(step: AnimationStep): AnimationStep {
  const next = { ...step, trigger: "onClick" as const };
  delete next.groupId;
  return next;
}

function insert(blocks: AnimationBlock[], from: AnimationAddress, moving: AnimationBlock, to: AnimationDrop): void {
  const removedWholeBlock = from.member === undefined;
  if (to.kind === "block") {
    let index = to.index;
    if (removedWholeBlock && from.block < to.index) index -= 1;
    blocks.splice(Math.max(0, Math.min(index, blocks.length)), 0, moving);
    return;
  }
  let blockIndex = to.block;
  if (removedWholeBlock && from.block < to.block) blockIndex -= 1;
  const target = blocks[blockIndex];
  if (!target || target.kind !== "group" || moving.kind !== "step") {
    const fallback = Math.min(blockIndex + (removedWholeBlock ? 0 : 1), blocks.length);
    blocks.splice(Math.max(0, fallback), 0, moving);
    return;
  }
  let memberIndex = to.index;
  if (!removedWholeBlock && from.block === to.block && from.member !== undefined && from.member < to.index) memberIndex -= 1;
  target.members.splice(Math.max(0, Math.min(memberIndex, target.members.length)), 0, moving.step);
}
