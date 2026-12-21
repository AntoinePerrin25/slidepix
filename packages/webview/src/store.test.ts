import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDeck, duplicateSlide, parseDeckText, serializeDeck, type Deck, type HostToWebviewMessage } from "@slidepix/core";

vi.mock("./vscode", () => ({ postMessage: vi.fn() }));

import { postMessage } from "./vscode";
import { useDeckStore } from "./store";

function fixture(): Deck {
  const deck = createDeck("Queue");
  deck.slides[0]!.id = "slide-a";
  deck.slides[0]!.elements[0]!.id = "element-a";
  const second = duplicateSlide(deck.slides[0]!);
  second.id = "slide-b";
  second.elements[0]!.id = "element-b";
  deck.slides.push(second);
  return deck;
}

beforeEach(() => {
  vi.mocked(postMessage).mockClear();
  useDeckStore.setState({
    deck: undefined,
    confirmedDeck: undefined,
    revision: undefined,
    sourceUri: undefined,
    linkedSourceUri: undefined,
    error: undefined,
    gitConflict: false,
    selectedSlideId: undefined,
    selectedElementId: undefined,
    selectedElementIds: [],
    designTarget: undefined,
    zoom: 0.5,
    dirty: false,
    morphStates: {},
    externalChange: undefined,
    reloadRequested: false,
    pending: undefined,
    mergeState: undefined,
    historyPending: undefined,
    historyQueue: [],
    deferredCommands: [],
    historyError: undefined,
    canUndo: false,
    canRedo: false,
    edits: []
  });
});

