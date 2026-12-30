import { describe, expect, it } from "vitest";
import { createDeck, parseDeckText, serializeDeck, type AnimationStep } from "./schema.js";
import { animationGraph, animationGraphTicks, animationOffsets, canMoveAnimation, describeAnimationEffect, dropAnimation, dropAnimationTargets, insertAnimationGroup, insertAnimationStep, patchAnimationGroup, releaseAnimationGroup, removeAnimationStep, writeAnimationBlocks, readAnimationBlocks, moveAnimation, type AnimationBlock } from "./animations.js";

function step(id: string, target: string): AnimationStep {
  return { id, targetElementId: target, phase: "entrance", effect: "fade", trigger: "onClick", delayMs: 0, durationMs: 500, easing: "ease-out" };
}

function grouped(id: string, members: AnimationStep[], mode: "together" | "chain" = "together", start: "click" | "together" | "chain" = "click"): AnimationBlock {
  return { kind: "group", group: { id, mode, start, at: 0 }, members };
}

function shape(blocks: AnimationBlock[]): string[] {
  return blocks.map((block) => block.kind === "step" ? block.step.id : `${block.group.id}[${block.members.map((member) => member.id).join(",")}]`);
}

describe("animation groups", () => {
  it("lifts the first member out, then into the previous group", () => {
    const blocks = [
      grouped("A", [step("a1", "e"), step("a2", "e")]),
      grouped("B", [step("b1", "e"), step("b2", "e")])
    ];
    const source = blocks[1];
    if (source?.kind === "group") source.members[0]!.trigger = "withPrevious";
    const lifted = moveAnimation(blocks, { block: 1, member: 0 }, -1);
    expect(shape(lifted)).toEqual(["A[a1,a2]", "b1", "B[b2]"]);
    expect(lifted[1]).toMatchObject({ kind: "step", step: { id: "b1", trigger: "onClick" } });
    const joined = moveAnimation(lifted, { block: 1 }, -1);
    expect(shape(joined)).toEqual(["A[a1,a2,b1]", "B[b2]"]);
    const extracted = moveAnimation(joined, { block: 0, member: 2 }, 1);
    expect(shape(extracted)).toEqual(["A[a1,a2]", "b1", "B[b2]"]);
    const restored = moveAnimation(extracted, { block: 1 }, 1);
    expect(shape(restored)).toEqual(["A[a1,a2]", "B[b1,b2]"]);
  });

  it("moves a whole group one block at a time and lets a loose step join the neighboring group", () => {
    const blocks = [
      { kind: "step" as const, step: step("loose", "e") },
      grouped("A", [step("a1", "e")])
    ];
    expect(shape(moveAnimation(blocks, { block: 1 }, -1))).toEqual(["A[a1]", "loose"]);
    expect(shape(moveAnimation(blocks, { block: 0 }, 1))).toEqual(["A[loose,a1]"]);
    const swapped = [
      { kind: "step" as const, step: step("a", "e") },
      { kind: "step" as const, step: step("b", "e") }
    ];
    expect(shape(moveAnimation(swapped, { block: 0 }, 1))).toEqual(["b", "a"]);
  });

  it("drops a member at the end of another group", () => {
    const blocks = [
      grouped("A", [step("a1", "e"), step("a2", "e")]),
      grouped("B", [step("b1", "e"), step("b2", "e")])
    ];
    const dropped = dropAnimation(blocks, { block: 1, member: 0 }, { kind: "member", block: 0, index: 2 });
    expect(shape(dropped)).toEqual(["A[a1,a2,b1]", "B[b2]"]);
  });

  it("writes group triggers and keeps an empty group in place", () => {
    const deck = createDeck();
    const slide = deck.slides[0]!;
    const target = slide.elements[0]!.id;
    writeAnimationBlocks(slide, [
      grouped("empty", []),
      grouped("A", [step("a1", target), step("a2", target)], "chain", "click"),
      grouped("B", [step("b1", target)], "together", "chain")
    ]);
    expect(slide.animationGroups.map((group) => group.at)).toEqual([0, 1, 2]);
    expect(slide.timeline.map((item) => item.trigger)).toEqual(["onClick", "afterPrevious", "afterPrevious"]);
    expect(readAnimationBlocks(slide).map((block) => block.kind === "group" ? block.group.id : "step")).toEqual(["empty", "A", "B"]);
    const parsed = parseDeckText(serializeDeck(deck));
    expect(parsed.ok).toBe(true);
  });

  it("starts a whole group after the previous chain finishes", () => {
    const step = (trigger: "onClick" | "afterPrevious" | "withPrevious") => ({ trigger, delayMs: 0, durationMs: 500 });
    expect(animationOffsets([
      step("onClick"),
      step("afterPrevious"),
      step("afterPrevious"),
      step("afterPrevious"),
      step("withPrevious"),
      step("withPrevious")
    ])).toEqual([0, 500, 1000, 1500, 1500, 1500]);
    expect(animationOffsets([
      step("onClick"),
      { trigger: "withPrevious", delayMs: 0, durationMs: 800 },
      step("afterPrevious")
    ])).toEqual([0, 0, 800]);
  });

  it("keeps an emptied group when its target is removed", () => {
    const deck = createDeck();
    const slide = deck.slides[0]!;
    const target = slide.elements[0]!.id;
    writeAnimationBlocks(slide, [
      grouped("A", [step("a1", target)]),
      { kind: "step", step: step("loose", target) }
    ]);
    dropAnimationTargets(slide, new Set([target]));
    expect(slide.timeline).toEqual([]);
    expect(slide.animationGroups.map((group) => group.id)).toEqual(["A"]);
  });

  it("leaves a loose step in place between two members of the same group", () => {
    const deck = createDeck();
    const slide = deck.slides[0]!;
    const target = slide.elements[0]!.id;
    slide.animationGroups = [{ id: "A", mode: "chain", start: "click", at: 0 }];
    slide.timeline = [
      { ...step("a1", target), groupId: "A" },
      step("loose", target),
      { ...step("a2", target), groupId: "A" }
    ];
    writeAnimationBlocks(slide, readAnimationBlocks(slide));
    expect(slide.timeline.map((item) => item.id)).toEqual(["a1", "loose", "a2"]);
    expect(slide.timeline[1]?.groupId).toBeUndefined();
    expect(slide.timeline[2]?.groupId).toBeUndefined();
    expect(slide.timeline[0]?.groupId).toBe("A");
  });

  it("writes together and chain triggers, and ignores an empty removal set", () => {
    const deck = createDeck();
    const slide = deck.slides[0]!;
    const target = slide.elements[0]!.id;
    writeAnimationBlocks(slide, [
      grouped("together", [step("t1", target), step("t2", target)], "together", "together"),
      grouped("chain", [step("c1", target)], "chain", "chain")
    ]);
    expect(slide.timeline.map((item) => [item.id, item.trigger, item.groupId])).toEqual([
      ["t1", "withPrevious", "together"],
      ["t2", "withPrevious", "together"],
      ["c1", "afterPrevious", "chain"]
    ]);
    dropAnimationTargets(slide, new Set());
    expect(slide.timeline).toHaveLength(3);
  });

  it("releases, removes, inserts, and refuses a no-op drop", () => {
    const target = "e";
    const blocks = [grouped("A", [step("a1", target), step("a2", target)])];
    const released = releaseAnimationGroup(blocks, 0);
    expect(shape(released)).toEqual(["a1", "a2"]);
    expect(released.every((block) => block.kind === "step" && block.step.trigger === "onClick" && !block.step.groupId)).toBe(true);
    expect(shape(releaseAnimationGroup(blocks, 4))).toEqual(["A[a1,a2]"]);

    const removed = removeAnimationStep(blocks, "a1");
    expect(shape(removed)).toEqual(["A[a2]"]);
    expect(shape(removeAnimationStep(removed, "a2"))).toEqual(["A[]"]);

    const inserted = insertAnimationStep(blocks, step("extra", target), 0);
    expect(shape(inserted)).toEqual(["A[a1,a2,extra]"]);
    const loose = insertAnimationStep(blocks, step("loose", target), 9);
    expect(shape(loose)).toEqual(["A[a1,a2]", "loose"]);
    const withGroup = insertAnimationGroup(blocks, { id: "B", mode: "chain", start: "click", at: 99 });
    expect(shape(withGroup)).toEqual(["A[a1,a2]", "B[]"]);
    const patched = patchAnimationGroup(withGroup, 1, { mode: "together", start: "chain" });
    expect(shape(patched)).toEqual(["A[a1,a2]", "B[]"]);
    expect(patched[1]).toMatchObject({ kind: "group", group: { start: "chain", mode: "together", at: 1 } });
    expect(patchAnimationGroup([{ kind: "step", step: step("loose", target) }], 0, { mode: "together" })).toEqual([{ kind: "step", step: step("loose", target) }]);

    expect(shape(dropAnimation(blocks, { block: 0, member: 0 }, { kind: "member", block: 0, index: 0 }))).toEqual(["A[a1,a2]"]);
    expect(shape(dropAnimation(blocks, { block: 0, member: 0 }, { kind: "member", block: 0, index: 1 }))).toEqual(["A[a1,a2]"]);
  });

  it("orders empty groups by position, then by the later declaration", () => {
    const deck = createDeck();
    const slide = deck.slides[0]!;
    slide.timeline = [];
    slide.animationGroups = [
      { id: "early", mode: "together", start: "click", at: 0 },
      { id: "late", mode: "together", start: "click", at: 0 }
    ];
    expect(readAnimationBlocks(slide).map((block) => block.kind === "group" ? block.group.id : "step")).toEqual(["early", "late"]);
    slide.animationGroups = [
      { id: "low", mode: "together", start: "click", at: 0 },
      { id: "high", mode: "together", start: "click", at: 3 }
    ];
    expect(readAnimationBlocks(slide).map((block) => block.kind === "group" ? block.group.id : "step")).toEqual(["low", "high"]);
  });

  it("reorders members inside a group and refuses a move that has nowhere to go", () => {
    const blocks = [grouped("A", [step("a1", "e"), step("a2", "e"), step("a3", "e")])];
    expect(canMoveAnimation(blocks, { block: 0, member: 1 }, -1)).toBe(true);
    expect(canMoveAnimation(blocks, { block: 0, member: 1 }, 1)).toBe(true);
    expect(canMoveAnimation(blocks, { block: 0, member: -1 }, -1)).toBe(false);
    expect(canMoveAnimation(blocks, { block: 0, member: 3 }, 1)).toBe(false);
    expect(canMoveAnimation(blocks, { block: 4 }, 1)).toBe(false);
    expect(canMoveAnimation(blocks, { block: 0 }, -1)).toBe(false);
    expect(canMoveAnimation(blocks, { block: 0 }, 1)).toBe(false);
    expect(canMoveAnimation([grouped("A", [step("a1", "e")]), { kind: "step", step: step("b", "e") }], { block: 0 }, 1)).toBe(true);
    expect(shape(moveAnimation(blocks, { block: 0, member: 1 }, -1))).toEqual(["A[a2,a1,a3]"]);
    expect(shape(moveAnimation(blocks, { block: 0, member: 1 }, 1))).toEqual(["A[a1,a3,a2]"]);
    expect(shape(moveAnimation(blocks, { block: 0, member: 9 }, 1))).toEqual(["A[a1,a2,a3]"]);
    expect(shape(moveAnimation(blocks, { block: 3 }, 1))).toEqual(["A[a1,a2,a3]"]);
  });

  it("drops a loose step or a whole group, and ignores a drop onto the same place", () => {
    const loose = [
      { kind: "step" as const, step: step("a", "e") },
      { kind: "step" as const, step: step("b", "e") }
    ];
    expect(shape(dropAnimation(loose, { block: 0 }, { kind: "block", index: 0 }))).toEqual(["a", "b"]);
    expect(shape(dropAnimation(loose, { block: 0 }, { kind: "block", index: 1 }))).toEqual(["a", "b"]);
    expect(shape(dropAnimation(loose, { block: 0 }, { kind: "block", index: 2 }))).toEqual(["b", "a"]);
    const three = [
      { kind: "step" as const, step: step("a", "e") },
      { kind: "step" as const, step: step("b", "e") },
      { kind: "step" as const, step: step("c", "e") }
    ];
    expect(shape(dropAnimation(three, { block: 0 }, { kind: "member", block: 2, index: 0 }))).toEqual(["b", "a", "c"]);
    expect(shape(dropAnimation(loose, { block: 1 }, { kind: "member", block: 0, index: 0 }))).toEqual(["b", "a"]);
    expect(shape(dropAnimation(loose, { block: 9 }, { kind: "block", index: 0 }))).toEqual(["a", "b"]);

    const groupedBlocks = [grouped("A", [step("a1", "e"), step("a2", "e"), step("a3", "e")])];
    expect(shape(dropAnimation(groupedBlocks, { block: 0 }, { kind: "member", block: 0, index: 0 }))).toEqual(["A[a1,a2,a3]"]);
    expect(shape(dropAnimation(groupedBlocks, { block: 0, member: 0 }, { kind: "member", block: 0, index: 2 }))).toEqual(["A[a2,a1,a3]"]);
    expect(shape(dropAnimation(groupedBlocks, { block: 0, member: 2 }, { kind: "member", block: 0, index: 0 }))).toEqual(["A[a3,a1,a2]"]);
    expect(shape(removeAnimationStep([{ kind: "step", step: step("loose", "e") }, ...groupedBlocks], "loose"))).toEqual(["A[a1,a2,a3]"]);
    expect(shape(removeAnimationStep(loose, "missing"))).toEqual(["a", "b"]);

    const mixed = [grouped("A", [step("a1", "e")]), { kind: "step" as const, step: step("b", "e") }];
    expect(shape(dropAnimation(mixed, { block: 0 }, { kind: "block", index: 2 }))).toEqual(["b", "A[a1]"]);
  });

  it("includes delay when a step waits for the previous one to finish", () => {
    expect(animationOffsets([
      { trigger: "onClick", delayMs: 100, durationMs: 500 },
      { trigger: "afterPrevious", delayMs: 50, durationMs: 200 },
      { trigger: "withPrevious", delayMs: 25, durationMs: 10 }
    ])).toEqual([0, 600, 600]);
  });

  it("graphs each click with delay after the chained previous end", () => {
    const graph = animationGraph([
      { id: "a", targetElementId: "title", phase: "entrance", effect: "appear", trigger: "onClick", delayMs: 0, durationMs: 0, easing: "ease-out" },
      { id: "b", targetElementId: "body", phase: "entrance", effect: "fade", trigger: "afterPrevious", delayMs: 200, durationMs: 400, easing: "ease-out", groupId: "g1" },
      { id: "c", targetElementId: "body", phase: "entrance", effect: "fly", trigger: "withPrevious", delayMs: 0, durationMs: 500, easing: "ease-out", direction: "left", groupId: "g1" },
      { id: "d", targetElementId: "title", phase: "entrance", effect: "morph", trigger: "onClick", delayMs: 0, durationMs: 300, easing: "ease-in-out", morphTo: 1 }
    ]);
    expect(graph).toHaveLength(2);
    expect(graph[0]).toMatchObject({
      click: 1,
      clickEnd: 1,
      repeat: 1,
      endMs: 600,
      lanes: [
        { id: "a", playMs: 0, endMs: 0, effect: "appear" },
        { id: "b", offsetMs: 0, playMs: 200, endMs: 600, delayMs: 200 },
        { id: "c", offsetMs: 0, playMs: 0, endMs: 500, groupId: "g1" }
      ]
    });
    expect(graph[1]).toMatchObject({ click: 2, clickEnd: 2, repeat: 1, endMs: 300, lanes: [{ id: "d", playMs: 0, morphTo: 1 }] });
    expect(describeAnimationEffect({ effect: "fly", direction: "up" })).toBe("fly up");
    expect(describeAnimationEffect({ effect: "morph", morphTo: 2 })).toBe("morph to 3");
    expect(describeAnimationEffect({ effect: "fade" })).toBe("fade");
    expect(animationGraphTicks(0)).toEqual([0]);
    expect(animationGraphTicks(500)).toEqual([0, 200, 500]);
    expect(animationGraphTicks(1300)).toEqual([0, 500, 1300]);
    expect(animationGraphTicks(1100)).toEqual([0, 200, 400, 600, 800, 1100]);
  });

  it("graphs a together group as overlapping starts and a chained group after it", () => {
    const deck = createDeck();
    const slide = deck.slides[0]!;
    const target = slide.elements[0]!.id;
    writeAnimationBlocks(slide, [
      grouped("together", [{ ...step("t1", target), durationMs: 400 }, { ...step("t2", target), durationMs: 400 }], "together", "click"),
      grouped("chain", [{ ...step("c1", target), durationMs: 200 }, { ...step("c2", target), durationMs: 200 }], "chain", "chain")
    ]);
    expect(animationGraph(slide.timeline, slide.elements)[0]?.lanes.map((lane) => [lane.id, lane.offsetMs, lane.trigger])).toEqual([
      ["t1", 0, "onClick"],
      ["t2", 0, "withPrevious"],
      ["c1", 400, "afterPrevious"],
      ["c2", 600, "afterPrevious"]
    ]);
  });

  it("repeats a step count click until the counter reaches To", () => {
    const deck = createDeck();
    const slide = deck.slides[0]!;
    slide.elements.push({
      id: "counter-1",
      morphKey: "counter-1",
      type: "counter",
      x: 0,
      y: 0,
      width: 400,
      height: 120,
      rotation: 0,
      opacity: 1,
      z: 1,
      locked: false,
      hidden: false,
      value: 0,
      from: 0,
      to: 3,
      step: 1,
      stages: [],
      decimals: 0,
      prefix: "",
      suffix: "",
      padWidth: 0,
      padAlign: "right" as const,
      padZero: false,
      curve: "linear",
      motion: "slide",
      bindMorph: false,
      style: { fontFamily: "system-ui", fontSize: 72, fontWeight: 700, color: "#111827", textAlign: "center" }
    });
    slide.timeline = [{ id: "count-1", targetElementId: "counter-1", phase: "entrance", effect: "count", trigger: "onClick", countMode: "step", countBy: 1, delayMs: 0, durationMs: 800, easing: "ease-out" }];
    expect(animationGraph(slide.timeline, slide.elements)).toEqual([
      expect.objectContaining({ click: 1, clickEnd: 3, repeat: 3, lanes: [expect.objectContaining({ id: "count-1" })] })
    ]);
  });

  it("compacts nested counter step clicks until one counter finishes", () => {
    const deck = createDeck();
    const slide = deck.slides[0]!;
    const counter = (id: string, to: number) => ({
      id,
      morphKey: id,
      type: "counter" as const,
      x: 0,
      y: 0,
      width: 400,
      height: 120,
      rotation: 0,
      opacity: 1,
      z: 1,
      locked: false,
      hidden: false,
      value: 0,
      from: 0,
      to,
      step: 1,
      stages: [],
      decimals: 0,
      prefix: "",
      suffix: "",
      padWidth: 0,
      padAlign: "right" as const,
      padZero: false,
      curve: "linear" as const,
      motion: "slide" as const,
      bindMorph: false,
      style: { fontFamily: "system-ui", fontSize: 72, fontWeight: 700, color: "#111827", textAlign: "center" as const }
    });
    slide.elements.push(counter("counter-a", 3), counter("counter-b", 2));
    slide.timeline = [
      { id: "count-a", targetElementId: "counter-a", phase: "entrance", effect: "count", trigger: "onClick", countMode: "step", countBy: 1, delayMs: 0, durationMs: 800, easing: "ease-out" },
      { id: "count-b", targetElementId: "counter-b", phase: "entrance", effect: "count", trigger: "withPrevious", countMode: "step", countBy: 1, delayMs: 0, durationMs: 800, easing: "ease-out" }
    ];
    expect(animationGraph(slide.timeline, slide.elements).map((click) => [click.click, click.clickEnd, click.repeat, click.lanes.map((lane) => lane.id)])).toEqual([
      [1, 2, 2, ["count-a", "count-b"]],
      [3, 3, 1, ["count-a"]]
    ]);
  });
});
