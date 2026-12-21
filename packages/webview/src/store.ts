import { create } from "zustand";
import {
  addMorphState,
  mergeDecks,
  persistDeckMorphStates,
  removeMorphState,
  restoreDeckMorphStates,
  serializeDeck,
  showMorphState,
  syncDeckGeometry,
  syncMorphState,
  type Deck,
  type DeckMergeConflict,
  type DeckMergeResolution,
  type HistoryEdit,
  type HostToWebviewMessage,
  type WebviewToHostMessage
} from "@slidepix/core";
import { canEditDocument } from "./presence";
import { slideAfterRemoval } from "./rail";
import { postMessage } from "./vscode";

type PendingEdit = {
  requestId: string;
  baseDeck: Deck;
  text: string;
};

type MergeState = {
  base: Deck;
  ours: Deck;
  theirs: Deck;
  theirsRevision: string;
  resolutions: Record<string, DeckMergeResolution>;
  conflicts: DeckMergeConflict[];
};

type DeferredCommand =
  | Extract<WebviewToHostMessage, { type: "command" }>
  | Extract<WebviewToHostMessage, { type: "embedMedia" }>
  | Extract<WebviewToHostMessage, { type: "versionDiff" }>;
type HistoryCommand = "undo" | "redo";

export type DeckStore = {
  deck?: Deck;
  confirmedDeck?: Deck;
  revision?: string;
  sourceUri?: string;
  linkedSourceUri?: string;
  error?: string;
  gitConflict: boolean;
  selectedSlideId?: string;
  selectedElementId?: string;
  selectedElementIds: string[];
  designTarget?: { kind: "layout" | "component"; id: string };
  zoom: number;
  morphStates: Record<string, number>;
  dirty: boolean;
  pending?: PendingEdit;
  mergeState?: MergeState;
  historyPending?: { requestId: string; command: HistoryCommand };
  historyQueue: HistoryCommand[];
  deferredCommands: DeferredCommand[];
  historyError?: string;
  canUndo: boolean;
  canRedo: boolean;
  edits: HistoryEdit[];
  externalChange?: { deck: Deck; revision: string; sourceUri: string; linkedSourceUri: string };
  reloadRequested: boolean;
  setFromHost(deck: Deck, revision: string, sourceUri: string, linkedSourceUri: string, history?: { canUndo?: boolean; canRedo?: boolean; edits?: HistoryEdit[]; external?: boolean; reloaded?: boolean }): void;
  reloadExternal(): void;
  setInvalid(message: string, gitConflict: boolean, sourceUri: string, linkedSourceUri: string): void;
  handleEditResult(message: Extract<HostToWebviewMessage, { type: "documentEditResult" }>): void;
  handleHistoryResult(message: Extract<HostToWebviewMessage, { type: "historyResult" }>): void;
  clearHistoryError(): void;
  selectSlide(id: string): void;
  selectElement(id?: string, additive?: boolean): void;
  setDesignTarget(target?: { kind: "layout" | "component"; id: string }): void;
  setZoom(zoom: number): void;
  selectMorphState(index: number): void;
  addMorphState(): void;
  removeMorphState(index: number): void;
  preview(mutator: (draft: Deck) => void): void;
  scheduleCommit(): void;
  commit(): void;
  mutate(mutator: (draft: Deck) => void): void;
  runCommand(command: Extract<DeferredCommand, { type: "command" }>["command"], slideIds?: string[], requestId?: string): void;
  postDeferred(message: DeferredCommand): void;
  resolveMergeConflict(id: string, resolution: DeckMergeResolution): void;
  useLatestDeck(): void;
};

let commitTimer: ReturnType<typeof setTimeout> | undefined;