describe("revision-safe persistence queue", () => {
  it("debounces preview commits", () => {
    vi.useFakeTimers();
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().preview((deck) => { deck.slides[0]!.notes = "typed"; });
    useDeckStore.getState().scheduleCommit();
    expect(postMessage).not.toHaveBeenCalled();
    vi.advanceTimersByTime(599);
    expect(postMessage).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(postMessage).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it("allows one in-flight write and coalesces later changes", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().mutate((deck) => { deck.slides[0]!.notes = "first"; });
    useDeckStore.getState().mutate((deck) => { deck.slides[0]!.title = "second"; });
    expect(postMessage).toHaveBeenCalledTimes(1);

    const first = firstEdit();
    const submitted = parseDeckText(first.text);
    expect(submitted.ok).toBe(true);
    if (!submitted.ok) return;
    useDeckStore.getState().handleEditResult(accepted(first.requestId, submitted.deck, "revision-1"));

    expect(postMessage).toHaveBeenCalledTimes(2);
    const second = vi.mocked(postMessage).mock.calls[1]![0];
    expect(second.type).toBe("replaceDocument");
    if (second.type === "replaceDocument") {
      const parsed = parseDeckText(second.text);
      expect(parsed.ok && parsed.deck.slides[0]!.notes).toBe("first");
      expect(parsed.ok && parsed.deck.slides[0]!.title).toBe("second");
      expect(second.baseRevision).toBe("revision-1");
    }
  });

  it("rebases a pending edit over an independent external change", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().mutate((deck) => { deck.slides[0]!.notes = "mine"; });
    const external = structuredClone(base);
    external.slides[1]!.notes = "external";
    useDeckStore.getState().setFromHost(external, "revision-external", "asset", "linked");

    expect(useDeckStore.getState().mergeState).toBeUndefined();
    expect(postMessage).toHaveBeenCalledTimes(2);
    const retry = vi.mocked(postMessage).mock.calls[1]![0];
    if (retry.type !== "replaceDocument") return;
    const parsed = parseDeckText(retry.text);
    expect(parsed.ok && parsed.deck.slides.map((slide) => slide.notes)).toEqual(["mine", "external"]);
  });

  it("holds a dirty deck when the file changed outside the editor", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().mutate((deck) => { deck.slides[0]!.notes = "mine"; });
    const external = structuredClone(base);
    external.slides[0]!.title = "From disk";
    vi.mocked(postMessage).mockClear();
    useDeckStore.getState().setFromHost(external, "revision-disk", "asset", "linked", { external: true });
    expect(useDeckStore.getState().externalChange?.revision).toBe("revision-disk");
    expect(useDeckStore.getState().deck?.slides[0]?.notes).toBe("mine");
    useDeckStore.getState().commit();
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("keeps the open slide until Reload after an outside file change", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    const external = structuredClone(base);
    external.slides[0]!.title = "From disk";
    useDeckStore.getState().setFromHost(external, "revision-disk", "asset", "linked", { external: true });
    expect(useDeckStore.getState().deck?.slides[0]?.title).toBe(base.slides[0]!.title);
    expect(useDeckStore.getState().externalChange?.revision).toBe("revision-disk");
    useDeckStore.getState().setFromHost(external, "revision-disk", "asset", "linked");
    expect(useDeckStore.getState().deck?.slides[0]?.title).toBe(base.slides[0]!.title);
    vi.mocked(postMessage).mockClear();
    useDeckStore.getState().reloadExternal();
    expect(postMessage).toHaveBeenCalledWith({ type: "reloadDeck" });
    useDeckStore.getState().setFromHost(external, "revision-disk", "asset", "linked");
    expect(useDeckStore.getState().deck?.slides[0]?.title).toBe("From disk");
    expect(useDeckStore.getState().externalChange).toBeUndefined();
  });

  it("applies the disk deck when the VS Code Reload action finishes", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    const external = structuredClone(base);
    external.slides[0]!.title = "From disk";
    useDeckStore.getState().setFromHost(external, "revision-disk", "asset", "linked", { external: true });
    expect(useDeckStore.getState().deck?.slides[0]?.title).toBe(base.slides[0]!.title);
    useDeckStore.getState().setFromHost(external, "revision-disk", "asset", "linked", { reloaded: true });
    expect(useDeckStore.getState().deck?.slides[0]?.title).toBe("From disk");
    expect(useDeckStore.getState().externalChange).toBeUndefined();
  });

  it("pauses on a true concurrent conflict", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().mutate((deck) => { deck.slides[0]!.title = "Mine"; });
    const external = structuredClone(base);
    external.slides[0]!.title = "External";
    useDeckStore.getState().setFromHost(external, "revision-external", "asset", "linked");

    expect(useDeckStore.getState().mergeState?.conflicts[0]).toMatchObject({ kind: "value", slideId: "slide-a" });
    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  it("keeps the deck retryable when a WorkspaceEdit is rejected", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().mutate((deck) => { deck.slides[0]!.notes = "mine"; });
    const request = firstEdit();
    useDeckStore.getState().handleEditResult({ version: 2, type: "documentEditResult", requestId: request.requestId, accepted: false, revision: "revision-0", text: serializeDeck(base), reason: "applyFailed", message: "Rejected" });
    expect(useDeckStore.getState().error).toBeUndefined();
    expect(useDeckStore.getState().historyError).toBe("Rejected");
    expect(useDeckStore.getState().pending).toBeUndefined();
    expect(useDeckStore.getState().dirty).toBe(true);
    expect(useDeckStore.getState().deck?.slides[0]?.notes).toBe("mine");
    useDeckStore.getState().commit();
    expect(postMessage).toHaveBeenCalledTimes(2);
    expect(vi.mocked(postMessage).mock.calls[1]![0].type).toBe("replaceDocument");
  });

  it("ignores a late document edit failure when nothing is pending", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().handleEditResult({ version: 2, type: "documentEditResult", requestId: "late", accepted: false, revision: "revision-0", text: serializeDeck(base), reason: "applyFailed", message: "Late" });
    expect(useDeckStore.getState().error).toBeUndefined();
    expect(useDeckStore.getState().historyError).toBeUndefined();
    expect(useDeckStore.getState().deck).toEqual(base);
  });

  it("does not enqueue undo during a merge or replay it after resolution", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().mutate((deck) => { deck.slides[0]!.title = "Mine"; });
    const external = structuredClone(base);
    external.slides[0]!.title = "External";
    useDeckStore.getState().setFromHost(external, "revision-external", "asset", "linked");
    useDeckStore.getState().runCommand("undo");
    useDeckStore.getState().runCommand("redo");
    expect(useDeckStore.getState().historyQueue).toEqual([]);
    useDeckStore.setState({ historyQueue: ["undo"] });
    const conflict = useDeckStore.getState().mergeState?.conflicts[0];
    if (!conflict) throw new Error("expected a merge conflict");
    useDeckStore.getState().resolveMergeConflict(conflict.id, "ours");
    expect(useDeckStore.getState().mergeState).toBeUndefined();
    expect(useDeckStore.getState().historyQueue).toEqual([]);
    expect(vi.mocked(postMessage).mock.calls.some((call) => call[0].type === "history")).toBe(false);
  });

  it("drops a queued undo when the latest deck is kept", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().mutate((deck) => { deck.slides[0]!.title = "Mine"; });
    const external = structuredClone(base);
    external.slides[0]!.title = "External";
    useDeckStore.getState().setFromHost(external, "revision-external", "asset", "linked");
    useDeckStore.setState({ historyQueue: ["undo"] });
    useDeckStore.getState().useLatestDeck();
    expect(useDeckStore.getState().historyQueue).toEqual([]);
    expect(useDeckStore.getState().deck?.slides[0]?.title).toBe("External");
    expect(vi.mocked(postMessage).mock.calls.some((call) => call[0].type === "history")).toBe(false);
  });

  it("flushes a preview before posting present or embed", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().preview((deck) => { deck.slides[0]!.notes = "mine"; });
    useDeckStore.getState().runCommand("present");
    expect(vi.mocked(postMessage).mock.calls[0]![0].type).toBe("replaceDocument");
    const request = firstEdit();
    const submitted = parseDeckText(request.text);
    if (!submitted.ok) return;
    useDeckStore.getState().handleEditResult(accepted(request.requestId, submitted.deck, "revision-1"));
    expect(vi.mocked(postMessage).mock.calls[1]![0]).toMatchObject({ type: "command", command: "present" });

    useDeckStore.getState().preview((deck) => { deck.slides[0]!.notes = "again"; });
    useDeckStore.getState().postDeferred({ version: 2, type: "embedMedia" });
    const embedEdit = vi.mocked(postMessage).mock.calls.at(-1)![0];
    expect(embedEdit.type).toBe("replaceDocument");
  });

  it("defers save until the pending write is acknowledged", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().mutate((deck) => { deck.slides[0]!.notes = "mine"; });
    useDeckStore.getState().runCommand("save");
    expect(postMessage).toHaveBeenCalledTimes(1);

    const request = firstEdit();
    const submitted = parseDeckText(request.text);
    if (!submitted.ok) return;
    useDeckStore.getState().handleEditResult(accepted(request.requestId, submitted.deck, "revision-1"));
    expect(postMessage).toHaveBeenCalledTimes(2);
    expect(vi.mocked(postMessage).mock.calls[1]![0]).toMatchObject({ type: "command", command: "save" });
  });

  it("flushes edits before sending an acknowledged history request", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().preview((deck) => { deck.slides[0]!.notes = "mine"; });
    useDeckStore.getState().runCommand("undo");
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(vi.mocked(postMessage).mock.calls[0]![0].type).toBe("replaceDocument");

    const request = firstEdit();
    const submitted = parseDeckText(request.text);
    if (!submitted.ok) return;
    useDeckStore.getState().handleEditResult(accepted(request.requestId, submitted.deck, "revision-1"));
    expect(vi.mocked(postMessage).mock.calls[1]![0]).toMatchObject({ type: "history", command: "undo" });
  });

  it("serializes rapid undo and redo requests", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().runCommand("undo");
    useDeckStore.getState().runCommand("redo");
    expect(postMessage).toHaveBeenCalledTimes(1);
    const undo = vi.mocked(postMessage).mock.calls[0]![0];
    if (undo.type !== "history") return;
    useDeckStore.getState().handleHistoryResult({ version: 2, type: "historyResult", requestId: undo.requestId, command: "undo", ok: true, revision: "revision-undo", text: serializeDeck(base), deck: base });
    expect(vi.mocked(postMessage).mock.calls[1]![0]).toMatchObject({ type: "history", command: "redo" });
  });

  it("acknowledges a no-op history command", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().runCommand("undo");
    const request = vi.mocked(postMessage).mock.calls[0]![0];
    if (request.type !== "history") return;
    useDeckStore.getState().handleHistoryResult({ version: 2, type: "historyResult", requestId: request.requestId, command: "undo", ok: true, revision: "revision-0", text: serializeDeck(base), deck: base });
    expect(useDeckStore.getState().historyPending).toBeUndefined();
    expect(useDeckStore.getState().deck).toEqual(base);
  });

  it("reports a failed history request without invalidating the deck", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().runCommand("undo");
    const request = vi.mocked(postMessage).mock.calls[0]![0];
    if (request.type !== "history") return;
    useDeckStore.getState().handleHistoryResult({ version: 2, type: "historyResult", requestId: request.requestId, command: "undo", ok: false, revision: "revision-0", text: serializeDeck(base), deck: base, error: "History failed" });
    expect(useDeckStore.getState().deck).toEqual(base);
    expect(useDeckStore.getState().error).toBeUndefined();
    expect(useDeckStore.getState().historyError).toBe("History failed");
  });

  it("tracks host undo availability after a persisted edit", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().mutate((deck) => { deck.slides[0]!.elements = []; });
    const request = firstEdit();
    const submitted = parseDeckText(request.text);
    if (!submitted.ok) return;
    useDeckStore.getState().handleEditResult({ ...accepted(request.requestId, submitted.deck, "revision-1"), canUndo: true, canRedo: false });
    expect(useDeckStore.getState().canUndo).toBe(true);
    expect(useDeckStore.getState().canRedo).toBe(false);
  });
});