export const useDeckStore = create<DeckStore>((set, get) => {
  const drainCommands = (state: DeckStore) => {
    if (state.pending || state.dirty || state.mergeState || state.error || state.historyPending) return;
    const history = state.historyQueue[0];
    if (history) {
      const requestId = crypto.randomUUID();
      set({ historyPending: { requestId, command: history }, historyQueue: state.historyQueue.slice(1) });
      postMessage({ type: "history", requestId, command: history });
      return;
    }
    if (state.deferredCommands.length) {
      const [command, ...remaining] = state.deferredCommands;
      set({ deferredCommands: remaining });
      if (command) postMessage(command);
      drainCommands(get());
    }
  };

  const flush = () => {
    if (!canEditDocument()) return;
    const state = get();
    if (state.pending || state.mergeState || state.error || state.externalChange || !state.dirty || !state.deck || !state.confirmedDeck || !state.revision) {
      drainCommands(state);
      return;
    }
    const text = serializeDeck(persistedDeck(state.deck, state.morphStates));
    if (text === serializeDeck(state.confirmedDeck)) {
      set({ dirty: false });
      drainCommands(get());
      return;
    }
    const requestId = crypto.randomUUID();
    set({
      pending: {
        requestId,
        baseDeck: structuredClone(state.confirmedDeck),
        text
      },
      dirty: false
    });
    postMessage({ type: "replaceDocument", requestId, baseRevision: state.revision, text });
  };

  const acceptHostDeck = (incoming: Deck, revision: string) => {
    const deck = structuredClone(incoming);
    syncDeckGeometry(deck);
    const state = get();
    if (state.pending?.text === serializeDeck(deck)) {
      set({
        confirmedDeck: structuredClone(deck),
        revision,
        pending: undefined,
        deck: state.dirty ? state.deck : editorDeck(deck, state.morphStates),
        error: undefined,
        gitConflict: false
      });
      flush();
      return;
    }

    if ((state.pending || state.dirty) && state.deck && state.confirmedDeck) {
      const base = state.pending?.baseDeck ?? state.confirmedDeck;
      const ours = persistedDeck(state.deck, state.morphStates);
      const result = mergeDecks(base, ours, deck);
      if (result.ok) {
        set({ deck: editorDeck(result.deck, state.morphStates), confirmedDeck: structuredClone(deck), revision, pending: undefined, dirty: true, error: undefined, gitConflict: false });
        flush();
      } else {
        set({
          confirmedDeck: structuredClone(deck),
          revision,
          pending: undefined,
          mergeState: { base, ours, theirs: deck, theirsRevision: revision, resolutions: {}, conflicts: result.conflicts }
        });
      }
      return;
    }

    set((current) => selectionState(current, deck, {
      deck: editorDeck(deck, current.morphStates),
      confirmedDeck: structuredClone(deck),
      revision,
      dirty: false,
      pending: undefined,
      mergeState: undefined,
      error: undefined,
      gitConflict: false
    }));
    drainCommands(get());
  };

  return {
    zoom: 0.5,
    morphStates: {},
    dirty: false,
    gitConflict: false,
    selectedElementIds: [],
    historyQueue: [],
    deferredCommands: [],
    canUndo: false,
    canRedo: false,
    edits: [],
    reloadRequested: false,
    setFromHost: (deck, revision, sourceUri, linkedSourceUri, history) => {
      set({
        sourceUri,
        linkedSourceUri,
        canUndo: history?.canUndo ?? get().canUndo,
        canRedo: history?.canRedo ?? get().canRedo,
        edits: history?.edits ?? get().edits
      });
      if (history?.external && !history.reloaded && !get().reloadRequested) {
        set({ externalChange: { deck, revision, sourceUri, linkedSourceUri } });
        return;
      }
      if (get().externalChange && !history?.reloaded && !get().reloadRequested) return;
      set({ externalChange: undefined, reloadRequested: false });
      acceptHostDeck(deck, revision);
    },
    reloadExternal: () => {
      if (commitTimer) clearTimeout(commitTimer);
      commitTimer = undefined;
      set({ dirty: false, pending: undefined, reloadRequested: true });
      postMessage({ type: "reloadDeck" });
    },
    setInvalid: (message, gitConflict, sourceUri, linkedSourceUri) => set({ error: message, gitConflict, sourceUri, linkedSourceUri, pending: undefined }),
    handleEditResult: (message) => {
      const state = get();
      if (state.pending && state.pending.requestId !== message.requestId) return;
      const matchesPending = state.pending?.requestId === message.requestId;
      const delivered = (message.accepted || message.reason === "stale") && message.deck;
      if (!matchesPending && !delivered) return;
      if (message.canUndo !== undefined || message.canRedo !== undefined || message.edits) {
        set({ canUndo: message.canUndo ?? false, canRedo: message.canRedo ?? false, edits: message.edits ?? get().edits });
      }
      if (delivered && message.deck) {
        if (get().externalChange && !get().reloadRequested) return;
        acceptHostDeck(message.deck, message.revision);
        return;
      }
      set({
        pending: undefined,
        dirty: Boolean(get().deck),
        historyError: message.message ?? "SlidePix could not apply the document edit."
      });
    },
    handleHistoryResult: (message) => {
      const state = get();
      if (state.historyPending?.requestId !== message.requestId) return;
      set({
        historyPending: undefined,
        canUndo: message.canUndo ?? state.canUndo,
        canRedo: message.canRedo ?? state.canRedo,
        edits: message.edits ?? state.edits
      });
      if (!message.ok || !message.deck) {
        set({ historyError: message.error ?? `SlidePix could not ${message.command}.` });
        drainCommands(get());
        return;
      }
      if (get().externalChange && !get().reloadRequested) return;
      acceptHostDeck(message.deck, message.revision);
    },
    clearHistoryError: () => set({ historyError: undefined }),
    selectSlide: (id) => set({ selectedSlideId: id, selectedElementId: undefined, selectedElementIds: [], designTarget: undefined }),
    selectElement: (id, additive = false) => set((state) => {
      if (!id) return { selectedElementId: undefined, selectedElementIds: [] };
      if (!additive) return { selectedElementId: id, selectedElementIds: [id] };
      const selected = state.selectedElementIds.includes(id)
        ? state.selectedElementIds.filter((item) => item !== id)
        : [...state.selectedElementIds, id];
      return { selectedElementId: selected.at(-1), selectedElementIds: selected };
    }),
    setDesignTarget: (target) => set({ designTarget: target, selectedElementId: undefined, selectedElementIds: [] }),
    setZoom: (zoom) => set({ zoom: Math.min(1.5, Math.max(0.1, zoom)) }),
    selectMorphState: (index) => {
      const state = get();
      const deck = state.deck;
      const slideId = state.selectedSlideId ?? deck?.slides[0]?.id;
      if (!deck || !slideId) return;
      const next = structuredClone(deck);
      const slide = next.slides.find((item) => item.id === slideId);
      if (!slide) return;
      showMorphState(slide, state.morphStates[slideId] ?? 0, index);
      set({ deck: next, morphStates: { ...state.morphStates, [slideId]: Math.max(0, index) } });
    },
    addMorphState: () => {
      const state = get();
      const deck = state.deck;
      const slideId = state.selectedSlideId ?? deck?.slides[0]?.id;
      if (!canEditDocument() || !deck || !slideId || state.mergeState) return;
      const next = structuredClone(deck);
      const slide = next.slides.find((item) => item.id === slideId);
      if (!slide) return;
      const index = addMorphState(slide, state.morphStates[slideId] ?? 0);
      syncDeckGeometry(next);
      set({ deck: next, morphStates: { ...state.morphStates, [slideId]: index }, dirty: true });
      flush();
    },
    removeMorphState: (index) => {
      const state = get();
      const deck = state.deck;
      const slideId = state.selectedSlideId ?? deck?.slides[0]?.id;
      if (!canEditDocument() || !deck || !slideId || state.mergeState) return;
      const next = structuredClone(deck);
      const slide = next.slides.find((item) => item.id === slideId);
      if (!slide) return;
      const showing = removeMorphState(slide, index, state.morphStates[slideId] ?? 0);
      syncDeckGeometry(next);
      set({ deck: next, morphStates: { ...state.morphStates, [slideId]: showing }, dirty: true });
      flush();
    },
    preview: (mutator) => {
      const deck = get().deck;
      if (!canEditDocument() || !deck || get().mergeState) return;
      const next = structuredClone(deck);
      mutator(next);
      syncDeckGeometry(next);
      syncShowingMorphStates(next, get().morphStates);
      set({ deck: next, dirty: true });
    },
    scheduleCommit: () => {
      if (!canEditDocument()) return;
      if (commitTimer) clearTimeout(commitTimer);
      commitTimer = setTimeout(flush, 600);
    },
    commit: () => {
      if (!canEditDocument()) return;
      if (commitTimer) clearTimeout(commitTimer);
      commitTimer = undefined;
      flush();
    },
    mutate: (mutator) => {
      const deck = get().deck;
      if (!canEditDocument() || !deck || get().mergeState) return;
      const next = structuredClone(deck);
      mutator(next);
      syncDeckGeometry(next);
      syncShowingMorphStates(next, get().morphStates);
      set({ deck: next, dirty: true });
      flush();
    },
    runCommand: (command, slideIds, requestId) => {
      if (command === "undo" || command === "redo") {
        if (get().mergeState) return;
        set((state) => ({ historyQueue: [...state.historyQueue, command] }));
      } else {
        set((state) => ({ deferredCommands: [...state.deferredCommands, { version: 2, type: "command", command, slideIds, requestId }] }));
      }
      if (commitTimer) clearTimeout(commitTimer);
      commitTimer = undefined;
      if (get().dirty) flush(); else drainCommands(get());
    },
    postDeferred: (message) => {
      set((state) => ({ deferredCommands: [...state.deferredCommands, message] }));
      if (commitTimer) clearTimeout(commitTimer);
      commitTimer = undefined;
      if (get().dirty) flush(); else drainCommands(get());
    },
    resolveMergeConflict: (id, resolution) => {
      const mergeState = get().mergeState;
      if (!mergeState) return;
      const resolutions = { ...mergeState.resolutions, [id]: resolution };
      const result = mergeDecks(mergeState.base, mergeState.ours, mergeState.theirs, resolutions);
      if (result.ok) {
        set({ deck: editorDeck(result.deck, get().morphStates), confirmedDeck: structuredClone(mergeState.theirs), revision: mergeState.theirsRevision, mergeState: undefined, dirty: true, historyQueue: [] });
        flush();
      } else {
        set({ mergeState: { ...mergeState, resolutions, conflicts: result.conflicts } });
      }
    },
    useLatestDeck: () => {
      const mergeState = get().mergeState;
      if (!mergeState) return;
      set((state) => selectionState(state, mergeState.theirs, {
        deck: editorDeck(mergeState.theirs, get().morphStates),
        confirmedDeck: structuredClone(mergeState.theirs),
        revision: mergeState.theirsRevision,
        mergeState: undefined,
        pending: undefined,
        dirty: false,
        historyQueue: []
      }));
      drainCommands(get());
    }
  };
});

function persistedDeck(deck: Deck, showing: Record<string, number>): Deck {
  const next = structuredClone(deck);
  persistDeckMorphStates(next, showing);
  syncDeckGeometry(next);
  return next;
}

function editorDeck(deck: Deck, showing: Record<string, number>): Deck {
  const next = structuredClone(deck);
  restoreDeckMorphStates(next, showing);
  syncDeckGeometry(next);
  return next;
}

function syncShowingMorphStates(deck: Deck, showing: Record<string, number>): void {
  for (const slide of deck.slides) {
    if (!slide.morphStates.length) continue;
    syncMorphState(slide, showing[slide.id] ?? 0);
    const ids = new Set(slide.elements.map((element) => element.id));
    for (const state of slide.morphStates) {
      for (const id of Object.keys(state.poses)) if (!ids.has(id)) delete state.poses[id];
      for (const element of slide.elements) {
        if (!state.poses[element.id]) state.poses[element.id] = { x: element.x, y: element.y, width: element.width, height: element.height, rotation: element.rotation, opacity: element.opacity };
      }
    }
  }
}

function selectionState(state: DeckStore, deck: Deck, patch: Partial<DeckStore>): Partial<DeckStore> {
  const previousIds = state.deck?.slides.map((slide) => slide.id) ?? [];
  const selectedSlideId = deck.slides.some((slide) => slide.id === state.selectedSlideId)
    ? state.selectedSlideId
    : slideAfterRemoval(previousIds, state.selectedSlideId ?? "") ?? deck.slides[0]?.id;
  const slide = deck.slides.find((item) => item.id === selectedSlideId);
  const design = state.designTarget;
  const designElements = design?.kind === "layout"
    ? deck.layouts[design.id]?.elements
    : design?.kind === "component"
      ? deck.components[design.id]?.elements
      : undefined;
  const pool = designElements ?? slide?.elements ?? [];
  const layout = slide?.layout ? deck.layouts[slide.layout] : undefined;
  const selectedElementIds = (state.selectedElementIds ?? []).filter((id) => {
    if (id.startsWith("slot:")) return Boolean(layout?.elements.some((element) => element.id === id.slice(5)));
    return pool.some((element) => element.id === id);
  });
  const selectedElementId = selectedElementIds.includes(state.selectedElementId ?? "") ? state.selectedElementId : selectedElementIds.at(-1);
  return { ...patch, selectedSlideId, selectedElementId, selectedElementIds };
}