describe("element selection", () => {
  it("replaces the selection by default and toggles with additive", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().selectElement("element-a");
    expect(useDeckStore.getState().selectedElementIds).toEqual(["element-a"]);
    useDeckStore.getState().selectElement("element-b", true);
    expect(useDeckStore.getState().selectedElementIds).toEqual(["element-a", "element-b"]);
    expect(useDeckStore.getState().selectedElementId).toBe("element-b");
    useDeckStore.getState().selectElement("element-a", true);
    expect(useDeckStore.getState().selectedElementIds).toEqual(["element-b"]);
    useDeckStore.getState().selectSlide("slide-b");
    expect(useDeckStore.getState().selectedElementIds).toEqual([]);
  });

  it("leaves design mode when a slide is selected", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().setDesignTarget({ kind: "layout", id: "missing" });
    useDeckStore.getState().selectSlide("slide-b");
    expect(useDeckStore.getState().designTarget).toBeUndefined();
    expect(useDeckStore.getState().selectedSlideId).toBe("slide-b");
  });

  it("selects the next slide, or the previous when the last one disappears", () => {
    const base = fixture();
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().selectSlide("slide-a");
    const withoutFirst = structuredClone(base);
    withoutFirst.slides = withoutFirst.slides.filter((slide) => slide.id !== "slide-a");
    useDeckStore.getState().setFromHost(withoutFirst, "revision-1", "asset", "linked");
    expect(useDeckStore.getState().selectedSlideId).toBe("slide-b");

    const restored = fixture();
    useDeckStore.getState().setFromHost(restored, "revision-2", "asset", "linked");
    useDeckStore.getState().selectSlide("slide-b");
    const withoutLast = structuredClone(restored);
    withoutLast.slides = withoutLast.slides.filter((slide) => slide.id !== "slide-b");
    useDeckStore.getState().setFromHost(withoutLast, "revision-3", "asset", "linked");
    expect(useDeckStore.getState().selectedSlideId).toBe("slide-a");
  });

  it("keeps a multi-selection and a component selection after the host echoes the deck", () => {
    const base = fixture();
    const inside = structuredClone(base.slides[0]!.elements[0]!);
    inside.id = "inside";
    inside.morphKey = "inside-morph";
    const sibling = structuredClone(base.slides[0]!.elements[0]!);
    sibling.id = "element-c";
    sibling.morphKey = "element-c";
    base.slides[0]!.elements.push(sibling);
    base.components.widget = { name: "Widget", width: 200, height: 80, elements: [inside] };
    useDeckStore.getState().setFromHost(base, "revision-0", "asset", "linked");
    useDeckStore.getState().selectElement("element-a");
    useDeckStore.getState().selectElement("element-c", true);
    useDeckStore.getState().setFromHost(structuredClone(base), "revision-1", "asset", "linked");
    expect(useDeckStore.getState().selectedElementIds).toEqual(["element-a", "element-c"]);
    useDeckStore.getState().setDesignTarget({ kind: "component", id: "widget" });
    useDeckStore.getState().selectElement("inside");
    useDeckStore.getState().setFromHost(structuredClone(base), "revision-2", "asset", "linked");
    expect(useDeckStore.getState().selectedElementIds).toEqual(["inside"]);
  });
});

function firstEdit(): Extract<Parameters<typeof postMessage>[0], { type: "replaceDocument" }> {
  const message = vi.mocked(postMessage).mock.calls[0]![0];
  if (message.type !== "replaceDocument") throw new Error("Expected a document edit");
  return message;
}

function accepted(requestId: string, deck: Deck, revision: string): Extract<HostToWebviewMessage, { type: "documentEditResult" }> {
  return { version: 2, type: "documentEditResult", requestId, accepted: true, revision, text: serializeDeck(deck), deck };
}
