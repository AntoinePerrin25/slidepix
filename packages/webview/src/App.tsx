import Moveable from "react-moveable";
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ClipboardEvent as ReactClipboardEvent, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import {
  CITATION_CHEAT_SHEET,
  bibliographyBody,
  citedEntries,
  collectMembers,
  descendants,
  dropAnimationTargets,
  duplicateElementOntoFollowingSlides,
  duplicateSlide,
  expandCitationMarkers,
  connectorBendPoint,
  groupElements,
  movePathHandle,
  nearestAnchor,
  parseBibliography,
  parseChartFile,
  parseChartTable,
  resolveChartData,
  seriesColumn,
  sheetFromChart,
  writeChartSheet,
  pathHandles,
  reidentifyElements,
  removedElementIds,
  scaleMembers,
  topLevelIds,
  withoutElements,
  ungroupElements,
  unionBox,
  elementSchema,
  fitAspectBoxInSlide,
  slideSize,
  slideAtMorphState,
  morphStateCount,
  ensureMorphStates,
  fitLockedAspectBox,
  heightForLockedAspect,
  renderMarkdown,
  widthForLockedAspect,
  type ChartColumnRole,
  type Citation,
  type Deck,
  type HistoryEdit,
  type HostToWebviewMessage,
  type MediaStorage,
  type PathHandle,
  type SelectionHighlight,
  type Slide,
  type SlideElement,
  type Transition,
  manimElementAspectRatio,
  manimRenderFingerprint,
  manimSettingsFingerprint,
  type ManimOrientation,
  type ManimQuality
} from "@slidepix/core";
import { AnimationBoard } from "./animation-board";
import { NumberField, RangeField } from "./fields";
import { SlideView, slidePoint, slidePointFromClient, type ChromeBox, type ChromeKind } from "./SlideView";
import { pasteDelta } from "./paste";
import { clamp, cropBoxByEdges, localPointerDelta, panCrop, type CropBox } from "./geometry";
import { applyAlign, applyDistribute, type AlignAction, type AlignRelativeTo, type DistributeAction } from "./align";
import { RepeatControl, TemplateMenu, useMenuAnchor } from "./insert-ui";
import { RibbonScroll } from "./ribbon-scroll";
import { applyRepeat, planRepeat, type RepeatGrid } from "./repeat";
import { applySlideTemplate } from "./templates";
import { coveredBySelectedGroup, defersCanvasDrill, drillSelection, elementsAtPoint, keepsCurrentSelection, nextCanvasClick } from "./selection";
import { mergeSnapGuides, peerBoxes, resizeEdges, snapMove, snapResize, snapThreshold, type GapMark, type SnapGuide } from "./snap";
import { railDropIndex, slideAfterRemoval } from "./rail";
import { syncNamedShapes } from "./shape-batch";
import { useDeckStore } from "./store";
import { insertTextTab, toggleInlineMarkdown, toggleMarkdownList, type TextSelection } from "./text-format";
import { clearManimProgress, notifyToast, onManimProgress, onManimProgressClear, onToast, publishManimProgress, updateToasts, type ToastMessage } from "./toasts";
import { VersionDiffPanel } from "./version-diff";
import { ackHtmlEmbed, setHtmlEmbedHost } from "./html-embed-host";
import { onHostMessage, postMessage } from "./vscode";
import { assetCacheKey, collaborationView, ghostPoses, localPreview, noteAssets, peerMarks, setCollaboration, subscribeCollaboration, textLockHolder } from "./presence";
import { jsPDF } from "jspdf";
import { captureSlidePng, describeExportError, inlineImages, inlineVideos } from "./export-capture";

type Tab = "properties" | "layers" | "animations" | "bibliography";
const transitionTypes: Transition["type"][] = ["none", "fade", "slide-left", "slide-right", "slide-up", "slide-down", "morph"];
type MediaResult = { reference: string; storage: MediaStorage };
const pendingAssets = new Map<string, (result?: MediaResult, error?: string) => void>();
const pendingChartData = new Map<string, (message: Extract<HostToWebviewMessage, { type: "chartDataReady" }>) => void>();
const pendingFonts = new Map<string, (family?: string, error?: string) => void>();
const pendingBibliography = new Map<string, (message: Extract<HostToWebviewMessage, { type: "bibliographySelected" }>) => void>();
const pendingManimScripts = new Map<string, (message: Extract<HostToWebviewMessage, { type: "manimScriptSelected" }>) => void>();
const pendingManimCreates = new Map<string, (message: Extract<HostToWebviewMessage, { type: "manimScriptCreated" }>) => void>();
const pendingManimScenes = new Map<string, (message: Extract<HostToWebviewMessage, { type: "manimScenesListed" }>) => void>();
const pendingManimRenders = new Map<string, (message: Extract<HostToWebviewMessage, { type: "manimRenderResult" }>) => void>();
const pendingManimRenderAll = new Map<string, (message: Extract<HostToWebviewMessage, { type: "manimRenderAllResult" }>) => void>();
const manimHostAcked = new Set<string>();
let manimUiBusy = false;
let requestCapture: ((format: "pdf" | "png") => void) | undefined;
let manimSetupTimer = 0;
const manimRenderedFingerprints = new Map<string, string>();
const SLIDEPIX_CLIPBOARD_TYPE = "application/x-slidepix-elements+json";
type SlidePixClipboard = { version: 1; token: string; deckId: string; sourceSlideId: string; elements: SlideElement[] };
type TextFormatCommand = "bold" | "italic" | "unordered-list" | "ordered-list";
type InlineTextEditorHandle = { format(command: TextFormatCommand): void; focus(): void };
let slidepixClipboard: SlidePixClipboard | undefined;

export default function App() {
  const store = useDeckStore();
  const [tab, setTab] = useState<Tab>("properties");
  const [editingTextId, setEditingTextId] = useState<string>();
  const [chartSheetId, setChartSheetId] = useState<string>();
  const [chartFocus, setChartFocus] = useState<{ row: number; column: number }>();
  const [selectAllOnEdit, setSelectAllOnEdit] = useState(false);
  const [advancedTextId, setAdvancedTextId] = useState<string>();
  const [croppingId, setCroppingId] = useState<string>();
  const [notesCollapsed, setNotesCollapsed] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const [batchShapeEdit, setBatchShapeEdit] = useState(false);
  const [repeatGhost, setRepeatGhost] = useState<RepeatGrid>();
  const [selectionHighlight, setSelectionHighlight] = useState<SelectionHighlight>("dim-and-blink");
  const [bibliographySource, setBibliographySource] = useState("");
  const inlineTextEditor = useRef<InlineTextEditorHandle>(null);
  const pendingTextFormat = useRef<TextFormatCommand | undefined>(undefined);
  const moveableRef = useRef<Moveable | null>(null);
  const gestureMoved = useRef(false);
  const dragPointer = useRef<{ x: number; y: number } | undefined>(undefined);
  const lastPick = useRef<{ id: string; x?: number; y?: number; originX?: number; originY?: number; stack: string[] } | undefined>(undefined);
  const pendingDrill = useRef<{ stack: string[]; selectedId: string; point?: { x: number; y: number }; originX?: number; originY?: number } | undefined>(undefined);
  const finishPendingDrill = useRef(() => {});
  const pickHandledByMouseDown = useRef(false);
  const pastePoint = useRef<{ x: number; y: number } | undefined>(undefined);
  const shiftPress = useRef<{ id: string; wasSelected: boolean } | undefined>(undefined);
  const dragOrigins = useRef<{ id: string; x: number; y: number; from?: { x: number; y: number; bound: boolean }; to?: { x: number; y: number; bound: boolean }; bend?: { x: number; y: number } }[]>([]);
  const groupResize = useRef<{ origin: { x: number; y: number; width: number; height: number }; members: { id: string; x: number; y: number; width: number; height: number; from?: { x: number; y: number }; to?: { x: number; y: number }; bend?: { x: number; y: number } }[] } | undefined>(undefined);
  const multiResize = useRef<{ id: string; origin: { x: number; y: number; width: number; height: number }; members: { id: string; x: number; y: number; width: number; height: number; from?: { x: number; y: number }; to?: { x: number; y: number }; bend?: { x: number; y: number } }[] }[]>([]);
  const snapPeers = useRef<ReturnType<typeof peerBoxes>>([]);
  const snapHold = useRef<SnapGuide[]>([]);
  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
  const [snapGaps, setSnapGaps] = useState<GapMark[]>([]);
  const collaboration = useSyncExternalStore(subscribeCollaboration, collaborationView, collaborationView);
  const presenceSentAt = useRef(0);

  useEffect(() => onHostMessage((message) => handleHostMessage(message, store.setFromHost, store.setInvalid, store.handleEditResult, store.handleHistoryResult, setBibliographySource, setSelectionHighlight)), []);
  useEffect(() => { postMessage({ type: "ready" }); }, []);
  useEffect(() => {
    const down = (event: KeyboardEvent) => { if (event.key === "Shift") shiftKeyDown = true; };
    const up = (event: KeyboardEvent) => { if (event.key === "Shift") shiftKeyDown = false; };
    const blur = () => { shiftKeyDown = false; };
    const resetMouseDownPick = () => { pickHandledByMouseDown.current = false; };
    const release = () => {
      const press = shiftPress.current;
      shiftPress.current = undefined;
      if (press && !gestureMoved.current && press.wasSelected) useDeckStore.getState().selectElement(press.id, true);
      finishPendingDrill.current();
    };
    window.addEventListener("mousedown", resetMouseDownPick, true);
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", blur);
    window.addEventListener("mouseup", release);
    return () => {
      window.removeEventListener("mousedown", resetMouseDownPick, true);
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", blur);
      window.removeEventListener("mouseup", release);
    };
  }, []);
  useEffect(() => {
    if (!store.historyError) return;
    showError(store.historyError);
    store.clearHistoryError();
  }, [store.historyError]);

  const deck = store.deck;
  const citations = useMemo(() => deck ? citedEntries(deck, parseBibliography(bibliographySource)) : [], [deck, bibliographySource]);
  const slide = deck?.slides.find((item) => item.id === store.selectedSlideId) ?? deck?.slides[0];
  const designTarget = deck && store.designTarget && ((store.designTarget.kind === "layout" && deck.layouts[store.designTarget.id]) || (store.designTarget.kind === "component" && deck.components[store.designTarget.id])) ? store.designTarget : undefined;
  const page = deck
    ? slideSize(deck.size, designTarget?.kind === "component" ? "landscape" : (slide?.orientation ?? "landscape"))
    : { width: 1920, height: 1080 };
  const activeElements = !deck || !slide ? [] : designTarget?.kind === "layout" ? deck.layouts[designTarget.id]!.elements : designTarget?.kind === "component" ? deck.components[designTarget.id]!.elements : slide.elements;
  const selectedElements = activeElements.filter((item) => store.selectedElementIds.includes(item.id));
  const selected = selectedElements.find((item) => item.id === store.selectedElementId) ?? selectedElements[0];
  const slotId = store.selectedElementId?.startsWith("slot:") ? store.selectedElementId.slice(5) : undefined;
  const editingText = activeElements.find((item): item is Extract<SlideElement, { type: "text" }> => item.id === editingTextId && item.type === "text");
  const dragTarget = selectedElements.find((item) => !item.locked) ?? selected;
  const target = dragTarget && !dragTarget.locked ? document.getElementById(`element-${dragTarget.id}`) : null;
  const cropping = selected?.type === "image" && croppingId === selected.id;
  const covered = coveredBySelectedGroup(activeElements, store.selectedElementIds);
  const emphasizedIds = [...store.selectedElementIds.filter((id) => !id.startsWith("slot:")), ...covered];
  const emphasizeSelection = store.selectedElementIds.filter((id) => !id.startsWith("slot:")).length > 1 || covered.size > 0;
  const dimUnselected = emphasizeSelection && (selectionHighlight === "dim-others" || selectionHighlight === "dim-and-blink");
  const blinkSelected = emphasizeSelection && (selectionHighlight === "blink" || selectionHighlight === "dim-and-blink");
  const moveIds = topLevelIds(activeElements, selectedElements.filter((item) => !item.locked).map((item) => item.id));
  const moveNodes = moveIds.map((id) => document.getElementById(`element-${id}`)).filter((node): node is HTMLElement => node instanceof HTMLElement);
  const groupMove = moveNodes.length > 1;
  const guest = collaboration.role === "guest";
  const liveOn = collaboration.status !== "off";

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const host = document.querySelector(".canvas-scale .slide");
      if (!(host instanceof Element)) {
        pastePoint.current = undefined;
        return;
      }
      const rect = host.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
        pastePoint.current = undefined;
        return;
      }
      pastePoint.current = slidePointFromClient(event.clientX, event.clientY, page, host, store.zoom);
    };
    window.addEventListener("pointermove", move);
    return () => window.removeEventListener("pointermove", move);
  }, [page.height, page.width, store.zoom]);

  useEffect(() => {
    if (!liveOn || collaboration.status === "ended") return;
    const send = () => {
      const now = Date.now();
      if (now - presenceSentAt.current < 66) return;
      presenceSentAt.current = now;
      const preview = localPreview(store.deck, store.confirmedDeck, slide?.id, store.selectedElementIds);
      postMessage({ type: "presence", slideId: slide?.id, elementIds: store.selectedElementIds, editingElementId: editingTextId, preview });
    };
    send();
    const beat = window.setInterval(send, 2000);
    return () => window.clearInterval(beat);
  }, [liveOn, collaboration.status, slide?.id, editingTextId, store.selectedElementIds.join(","), store.deck, store.confirmedDeck]);

  useEffect(() => {
    if (!selected || selected.type !== "image" || selected.id !== croppingId) setCroppingId(undefined);
  }, [selected?.id, selected?.type, croppingId]);
  useEffect(() => setBatchShapeEdit(false), [selected?.id]);
  useEffect(() => {
    if (editingTextId && (selected?.type !== "text" || selected.id !== editingTextId)) setEditingTextId(undefined);
  }, [editingTextId, selected?.id, selected?.type]);
  useEffect(() => {
    if (!editingText || !pendingTextFormat.current) return;
    const command = pendingTextFormat.current;
    pendingTextFormat.current = undefined;
    requestAnimationFrame(() => inlineTextEditor.current?.format(command));
  }, [editingText?.id]);
  useEffect(() => {
    if (!slide || selected?.type !== "manim" || !selected.outputMedia || !selected.lockAspectRatio) return;
    lockMediaAspect(
      slide.id,
      selected.id,
      manimElementAspectRatio(selected.orientation),
      store.mutate
    );
  }, [
    slide?.id,
    selected?.id,
    selected?.type === "manim" ? selected.outputMedia?.src : undefined,
    selected?.type === "manim" ? selected.orientation : undefined,
    selected?.type === "manim" ? selected.lockAspectRatio : undefined
  ]);

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      const textEntry = isTextEntryTarget(event.target);
      const accelerator = (event.ctrlKey || event.metaKey) && !event.altKey;
      const key = event.key.toLowerCase();
      if (accelerator && key === "a" && isTextEntryTarget(event.target) && (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement)) {
        event.preventDefault();
        event.stopPropagation();
        event.target.select();
        return;
      }
      if (accelerator && (key === "z" || key === "y")) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        if (isTextEntryTarget(event.target) && key === "z" && !event.shiftKey) {
          document.execCommand("undo");
          return;
        }
        if (useDeckStore.getState().mergeState) return;
        const redo = key === "y" || (key === "z" && event.shiftKey);
        store.runCommand(redo ? "redo" : "undo");
        return;
      }
      if (event.key === "Escape" && croppingId) {
        event.preventDefault();
        setCroppingId(undefined);
        return;
      }
      if (!deck || !slide || editingTextId || textEntry) return;
      if ((event.key === "Delete" || event.key === "Backspace") && selectedElements.length) {
        event.preventDefault();
        deleteElements(slide.id, selectedElements.map((item) => item.id), store.mutate, store.selectElement);
        return;
      }
      if (!isCanvasShortcutTarget(event.target)) return;
      if (!selectedElements.length) return;
      if ((event.key === "Enter" || event.key === "F2") && selected?.type === "text" && selectedElements.length === 1) {
        event.preventDefault();
        setSelectAllOnEdit(false);
        setEditingTextId(selected.id);
        return;
      }
      const delta = event.shiftKey ? 10 : 1;
      if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
        event.preventDefault();
        store.preview((draft) => {
          const elements = hostElements(draft, slide.id);
          const dx = event.key === "ArrowLeft" ? -delta : event.key === "ArrowRight" ? delta : 0;
          const dy = event.key === "ArrowUp" ? -delta : event.key === "ArrowDown" ? delta : 0;
          const family = dragFamily(elements, selectedElements.filter((item) => !item.locked).map((item) => item.id));
          for (const start of family) {
            const element = elements.find((item) => item.id === start.id);
            if (!element) continue;
            element.x = Math.round(element.x + dx);
            element.y = Math.round(element.y + dy);
            if (element.type === "vector" && element.kind === "connector") {
              if (element.from && start.from && !start.from.bound) { element.from.x += dx; element.from.y += dy; }
              if (element.to && start.to && !start.to.bound) { element.to.x += dx; element.to.y += dy; }
              if (element.bend && start.bend) { element.bend.x += dx; element.bend.y += dy; }
            }
          }
          if (batchShapeEdit) for (const start of family) syncNamedShapes(draft, slide.id, start.id);
        });
        store.scheduleCommit();
        requestAnimationFrame(() => moveableRef.current?.updateRect());
      }
    };
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, [deck, slide, selected, selectedElements, editingTextId, croppingId, batchShapeEdit]);

  if (store.error) return <InvalidDeck message={store.error} gitConflict={store.gitConflict} />;
  if (!deck || !slide) return <div className="loading">Opening SlidePix…</div>;
  const editorSlide: Slide = !designTarget ? slide : designTarget.kind === "layout"
    ? { ...slide, elements: deck.layouts[designTarget.id]!.elements, background: deck.layouts[designTarget.id]!.background ?? slide.background, backgroundImage: deck.layouts[designTarget.id]!.backgroundImage, layout: undefined }
    : { ...slide, orientation: "landscape" as const, elements: deck.components[designTarget.id]!.elements, background: deck.theme.background, backgroundImage: undefined, layout: undefined };
  const slotElement = slotId ? deck.layouts[slide.layout ?? ""]?.elements.find((item) => item.id === slotId) : undefined;

  const assetUrl = (reference: string, storage: MediaStorage) => {
    const base = storage === "linked" ? store.linkedSourceUri : store.sourceUri;
    if (!base) return reference;
    try {
      const url = new URL(reference.replaceAll("\\", "/"), `${base.replace(/\/$/, "")}/`);
      const version = assetCacheKey(reference);
      if (version) url.searchParams.set("v", version);
      return url.toString();
    } catch { return reference; }
  };
  const addMedia = (kind: "image" | "video" | "audio", result: MediaResult, name?: string, elementId?: string) => {
    const slideId = useDeckStore.getState().selectedSlideId;
    if (!slideId) return;
    let fitId: string | undefined;
    store.mutate((draft) => {
      const targetElements = hostElements(draft, slideId);
      const existing = elementId ? targetElements.find((item) => item.id === elementId) : undefined;
      if (elementId) {
        if (existing?.type === kind) {
          existing.src = result.reference;
          existing.storage = result.storage;
          if ((existing.type === "image" || existing.type === "video") && existing.lockAspectRatio) fitId = existing.id;
        }
        return;
      }
      const common = baseElement(targetElements.length, kind);
      if (kind === "audio") {
        targetElements.push({ ...common, type: "audio", src: result.reference, storage: result.storage, height: 80, playback: { mode: "manual", muted: false, loop: false, controls: true, display: "controls" } });
        return;
      }
      targetElements.push(kind === "image"
        ? { ...common, type: "image", src: result.reference, storage: result.storage, crop: { x: 0, y: 0, width: 1, height: 1 }, borderRadius: 0, edgeFade: 0, border: { width: 0, color: "transparent" }, alt: name ?? "", lockAspectRatio: true }
        : { ...common, type: "video", src: result.reference, storage: result.storage, poster: undefined, posterStorage: "embedded", borderRadius: 0, playback: { mode: "manual", muted: false, loop: false, controls: true }, lockAspectRatio: true });
      fitId = common.id;
    });
    if (!fitId) return;
    const elementToFit = fitId;
    const url = assetUrl(result.reference, result.storage);
    void measureMediaAspect(url, kind === "video" ? "video" : "image").then((aspectRatio) => lockMediaAspect(slideId, elementToFit, aspectRatio, store.mutate));
  };
  const requestMedia = (kind: "image" | "video" | "audio", uri?: string, elementId?: string, slotId?: string) => {
    const requestId = crypto.randomUUID();
    pendingAssets.set(requestId, (result, error) => {
      if (error) return void showError(error);
      if (!result) return;
      const live = useDeckStore.getState();
      const slideId = live.selectedSlideId;
      if (!slideId) return;
      if (slotId) {
        if (live.designTarget) return;
        store.mutate((draft) => {
          const target = draft.slides.find((item) => item.id === slideId);
          if (!target) return;
          const layout = target.layout ? draft.layouts[target.layout] : undefined;
          if (!layout?.elements.some((item) => item.id === slotId)) return;
          target.slots[slotId] = { ...target.slots[slotId], src: result.reference, storage: result.storage };
        });
        return;
      }
      addMedia(kind, result, undefined, elementId);
    });
    postMessage(uri ? { type: "linkMedia", requestId, kind, uri } : { type: "selectMedia", requestId, kind });
  };
  const requestBackgroundImage = () => {
    const requestId = crypto.randomUUID();
    pendingAssets.set(requestId, (result, error) => {
      if (error) return void showError(error);
      if (!result) return;
      store.mutate((draft) => {
        const live = useDeckStore.getState();
        if (live.designTarget?.kind === "layout" && draft.layouts[live.designTarget.id]) {
          draft.layouts[live.designTarget.id]!.backgroundImage = { src: result.reference, storage: result.storage };
          return;
        }
        if (live.designTarget) return;
        const target = draft.slides.find((item) => item.id === live.selectedSlideId);
        if (target) target.backgroundImage = { src: result.reference, storage: result.storage };
      });
    });
    postMessage({ type: "selectMedia", requestId, kind: "image" });
  };
  const stageChartTable = (elementId: string, parsed: { headers: string[]; roles: ("category" | "series" | "ignore")[]; rows: string[][]; truncated: boolean }, source?: { src: string; storage: MediaStorage }, keepLabels = false) => {
    if (parsed.truncated) showError("Only the first 50 rows and 12 columns were imported.");
    store.mutate((draft) => {
      const target = findElement(draft, slide.id, elementId);
      if (target?.type !== "chart") return;
      const current = target.sheet;
      const sameWidth = Boolean(keepLabels && current && current.headers.length === parsed.headers.length);
      writeChartSheet(target, { headers: sameWidth && current ? current.headers : parsed.headers, roles: sameWidth && current ? current.roles : parsed.roles, rows: parsed.rows, source });
    });
    setChartSheetId(elementId);
  };
  const requestChartFile = (elementId: string, storage: "linked" | "embedded") => {
    const requestId = crypto.randomUUID();
    pendingChartData.set(requestId, (message) => {
      if (message.error) return void showError(message.error);
      if (!message.base64 || !message.src || !message.storage) return;
      try { stageChartTable(elementId, parseChartFile(message.name || "data.csv", base64ToBytes(message.base64)), { src: message.src, storage: message.storage }); }
      catch (error) { showError(error instanceof Error ? error.message : "Could not read the chart file."); }
    });
    postMessage({ type: "selectChartData", requestId, storage });
  };
  const refreshChartFile = (elementId: string) => {
    const source = findElement(deck, slide.id, elementId);
    const file = source?.type === "chart" ? source.sheet?.source : undefined;
    if (!file) return;
    const requestId = crypto.randomUUID();
    pendingChartData.set(requestId, (message) => {
      if (message.error) return void showError(message.error);
      if (!message.base64) return;
      try { stageChartTable(elementId, parseChartFile(message.name || file.src, base64ToBytes(message.base64)), file, true); }
      catch (error) { showError(error instanceof Error ? error.message : "Could not refresh the chart file."); }
    });
    postMessage({ type: "readChartData", requestId, src: file.src, storage: file.storage });
  };
  const importChartFile = (elementId: string, file: File) => {
    if (file.size > 2_000_000) return void showError("Chart files are limited to 2 MB.");
    const reader = new FileReader();
    reader.onload = () => {
      const bytes = new Uint8Array(reader.result as ArrayBuffer);
      let parsed: ReturnType<typeof parseChartFile>;
      try { parsed = parseChartFile(file.name, bytes); }
      catch (error) { showError(error instanceof Error ? error.message : "Could not read the chart file."); return; }
      const requestId = crypto.randomUUID();
      pendingAssets.set(requestId, (result, error) => {
        if (error) showError(error);
        stageChartTable(elementId, parsed, result ? { src: result.reference, storage: result.storage } : undefined);
      });
      postMessage({ type: "importAsset", requestId, name: file.name, mime: file.type || "text/csv", base64: bytesToBase64(bytes) });
    };
    reader.readAsArrayBuffer(file);
  };
  const importFile = async (file: File, kind: "image" | "video" | "audio") => {
    if (file.size > 100 * 1024 * 1024) return void showError("Media files are limited to 100 MB per import.");
    const result = await sendAsset(file);
    if (result) addMedia(kind, result, file.name);
  };

  const addText = () => {
    const common = baseElement(activeElements.length, "text");
    store.mutate((draft) => hostElements(draft, slide.id).push({
      ...common,
      type: "text",
      markdown: "Type here",
      style: { fontFamily: deck.theme.fontFamily, fontSize: 48, fontWeight: 400, color: deck.theme.foreground, textAlign: "left", verticalAlign: "top", lineHeight: 1.2, padding: 8 }
    }));
    store.selectElement(common.id);
    setSelectAllOnEdit(true);
    setEditingTextId(common.id);
  };
  const addCounter = () => {
    const common = baseElement(activeElements.length, "counter");
    store.mutate((draft) => hostElements(draft, slide.id).push({
      ...common,
      type: "counter",
      width: 480,
      height: 160,
      value: 0,
      from: 0,
      to: 100,
      step: 1,
      stages: [],
      decimals: 0,
      prefix: "",
      suffix: "",
      padWidth: 0,
      padAlign: "right",
      padZero: false,
      curve: "linear",
      motion: "pulse",
      bindMorph: false,
      style: { fontFamily: deck.theme.fontFamily, fontSize: 72, fontWeight: 700, color: deck.theme.foreground, textAlign: "center" }
    }));
    store.selectElement(common.id);
  };
  const addHtml = () => {
    const common = baseElement(activeElements.length, "html");
    store.mutate((draft) => hostElements(draft, slide.id).push({
      ...common,
      type: "html",
      width: 960,
      height: 540,
      html: "<button type=\"button\" onclick=\"this.textContent='Clicked'\">Click me</button>"
    }));
    store.selectElement(common.id);
  };
  const beginTextEditing = (id: string, selectAll = false): boolean => {
    const holder = textLockHolder(collaboration.peers, collaboration.self?.id, id);
    if (holder) {
      showError(`${holder.name} is editing this text`);
      return false;
    }
    setSelectAllOnEdit(selectAll);
    setEditingTextId(id);
    return true;
  };
  const applyTextFormat = (command: TextFormatCommand) => {
    if (editingText) {
      inlineTextEditor.current?.format(command);
      return;
    }
    if (selected?.type !== "text") return;
    pendingTextFormat.current = command;
    if (!beginTextEditing(selected.id, true)) pendingTextFormat.current = undefined;
  };
  const addShape = (shape: "rectangle" | "ellipse" | "triangle") => store.mutate((draft) => hostElements(draft, slide.id).push({
    ...baseElement(activeElements.length, "shape"), type: "shape", shape, fill: deck.theme.accent, stroke: "transparent", strokeWidth: 0, borderRadius: 0,
    shadow: { enabled: false, color: "#00000040", offsetX: 0, offsetY: 12, blur: 24 }
  }));
  const addVector = (kind: "path" | "connector" | "elbow" | "svg") => store.mutate((draft) => hostElements(draft, slide.id).push(kind === "svg" ? {
    ...baseElement(activeElements.length, "vector"), type: "vector", kind: "svg", width: 360, height: 360, d: "", svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="36" fill="${deck.theme.accent}" stroke="#0f172a" stroke-width="4"/></svg>`, fill: "transparent", stroke: "#111827", strokeWidth: 4, markerStart: "none", markerEnd: "none", routing: "straight"
  } : kind === "path" ? {
    ...baseElement(activeElements.length, "vector"), type: "vector", kind: "path", width: 480, height: 280, d: "M 8 72 C 28 8, 72 8, 92 72", svg: "", fill: "transparent", stroke: deck.theme.foreground, strokeWidth: 6, markerStart: "none", markerEnd: "arrow", routing: "curve"
  } : {
    ...baseElement(activeElements.length, "vector"), type: "vector", kind: "connector", x: 280, y: 420, width: 640, height: 48, d: "", svg: "", fill: "transparent", stroke: deck.theme.foreground, strokeWidth: 6, markerStart: "none", markerEnd: "arrow", routing: kind === "elbow" ? "elbow" : "straight",
    from: { x: 300, y: 444, anchor: "center" }, to: { x: 900, y: 444, anchor: "center" }
  }));
  const addChart = (chart: "bar" | "line" | "area" | "pie") => store.mutate((draft) => hostElements(draft, slide.id).push({
    ...baseElement(activeElements.length, "chart"), type: "chart", chart, width: 880, height: 520, categories: ["North", "South", "East", "West"], series: [{ name: "This year", values: [12, 18, 9, 15], color: deck.theme.accent }, { name: "Last year", values: [8, 11, 14, 10] }], legend: true, valueLabels: false
  }));
  const addMermaid = () => store.mutate((draft) => hostElements(draft, slide.id).push({
    ...baseElement(activeElements.length, "mermaid"), type: "mermaid", width: 880, height: 520, source: "flowchart TD\n  Start --> Finish"
  }));
  const addTable = () => store.mutate((draft) => hostElements(draft, slide.id).push({
    ...baseElement(activeElements.length, "table"), type: "table", width: 960, height: 420, rows: 3, columns: 3, headerRow: true,
    cells: [["Header 1", "Header 2", "Header 3"], ["", "", ""], ["", "", ""]],
    style: { fontFamily: deck.theme.fontFamily, fontSize: 30, fontWeight: 400, color: deck.theme.foreground, headerFill: "#e0e7ff", cellFill: "#ffffff", borderColor: "#94a3b8", borderWidth: 2, textAlign: "left", verticalAlign: "middle", padding: 10 }
  }));
  const addManim = (output: "image" | "video") => {
    const width = page.width / 2;
    const height = width * 9 / 16;
    const common = baseElement(activeElements.length, "manim");
    store.mutate((draft) => {
      hostElements(draft, slide.id).push({
        ...common,
        type: "manim",
        x: (page.width - width) / 2,
        y: (page.height - height) / 2,
        width,
        height,
        output,
        orientation: "horizontal",
        quality: "medium",
        transparent: false,
        lockAspectRatio: true,
        aspectRatio: 16 / 9,
        playback: { mode: "manual", muted: false, loop: false, controls: true }
      });
    });
    store.selectElement(common.id);
    setInspectorCollapsed(false);
    setTab("properties");
  };
  const setManimQuality = (quality: ManimQuality) => {
    const design = useDeckStore.getState().designTarget;
    const designRecord = design?.kind === "layout" ? deck.layouts[design.id] : design?.kind === "component" ? deck.components[design.id] : undefined;
    if (design && designRecord) {
      if (!designRecord.elements.some((element) => element.type === "manim")) return;
      store.mutate((draft) => {
        const record = design.kind === "layout" ? draft.layouts[design.id] : draft.components[design.id];
        for (const element of record?.elements ?? []) if (element.type === "manim") element.quality = quality;
      });
      return;
    }
    const hasManim = deck.slides.some((item) => item.elements.some((element) => element.type === "manim"));
    if (!hasManim) return void showError("This deck has no Manim elements.");
    store.mutate((draft) => {
      for (const item of draft.slides) {
        for (const element of item.elements) {
          if (element.type === "manim") element.quality = quality;
        }
      }
    });
  };
  const renderAllManim = () => {
    if (manimUiBusy) return;
    manimUiBusy = true;
    const requestId = crypto.randomUUID();
    notifyToast({ id: requestId, kind: "progress", message: "Rendering all Manim scenes…", progress: 0 });
    const timer = window.setTimeout(() => {
      if (manimHostAcked.has(requestId) || !pendingManimRenderAll.has(requestId)) return;
      pendingManimRenderAll.delete(requestId);
      manimUiBusy = false;
      notifyToast({ id: requestId, kind: "error", message: "SlidePix did not start the render. Stop the debug session and launch SlidePix Extension again." });
    }, 4000);
    pendingManimRenderAll.set(requestId, (message) => {
      window.clearTimeout(timer);
      manimUiBusy = false;
      for (const result of message.results ?? []) {
        if (result.settingsFingerprint) manimRenderedFingerprints.set(result.elementId, result.settingsFingerprint);
      }
      clearManimProgress();
      if (message.ok) notifyToast({ id: requestId, kind: "success", message: `Rendered ${message.rendered} Manim scene${message.rendered === 1 ? "" : "s"}.` });
      else if (message.error && message.error !== "Manim render cancelled.") notifyToast({ id: requestId, kind: "error", message: message.error });
      else notifyToast({ id: requestId, kind: "dismiss" });
    });
    postMessage({ type: "renderAllManim", requestId });
  };
  const copyElement = (event: ReactClipboardEvent<HTMLDivElement>, cut = false) => {
    if (!selectedElements.length || isTextEntryTarget(event.target)) return;
    event.preventDefault();
    slidepixClipboard = { version: 1, token: crypto.randomUUID(), deckId: deck.id, sourceSlideId: slide.id, elements: selectedElements.map((item) => structuredClone(item)) };
    event.clipboardData.setData(SLIDEPIX_CLIPBOARD_TYPE, JSON.stringify(slidepixClipboard));
    event.clipboardData.setData("text/plain", `slidepix://clipboard/${slidepixClipboard.token}`);
    if (cut) deleteElements(slide.id, selectedElements.map((item) => item.id), store.mutate, store.selectElement);
  };
  const paste = (event: ReactClipboardEvent<HTMLDivElement>) => {
    if (isTextEntryTarget(event.target)) return;
    const file = [...event.clipboardData.files][0];
    if (file?.type.startsWith("image/")) { event.preventDefault(); void importFile(file, "image"); return; }
    const payload = readSlidePixClipboard(event.clipboardData);
    if (payload) {
      event.preventDefault();
      if (payload.deckId !== deck.id) return void showError("Copying elements between different deck files is not supported yet. Embed and re-add the media instead.");
      const preserveMorphKey = payload.sourceSlideId !== slide.id;
      const pasted = reidentifyElements(payload.elements.map((element) => structuredClone(element)), preserveMorphKey);
      const delta = pasteDelta(pasted, pastePoint.current, page);
      if (!preserveMorphKey) for (const element of pasted) element.name = `${element.name ?? element.type} copy`;
      for (const element of pasted) { element.x += delta.dx; element.y += delta.dy; }
      store.mutate((draft) => hostElements(draft, slide.id).push(...pasted));
      const ids = pasted.map((item) => item.id);
      store.selectElement(ids[0]);
      ids.slice(1).forEach((id) => store.selectElement(id, true));
      return;
    }
    const text = event.clipboardData.getData("text/plain");
    if (text) {
      event.preventDefault();
      store.mutate((draft) => hostElements(draft, slide.id).push({
        ...baseElement(activeElements.length, "text"), type: "text", markdown: text,
        style: { fontFamily: deck.theme.fontFamily, fontSize: 42, fontWeight: 400, color: deck.theme.foreground, textAlign: "left", verticalAlign: "top", lineHeight: 1.2, padding: 8 }
      }));
    }
  };
  const rememberGesture = () => {
    gestureMoved.current = true;
    lastPick.current = undefined;
    pendingDrill.current = undefined;
    shiftPress.current = undefined;
    window.setTimeout(() => { gestureMoved.current = false; }, 240);
  };
  finishPendingDrill.current = () => {
    const pending = pendingDrill.current;
    pendingDrill.current = undefined;
    if (!pending || gestureMoved.current) return;
    const next = drillSelection(pending.stack, pending.selectedId, true);
    if (!next) return;
    lastPick.current = { id: next, x: pending.point?.x, y: pending.point?.y, originX: pending.originX ?? pending.point?.x, originY: pending.originY ?? pending.point?.y, stack: pending.stack };
    useDeckStore.getState().selectElement(next);
  };
  const stackAt = (point: { x: number; y: number }) => elementsAtPoint(activeElements.map((element, order) => ({ ...element, order })), point.x, point.y);
  const pickElement = (id?: string, additive = false, point?: { x: number; y: number }, source: "mouseDown" | "moveableClick" | "canvasClear" = "mouseDown") => {
    if (source === "mouseDown") pickHandledByMouseDown.current = true;
    if (!id) {
      if (gestureMoved.current) return;
      lastPick.current = undefined;
      pendingDrill.current = undefined;
      shiftPress.current = undefined;
      store.selectElement();
      return;
    }
    const selectedId = useDeckStore.getState().selectedElementId;
    const selectedIds = useDeckStore.getState().selectedElementIds;
    const stack = point ? stackAt(point) : [];
    if (additive) {
      const wasSelected = selectedIds.includes(id);
      shiftPress.current = { id, wasSelected };
      if (!wasSelected) store.selectElement(id, true);
      lastPick.current = { id, x: point?.x, y: point?.y, originX: point?.x, originY: point?.y, stack };
      return;
    }
    shiftPress.current = undefined;
    const previous = lastPick.current;
    const tolerance = 24 / Math.max(store.zoom, 0.1);
    const originX = previous?.originX ?? previous?.x;
    const originY = previous?.originY ?? previous?.y;
    const repeat = Boolean(previous && (
      (point && originX !== undefined && originY !== undefined && Math.hypot(point.x - originX, point.y - originY) < tolerance)
      || (!point && previous.id === id)
    ));
    const drillStack = repeat && originX !== undefined && originY !== undefined ? stackAt({ x: originX, y: originY }) : stack;
    if (source === "mouseDown" && defersCanvasDrill(drillStack, selectedId, repeat, false) && selectedId) {
      pendingDrill.current = { stack: drillStack, selectedId, point, originX: originX ?? point?.x, originY: originY ?? point?.y };
      return;
    }
    pendingDrill.current = undefined;
    const next = nextCanvasClick(id, drillStack, selectedId, repeat, false);
    lastPick.current = { id: next ?? id, x: point?.x, y: point?.y, originX: repeat ? originX : point?.x, originY: repeat ? originY : point?.y, stack: drillStack };
    if (!next) return;
    if (next !== id) {
      store.selectElement(next);
      return;
    }
    if (keepsCurrentSelection(activeElements, selectedIds, id, false)) return;
    store.selectElement(id);
  };
  const focusClickedSelection = ({ isDouble, moveableTarget, inputEvent }: { isDouble: boolean; moveableTarget: HTMLElement | SVGElement | null; inputEvent?: Event }) => {
    if (gestureMoved.current) return;
    const id = moveableTarget?.id.startsWith("element-") ? moveableTarget.id.slice("element-".length) : dragTarget?.id;
    const clicked = activeElements.find((item) => item.id === id);
    if (isDouble && clicked?.type === "text") {
      store.selectElement(clicked.id);
      beginTextEditing(clicked.id);
      return;
    }
    if (isDouble && clicked?.type === "image") {
      store.selectElement(clicked.id);
      setCroppingId(clicked.id);
      return;
    }
    if (pickHandledByMouseDown.current) {
      pickHandledByMouseDown.current = false;
      return;
    }
    const point = inputEvent instanceof MouseEvent ? slidePoint(inputEvent, page, store.zoom) : undefined;
    pickElement(id, shiftHeld(inputEvent), point, "moveableClick");
  };
  const dragStarted = (clientX: number, clientY: number) => {
    const start = dragPointer.current;
    if (!start) return true;
    return Math.hypot(clientX - start.x, clientY - start.y) >= 4;
  };
  const moveByPointer = (left: number, top: number, inputEvent: Event | undefined, elementTarget: HTMLElement | SVGElement) => {
    if (!dragTarget) return;
    const pointer = inputEvent instanceof MouseEvent || inputEvent instanceof PointerEvent ? inputEvent : undefined;
    if (pointer && !dragStarted(pointer.clientX, pointer.clientY)) return;
    gestureMoved.current = true;
    const origin = dragOrigins.current.find((item) => item.id === dragTarget.id);
    if (!origin) return;
    const snapped = shiftHeld(inputEvent) || shiftKeyDown
      ? snapMove(
        { x: left, y: top, width: dragTarget.width, height: dragTarget.height },
        snapPeers.current,
        page,
        snapThreshold(store.zoom),
      )
      : { x: Math.round(left), y: Math.round(top), guides: [] as SnapGuide[], gaps: [] as GapMark[] };
    const dx = snapped.x - origin.x;
    const dy = snapped.y - origin.y;
    elementTarget.style.left = `${snapped.x}px`;
    elementTarget.style.top = `${snapped.y}px`;
    setSnapGuides(snapped.guides);
    setSnapGaps(snapped.gaps);
    store.preview((draft) => {
      for (const start of dragOrigins.current) {
        const element = findElement(draft, slide.id, start.id);
        if (!element) continue;
        element.x = Math.round(start.x + dx);
        element.y = Math.round(start.y + dy);
        if (element.type === "vector") {
          if (element.kind === "connector") {
            if (element.from && start.from && !start.from.bound) { element.from.x = start.from.x + dx; element.from.y = start.from.y + dy; }
            if (element.to && start.to && !start.to.bound) { element.to.x = start.to.x + dx; element.to.y = start.to.y + dy; }
          }
          if (element.bend && start.bend) { element.bend.x = start.bend.x + dx; element.bend.y = start.bend.y + dy; }
        }
        const node = document.getElementById(`element-${start.id}`);
        if (node && start.id !== dragTarget.id) {
          node.style.left = `${element.x}px`;
          node.style.top = `${element.y}px`;
        }
      }
      if (batchShapeEdit) for (const start of dragOrigins.current) syncNamedShapes(draft, slide.id, start.id);
    });
  };
  const repeatMembers = selectedElements.length ? collectMembers(activeElements, selectedElements.map((item) => item.id)) : [];
  const repeatBox = repeatMembers.length ? unionBox(repeatMembers) : undefined;
  const repeatTileCount = repeatBox ? topLevelIds(activeElements, selectedElements.map((item) => item.id)).length : 0;
  const insertTemplate = (templateId: string) => {
    let applied: ReturnType<typeof applySlideTemplate> | undefined;
    store.mutate((draft) => { applied = applySlideTemplate(draft, slide.id, templateId); });
    if (!applied || "error" in applied) {
      if (applied && "error" in applied) showError(applied.error);
      return;
    }
    const placed = applied;
    flushSync(() => {
      store.selectSlide(placed.slideId);
      if (placed.slotId) store.selectElement(`slot:${placed.slotId}`);
      setInspectorCollapsed(false);
      setTab("properties");
    });
    document.querySelector<HTMLTextAreaElement>("[data-slot-text]")?.select();
  };
  const repeatSelection = (spec: Parameters<typeof planRepeat>[2]) => {
    const ids = selectedElements.map((item) => item.id);
    const plan = planRepeat(activeElements, ids, spec);
    if ("error" in plan) {
      showError(plan.error);
      return false;
    }
    if (!plan.scaled && plan.copyCount === 0) return true;
    let added: string[] = [];
    let failure: string | undefined;
    store.mutate((draft) => {
      const result = applyRepeat(hostElements(draft, slide.id), ids, spec);
      if ("error" in result) failure = result.error;
      else added = result.addedIds;
    });
    if (failure) {
      showError(failure);
      return false;
    }
    const select = [...topLevelIds(activeElements, ids), ...added];
    if (select[0]) {
      store.selectElement(select[0]);
      for (const id of select.slice(1)) store.selectElement(id, true);
    }
    return true;
  };

  return (
    <div className={`app${railCollapsed ? " rail-collapsed" : ""}${inspectorCollapsed ? " inspector-collapsed" : ""}${liveOn ? " live-on" : ""}`} onCopy={(event) => copyElement(event)} onCut={(event) => copyElement(event, true)} onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
      event.preventDefault();
      const uri = droppedFileUri(event.dataTransfer);
      if (uri) {
        const kind = mediaKindFromPath(uri);
        if (kind) requestMedia(kind, uri);
        else showError("Drop an image, video, or audio file from the Explorer.");
        return;
      }
      const file = event.dataTransfer.files[0];
      if (!file) return;
      if (file.type.startsWith("image/")) void importFile(file, "image");
      else if (file.type.startsWith("video/")) void importFile(file, "video");
      else if (file.type.startsWith("audio/")) void importFile(file, "audio");
    }} onPaste={paste}>
      <Toolbar
        slide={slide}
        element={selected}
        addText={addText}
        addHtml={addHtml}
        addCounter={addCounter}
        addShape={addShape}
        addVector={addVector}
        addChart={addChart}
        addMermaid={addMermaid}
        addTable={addTable}
        components={Object.entries(deck.components).map(([id, component]) => ({ id, name: component.name }))}
        insertComponent={(componentId) => {
          const component = deck.components[componentId];
          if (!component) return;
          const common = baseElement(activeElements.length, "component");
          store.mutate((draft) => hostElements(draft, slide.id).push({ ...common, type: "component", componentId, width: component.width, height: component.height }));
          store.selectElement(common.id);
        }}
        saveComponent={() => {
          const members = collectMembers(activeElements, selectedElements.map((item) => item.id)).filter((item) => item.type !== "component");
          if (!members.length) return void showError("Select objects that can be saved as a component.");
          const box = unionBox(members);
          const id = crypto.randomUUID();
          store.mutate((draft) => {
            const copies = reidentifyElements(structuredClone(members), false);
            for (const copy of copies) {
              copy.x -= box.x;
              copy.y -= box.y;
              if (copy.type === "vector" && copy.kind === "connector") {
                if (copy.from && !copy.from.elementId) { copy.from.x -= box.x; copy.from.y -= box.y; }
                if (copy.to && !copy.to.elementId) { copy.to.x -= box.x; copy.to.y -= box.y; }
                if (copy.bend) { copy.bend.x -= box.x; copy.bend.y -= box.y; }
              }
            }
            draft.components[id] = { name: members[0]?.name?.trim() || "Component", width: box.width, height: box.height, elements: copies };
          });
          notifyToast({ id: crypto.randomUUID(), kind: "success", message: "Saved a reusable component." });
        }}
        groupSelection={() => {
          const id = crypto.randomUUID();
          let created = false;
          store.mutate((draft) => {
            created = groupElements(hostElements(draft, slide.id), selectedElements.map((item) => item.id), { ...baseElement(activeElements.length, "group"), id, type: "group" });
          });
          if (!created) showError("Select at least two objects that are not already inside the same selection.");
          else store.selectElement(id);
        }}
        ungroupSelection={() => {
          if (selected?.type !== "group") return;
          store.mutate((draft) => { ungroupElements(hostElements(draft, slide.id), selected.id); });
          store.selectElement();
        }}
        chooseImage={() => requestMedia("image")}
        chooseVideo={() => requestMedia("video")}
        chooseAudio={() => requestMedia("audio")}
        addManim={addManim}
        setManimQuality={setManimQuality}
        renderAllManim={renderAllManim}
        setupManim={() => {
          if (manimUiBusy) return;
          manimUiBusy = true;
          notifyToast({ id: "manim-setup", kind: "progress", message: "Opening Manim setup…" });
          window.clearTimeout(manimSetupTimer);
          manimHostAcked.delete("manim-setup");
          manimSetupTimer = window.setTimeout(() => {
            if (manimHostAcked.has("manim-setup")) return;
            manimUiBusy = false;
            notifyToast({ id: "manim-setup", kind: "error", message: "SlidePix did not open Manim setup. Stop the debug session and launch SlidePix Extension again." });
          }, 4000);
          postMessage({ type: "setupManim" });
        }}
        hasLinkedMedia={deck.slides.some((item) => item.backgroundImage?.storage === "linked" || item.elements.some((element) => (element.type === "image" || element.type === "video" || element.type === "audio") && element.storage === "linked"))}
        historyBusy={Boolean(store.historyPending)}
        canUndo={store.canUndo || store.dirty}
        canRedo={store.canRedo}
        edits={store.edits}
        mutate={store.mutate}
        preview={store.preview}
        scheduleCommit={store.scheduleCommit}
        commit={store.commit}
        editAdvanced={(id) => { store.commit(); setEditingTextId(undefined); setAdvancedTextId(id); }}
        formatText={applyTextFormat}
        selectedElements={selectedElements}
        align={(action, relativeTo) => {
          const next = applyAlign(selectedElements, action, relativeTo, page);
          flushSync(() => {
            store.mutate((draft) => moveAligned(hostElements(draft, slide.id), next));
          });
          moveableRef.current?.updateRect();
        }}
        distribute={(action) => {
          const next = applyDistribute(selectedElements, action);
          flushSync(() => {
            store.mutate((draft) => moveAligned(hostElements(draft, slide.id), next));
          });
          moveableRef.current?.updateRect();
        }}
        duplicateElement={() => {
          if (!selectedElements.length) return;
          const copies = reidentifyElements(collectMembers(activeElements, selectedElements.map((item) => item.id)), false);
          for (const copy of copies) { copy.name = `${copy.name ?? copy.type} copy`; copy.x += 20; copy.y += 20; }
          store.mutate((draft) => hostElements(draft, slide.id).push(...copies));
          store.selectElement(copies[0]?.id);
          copies.slice(1).forEach((item) => store.selectElement(item.id, true));
        }}
        deleteSelected={() => deleteElements(slide.id, selectedElements.map((item) => item.id), store.mutate, store.selectElement)}
        insertTemplate={insertTemplate}
        templateLocked={Boolean(designTarget)}
        templateBlank={slide.elements.length === 0 && !slide.layout}
        repeatTarget={repeatBox ? { ...repeatBox, pageWidth: page.width, pageHeight: page.height, tileCount: repeatTileCount } : undefined}
        onRepeatGhosts={setRepeatGhost}
        onRepeat={repeatSelection}
        manimLocked={guest}
        manimQualityDisabled={Boolean(designTarget) && !activeElements.some((element) => element.type === "manim")}
        sharing={collaboration.status === "hosting"}
        resolveAsset={assetUrl}
      />
      <SlideRail collapsed={railCollapsed} onToggleCollapse={() => setRailCollapsed((value) => !value)} deck={deck} selectedId={slide.id} peerColors={peerMarks(collaboration.peers)} citations={citations} select={(id) => { store.commit(); setEditingTextId(undefined); store.selectSlide(id); }} mutate={store.mutate} preview={store.preview} commit={store.commit} resolveAsset={assetUrl} />
      <main className={`workspace ${notesCollapsed ? "notes-collapsed" : ""}`}>
        {liveOn && <div className="live-banner" role="status">
          <span>{collaboration.status === "hosting" ? "Sharing this deck" : collaboration.status === "reconnecting" ? "Reconnecting…" : collaboration.status === "ended" ? `Session ended — ${collaboration.hostName ?? "the host"} closed it` : `Connected to ${collaboration.hostName ?? "the host"}`}</span>
          <span className="live-avatars">{[collaboration.self, ...collaboration.peers].filter((peer): peer is NonNullable<typeof peer> => Boolean(peer)).map((peer) => <span key={peer.id} className="live-avatar" title={peer.name} style={{ background: peer.color }}>{peer.name.slice(0, 1).toUpperCase()}</span>)}</span>
          {collaboration.temporaryMirror && <button type="button" onClick={() => postMessage({ type: "command", command: "saveLiveCopy" })}>Save locally</button>}
          {collaboration.status === "ended" && !collaboration.temporaryMirror && <button type="button" onClick={() => postMessage({ type: "command", command: "saveLiveCopy" })}>Save a copy</button>}
          {collaboration.status === "hosting" && <button type="button" onClick={() => postMessage({ type: "command", command: "stopLive" })}>Stop</button>}
        </div>}
        <div className="canvas-scroll" onMouseDown={(event) => {
          if (!(event.target instanceof Element)) return;
          if (event.target.closest(".slide, .moveable-control-box, .inline-text-editor, .design-banner, .snap-overlay, .morph-state-rail")) return;
          pickElement(undefined, false, undefined, "canvasClear");
        }} onWheel={(event) => {
          if (!event.ctrlKey && !event.metaKey) return;
          event.preventDefault();
          store.setZoom(store.zoom * Math.exp(-event.deltaY * 0.002));
        }}>
          <div className="canvas-frame" style={{ width: page.width * store.zoom, height: page.height * store.zoom }}>
            <div
              className="canvas-scale"
              style={{ width: page.width, height: page.height, zoom: store.zoom }}
            >
              {designTarget && <div className="design-banner"><span>Editing {designTarget.kind === "layout" ? `layout “${deck.layouts[designTarget.id]?.name ?? ""}”` : `component “${deck.components[designTarget.id]?.name ?? ""}”`}. Changes apply everywhere it is used.</span><button type="button" onClick={() => store.setDesignTarget(undefined)}>Done</button></div>}
              <SlideView citations={citations}
                deck={deck}
                slide={editorSlide}
                interactive
                onChromeGeometry={(kind, box) => store.preview((draft) => assignChromeBox(draft, kind, box))}
                onChromeCommit={() => store.commit()}
                selectedElementIds={store.selectedElementIds}
                emphasizedIds={emphasizedIds}
                dimUnselected={dimUnselected}
                blinkSelected={blinkSelected}
                editingElementId={editingTextId}
                resolveAsset={assetUrl}
                onSelectElement={(id, additive, point, event) => {
                  const alreadyTargeted = Boolean(id && dragTarget?.id === id && moveableRef.current);
                  flushSync(() => pickElement(id, additive, point, id ? "mouseDown" : "canvasClear"));
                  if (id && event && !alreadyTargeted && editingTextId !== id) moveableRef.current?.dragStart(event.nativeEvent);
                }}
                onEditText={(id) => { store.selectElement(id); beginTextEditing(id); }}
                onEditSlot={(id, kind) => {
                  if (kind === "image") {
                    store.selectElement(`slot:${id}`);
                    setInspectorCollapsed(false);
                    setTab("properties");
                    requestMedia("image", undefined, undefined, id);
                    return;
                  }
                  if (kind !== "text") {
                    store.selectElement(`slot:${id}`);
                    return;
                  }
                  flushSync(() => {
                    store.selectElement(`slot:${id}`);
                    setInspectorCollapsed(false);
                    setTab("properties");
                  });
                  document.querySelector<HTMLTextAreaElement>("[data-slot-text]")?.select();
                }}
                onEditImage={setCroppingId}
                onEditComponent={(componentId) => store.setDesignTarget({ kind: "component", id: componentId })}
                onEditChart={(id) => { setChartSheetId(id); setChartFocus(undefined); }}
                onChartValue={(id, seriesIndex, rowIndex, value) => {
                  setChartSheetId(id);
                  const current = activeElements.find((item) => item.id === id);
                  if (current?.type !== "chart") return;
                  const base = current.sheet ?? sheetFromChart(current.categories, current.series);
                  const column = seriesColumn(base, seriesIndex);
                  if (column >= 0) setChartFocus({ row: rowIndex, column });
                  if (value === "focus" || current.dataLink) return;
                  if (value === "commit") { store.commit(); return; }
                  store.preview((draft) => {
                    const target = findElement(draft, slide.id, id);
                    if (target?.type !== "chart" || target.dataLink) return;
                    const sheet = target.sheet ?? sheetFromChart(target.categories, target.series);
                    const rows = sheet.rows.map((row) => row.slice());
                    while (rows.length <= rowIndex) rows.push(sheet.headers.map(() => ""));
                    const line = rows[rowIndex];
                    if (!line || column < 0) return;
                    while (line.length < sheet.headers.length) line.push("");
                    line[column] = String(value);
                    writeChartSheet(target, { ...sheet, rows });
                  });
                }}
              />
              {repeatGhost && <div className="repeat-overlay" aria-hidden="true">
                <div className="repeat-frame" style={{ left: repeatGhost.frame.x, top: repeatGhost.frame.y, width: repeatGhost.frame.width, height: repeatGhost.frame.height }} />
                {repeatGhost.cells.map((cell, index) => <div key={`${cell.x}-${cell.y}-${index}`} className={`repeat-ghost${index === 0 ? " origin" : ""}`} style={{ left: cell.x, top: cell.y, width: cell.width, height: cell.height }} />)}
              </div>}
              {!designTarget && slide && <MorphStateRail count={morphStateCount(slide)} current={store.morphStates[slide.id] ?? 0} onSelect={(index) => store.selectMorphState(index)} onAdd={() => store.addMorphState()} onRemove={(index) => store.removeMorphState(index)} />}
              {dragTarget && (groupMove || target) && !cropping && editingTextId !== dragTarget.id && (
                <Moveable
                  ref={moveableRef}
                  target={groupMove ? moveNodes : target}
                  dragTarget={groupMove ? undefined : target}
                  draggable
                  resizable={groupMove || !(dragTarget.type === "vector" && dragTarget.kind === "connector")}
                  rotatable={!groupMove && dragTarget.type !== "group" && !(dragTarget.type === "vector" && dragTarget.kind === "connector")}
                  clickable
                  passDragArea
                  origin={false}
                  zoom={1 / store.zoom}
                  onClick={focusClickedSelection}
                  onClickGroup={focusClickedSelection}
                  onDragStart={({ clientX, clientY }) => {
                    gestureMoved.current = false;
                    shiftPress.current = undefined;
                    dragPointer.current = { x: clientX, y: clientY };
                    dragOrigins.current = dragFamily(activeElements, selectedElements.filter((item) => !item.locked).map((item) => item.id));
                    snapPeers.current = peerBoxes(activeElements, new Set(dragOrigins.current.map((item) => item.id)));
                  }}
                  onDragGroupStart={({ clientX, clientY }) => {
                    gestureMoved.current = false;
                    shiftPress.current = undefined;
                    dragPointer.current = { x: clientX, y: clientY };
                    dragOrigins.current = dragFamily(activeElements, selectedElements.filter((item) => !item.locked).map((item) => item.id));
                    snapPeers.current = peerBoxes(activeElements, new Set(dragOrigins.current.map((item) => item.id)));
                  }}
                  onDrag={({ left, top, inputEvent, target: elementTarget }) => moveByPointer(left, top, inputEvent, elementTarget)}
                  onDragGroup={(event) => {
                    const primary = event.events.find((item) => item.target.id === `element-${dragTarget.id}`) ?? event.events[0];
                    if (primary) moveByPointer(primary.left, primary.top, primary.inputEvent, primary.target);
                  }}
                  onDragEnd={() => {
                    if (gestureMoved.current) rememberGesture();
                    setSnapGuides([]);
                    setSnapGaps([]);
                    store.commit();
                  }}
                  onDragGroupEnd={() => {
                    if (gestureMoved.current) rememberGesture();
                    setSnapGuides([]);
                    setSnapGaps([]);
                    store.commit();
                  }}
                  onResizeStart={() => {
                    gestureMoved.current = false;
                    snapPeers.current = peerBoxes(activeElements, store.selectedElementIds);
                    snapHold.current = [];
                    groupResize.current = dragTarget.type === "group" ? {
                      origin: { x: dragTarget.x, y: dragTarget.y, width: dragTarget.width, height: dragTarget.height },
                      members: descendants(activeElements, dragTarget.id).map((item) => vectorSnapshot(item))
                    } : undefined;
                  }}
                  onResizeGroupStart={() => {
                    gestureMoved.current = false;
                    multiResize.current = moveIds.flatMap((id) => {
                      const element = activeElements.find((item) => item.id === id);
                      if (!element) return [];
                      return [{
                        id,
                        origin: { x: element.x, y: element.y, width: element.width, height: element.height },
                        members: [element, ...descendants(activeElements, id)].map((item) => vectorSnapshot(item))
                      }];
                    });
                  }}
                  onResize={({ width, height, drag, direction, inputEvent, target: elementTarget }) => {
                    gestureMoved.current = true;
                    const edges = resizeEdges(direction);
                    const snapped = shiftHeld(inputEvent) || shiftKeyDown
                      ? snapResize(
                        { x: drag.left, y: drag.top, width, height },
                        snapPeers.current,
                        page,
                        snapThreshold(store.zoom),
                        edges,
                        snapHold.current,
                      )
                      : { x: Math.round(drag.left), y: Math.round(drag.top), width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)), guides: [] as SnapGuide[] };
                    snapHold.current = snapped.guides.filter((guide) => !guide.preview);
                    const lockedRatio = lockedElementAspectRatio(dragTarget);
                    const fittedBox = lockedRatio
                      ? fitLockedAspectBox(snapped, lockedRatio, edges)
                      : snapped;
                    const fitted = { ...fittedBox, x: Math.round(fittedBox.x), y: Math.round(fittedBox.y), width: Math.max(1, Math.round(fittedBox.width)), height: Math.max(1, Math.round(fittedBox.height)) };
                    elementTarget.style.width = `${fitted.width}px`;
                    elementTarget.style.height = `${fitted.height}px`;
                    elementTarget.style.left = `${fitted.x}px`;
                    elementTarget.style.top = `${fitted.y}px`;
                    setSnapGuides(snapped.guides);
                    store.preview((draft) => {
                      const element = findElement(draft, slide.id, dragTarget.id);
                      if (!element) return;
                      element.width = Math.max(1, Math.round(fitted.width));
                      element.height = Math.max(1, Math.round(fitted.height));
                      element.x = Math.round(fitted.x);
                      element.y = Math.round(fitted.y);
                      if (groupResize.current && element.type === "group") {
                        scaleMembers(hostElements(draft, slide.id), groupResize.current.members, groupResize.current.origin, fitted);
                        if (batchShapeEdit) for (const member of groupResize.current.members) syncNamedShapes(draft, slide.id, member.id);
                      }
                      if (batchShapeEdit) syncNamedShapes(draft, slide.id, dragTarget.id);
                    });
                  }}
                  onResizeEnd={() => {
                    if (gestureMoved.current) rememberGesture();
                    snapHold.current = [];
                    setSnapGuides([]);
                    setSnapGaps([]);
                    store.commit();
                  }}
                  onResizeGroup={(event) => {
                    gestureMoved.current = true;
                    store.preview((draft) => {
                      const elements = hostElements(draft, slide.id);
                      for (const ev of event.events) {
                        const id = ev.target.id.startsWith("element-") ? ev.target.id.slice("element-".length) : "";
                        const snap = multiResize.current.find((item) => item.id === id);
                        if (!snap) continue;
                        const element = elements.find((item) => item.id === id);
                        const raw = { x: Math.round(ev.drag.left), y: Math.round(ev.drag.top), width: Math.max(1, Math.round(ev.width)), height: Math.max(1, Math.round(ev.height)) };
                        const ratio = element ? lockedElementAspectRatio(element) : undefined;
                        const fitted = ratio ? fitLockedAspectBox(raw, ratio, resizeEdges(ev.direction ?? [])) : raw;
                        const next = { x: Math.round(fitted.x), y: Math.round(fitted.y), width: Math.max(1, Math.round(fitted.width)), height: Math.max(1, Math.round(fitted.height)) };
                        scaleMembers(elements, snap.members, snap.origin, next);
                        ev.target.style.left = `${next.x}px`;
                        ev.target.style.top = `${next.y}px`;
                        ev.target.style.width = `${next.width}px`;
                        ev.target.style.height = `${next.height}px`;
                        if (batchShapeEdit) {
                          syncNamedShapes(draft, slide.id, id);
                          for (const member of snap.members) if (member.id !== id) syncNamedShapes(draft, slide.id, member.id);
                        }
                      }
                    });
                  }}
                  onResizeGroupEnd={() => {
                    if (gestureMoved.current) rememberGesture();
                    store.commit();
                  }}
                  onRotate={({ rotation, target: elementTarget }) => {
                    const turned = Math.round(rotation);
                    elementTarget.style.transform = `rotate(${turned}deg)`;
                    store.preview((draft) => { const element = findElement(draft, slide.id, dragTarget.id); if (element) { element.rotation = turned; if (batchShapeEdit) syncNamedShapes(draft, slide.id, dragTarget.id); } });
                  }}
                  onRotateEnd={store.commit}
                />
              )}
              {selected && (selected.type === "image" || selected.type === "video") && <MediaControls element={selected} cropping={cropping} zoom={store.zoom} preview={(patch) => store.preview((draft) => Object.assign(findElement(draft, slide.id, selected.id)!, patch))} commit={store.commit} finishCrop={() => setCroppingId(undefined)} />}
              {selectedElements.length === 1 && selected?.type === "vector" && selected.kind !== "svg" && <VectorHandles element={selected} peers={activeElements} zoom={store.zoom} preview={(fn) => store.preview((draft) => { const target = findElement(draft, slide.id, selected.id); if (target?.type === "vector") fn(target); })} commit={store.commit} />}
              {editingText && <InlineTextEditor ref={inlineTextEditor} element={editingText} selectAll={selectAllOnEdit} preview={(markdown) => { store.preview((draft) => { const element = findElement(draft, slide.id, editingText.id); if (element?.type === "text") element.markdown = markdown; }); store.scheduleCommit(); }} finish={() => { store.commit(); setEditingTextId(undefined); }} />}
              {collaboration.peers.filter((peer) => peer.slideId === slide.id).flatMap((peer) => peer.elementIds.flatMap((id) => {
                const element = slide.elements.find((item) => item.id === id);
                if (!element) return [];
                return [<div key={`${peer.id}-${id}`} className="live-selection" style={{ left: element.x, top: element.y, width: element.width, height: element.height, transform: `rotate(${element.rotation}deg)`, outlineColor: peer.color }}><span style={{ background: peer.color }}>{peer.name}</span></div>];
              }))}
              {ghostPoses(collaboration.peers, slide.id).map(({ peer, pose }) => <div key={`${peer.id}-ghost-${pose.id}`} className="live-ghost" style={{ left: pose.x, top: pose.y, width: pose.width, height: pose.height, transform: `rotate(${pose.rotation}deg)`, outlineColor: peer.color }} />)}
              {editingText && textLockHolder(collaboration.peers, collaboration.self?.id, editingText.id) && <div className="live-lock">{textLockHolder(collaboration.peers, collaboration.self?.id, editingText.id)?.name} is editing this text</div>}
            </div>
            {(snapGuides.length > 0 || snapGaps.length > 0) && (
              <div className="snap-overlay" aria-hidden="true">
                {mergeSnapGuides(snapGuides).map((guide) => (
                  <div
                    key={`${guide.axis}-${guide.position}`}
                    className={`snap-guide snap-guide-${guide.axis}${guide.preview ? " snap-guide-preview" : ""}`}
                    style={guide.axis === "x" ? { left: Math.round(guide.position * store.zoom) } : { top: Math.round(guide.position * store.zoom) }}
                  />
                ))}
                {snapGaps.map((gap, index) => (
                  <div key={`gap-${gap.axis}-${index}`}>
                    <div
                      className={`snap-edge snap-edge-${gap.axis === "x" ? "y" : "x"}`}
                      style={gap.axis === "x"
                        ? { left: gap.start * store.zoom, top: gap.fromEdge[0] * store.zoom, height: Math.max(8, (gap.fromEdge[1] - gap.fromEdge[0]) * store.zoom) }
                        : { top: gap.start * store.zoom, left: gap.fromEdge[0] * store.zoom, width: Math.max(8, (gap.fromEdge[1] - gap.fromEdge[0]) * store.zoom) }}
                    />
                    <div
                      className={`snap-edge snap-edge-${gap.axis === "x" ? "y" : "x"}`}
                      style={gap.axis === "x"
                        ? { left: gap.end * store.zoom, top: gap.toEdge[0] * store.zoom, height: Math.max(8, (gap.toEdge[1] - gap.toEdge[0]) * store.zoom) }
                        : { top: gap.end * store.zoom, left: gap.toEdge[0] * store.zoom, width: Math.max(8, (gap.toEdge[1] - gap.toEdge[0]) * store.zoom) }}
                    />
                    <div
                      className={`snap-gap snap-gap-${gap.axis}`}
                      style={gap.axis === "x"
                        ? { left: gap.start * store.zoom, width: Math.max(1, (gap.end - gap.start) * store.zoom), top: gap.cross * store.zoom }
                        : { top: gap.start * store.zoom, height: Math.max(1, (gap.end - gap.start) * store.zoom), left: gap.cross * store.zoom }}
                    >
                      <span>{gap.gap}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        {chartSheetId && activeElements.find((item) => item.id === chartSheetId && item.type === "chart") && <ChartDataDock element={activeElements.find((item): item is Extract<SlideElement, { type: "chart" }> => item.id === chartSheetId && item.type === "chart")!} peers={activeElements} slideId={slide.id} focus={chartFocus} mutate={store.mutate} preview={store.preview} scheduleCommit={store.scheduleCommit} commit={store.commit} onClose={() => setChartSheetId(undefined)} onPickFile={(storage) => requestChartFile(chartSheetId, storage)} onRefresh={() => refreshChartFile(chartSheetId)} onImportFile={(file) => importChartFile(chartSheetId, file)} />}
        <section className="notes">
          <header className="notes-header">
            <strong>Speaker notes</strong>
            <button className="icon-button" title={notesCollapsed ? "Show speaker notes" : "Collapse speaker notes"} aria-label={notesCollapsed ? "Show speaker notes" : "Collapse speaker notes"} onClick={() => setNotesCollapsed((value) => !value)}>
              <span className={`codicon codicon-chevron-${notesCollapsed ? "up" : "down"}`} />
            </button>
          </header>
          {!notesCollapsed && (designTarget ? <p className="panel-help">Speaker notes stay with the slide. Finish editing this {designTarget.kind} to change them.</p> : <textarea aria-label="Speaker notes" value={slide.notes} onChange={(event) => { store.preview((draft) => { draft.slides.find((item) => item.id === slide.id)!.notes = event.target.value; }); store.scheduleCommit(); }} onBlur={store.commit} />)}
        </section>
      </main>
      <Inspector collapsed={inspectorCollapsed} onToggleCollapse={() => setInspectorCollapsed((value) => !value)} tab={tab} setTab={setTab} deck={deck} slide={slide} element={selected} layers={activeElements} slotElement={slotElement} designTarget={designTarget} setDesignTarget={store.setDesignTarget} citations={citations} cropping={cropping} batchShapeEdit={batchShapeEdit} setBatchShapeEdit={setBatchShapeEdit} assetUrl={assetUrl} mutate={store.mutate} preview={store.preview} scheduleCommit={store.scheduleCommit} commit={store.commit} selectElement={store.selectElement} editText={(id) => { store.commit(); setEditingTextId(undefined); setAdvancedTextId(id); }} editImage={(id) => setCroppingId((current) => current === id ? undefined : id)} editChart={(id) => { setChartSheetId(id); setChartFocus(undefined); }} relinkMedia={(kind, id) => requestMedia(kind, undefined, id)} chooseBackgroundImage={requestBackgroundImage} chooseSlotImage={(id) => requestMedia("image", undefined, undefined, id)} />
      {advancedTextId && <TextEditor deck={deck} slideId={slide.id} elementId={advancedTextId} citations={citations} preview={store.preview} scheduleCommit={store.scheduleCommit} commit={store.commit} close={() => setAdvancedTextId(undefined)} />}
      {store.externalChange && <div className="deck-modified" role="status"><span>Deck modified</span><button type="button" onClick={() => store.reloadExternal()}>Reload</button></div>}
      {store.mergeState && <MergeConflictDialog conflict={store.mergeState.conflicts[0]} resolve={store.resolveMergeConflict} useLatest={store.useLatestDeck} />}
      <ToastStack />
      <div id="hidden-export-container" aria-hidden="true" style={{ position: "fixed", left: -10000, top: 0, zIndex: -1, pointerEvents: "none" }}>
        {deck.slides.map((s) => {
          const exportPage = slideSize(deck.size, s.orientation);
          return (
            <div key={s.id} id={`export-slide-${s.id}`} style={{ width: exportPage.width, height: exportPage.height, overflow: "hidden", position: "relative", flexShrink: 0 }}>
              <SlideView deck={deck} slide={s} citations={citations} resolveAsset={assetUrl} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Toolbar({ slide, element, selectedElements, addText, addHtml, addCounter, addShape, addVector, addChart, addMermaid, addTable, chooseImage, chooseVideo, chooseAudio, addManim, setManimQuality, renderAllManim, setupManim, hasLinkedMedia, historyBusy, canUndo, canRedo, edits, mutate, preview, scheduleCommit, commit, editAdvanced, formatText, align, distribute, duplicateElement, deleteSelected, insertTemplate, templateLocked, templateBlank, repeatTarget, onRepeatGhosts, onRepeat, manimLocked, manimQualityDisabled, sharing, components, insertComponent, saveComponent, groupSelection, ungroupSelection, resolveAsset }: {
  slide: Slide;
  element?: SlideElement;
  selectedElements: SlideElement[];
  addText(): void;
  addHtml(): void;
  addCounter(): void;
  addShape(shape: "rectangle" | "ellipse" | "triangle"): void;
  addVector(kind: "path" | "connector" | "elbow" | "svg"): void;
  addChart(chart: "bar" | "line" | "area" | "pie"): void;
  addMermaid(): void;
  addTable(): void;
  chooseImage(): void;
  chooseVideo(): void;
  chooseAudio(): void;
  addManim(output: "image" | "video"): void;
  setManimQuality(quality: ManimQuality): void;
  renderAllManim(): void;
  setupManim(): void;
  hasLinkedMedia: boolean;
  historyBusy: boolean;
  canUndo: boolean;
  canRedo: boolean;
  edits: HistoryEdit[];
  mutate(fn: (deck: Deck) => void): void;
  preview(fn: (deck: Deck) => void): void;
  scheduleCommit(): void;
  commit(): void;
  editAdvanced(id: string): void;
  formatText(command: TextFormatCommand): void;
  align(action: AlignAction, relativeTo: AlignRelativeTo): void;
  distribute(action: DistributeAction): void;
  duplicateElement(): void;
  deleteSelected(): void;
  insertTemplate(id: string): void;
  templateLocked: boolean;
  templateBlank: boolean;
  repeatTarget?: { x: number; y: number; width: number; height: number; pageWidth: number; pageHeight: number; tileCount: number };
  onRepeatGhosts(grid: RepeatGrid | undefined): void;
  onRepeat(spec: Parameters<typeof planRepeat>[2]): boolean;
  manimLocked: boolean;
  manimQualityDisabled: boolean;
  sharing: boolean;
  components: { id: string; name: string }[];
  insertComponent(id: string): void;
  saveComponent(): void;
  groupSelection(): void;
  ungroupSelection(): void;
  resolveAsset(reference: string, storage: MediaStorage): string;
}) {
  const runCommand = useDeckStore((state) => state.runCommand);
  const postDeferred = useDeckStore((state) => state.postDeferred);
  const [versionDiff, setVersionDiff] = useState<Extract<HostToWebviewMessage, { type: "versionDiffResult" }> | undefined>();
  useEffect(() => onHostMessage((message) => { if (message.type === "versionDiffResult") setVersionDiff(message); }), []);
  const zoom = useDeckStore((state) => state.zoom);
  const setZoom = useDeckStore((state) => state.setZoom);
  const zoomPercent = Math.round(zoom * 100);
  const updateStyle = (patch: Record<string, unknown>, continuous = false) => {
    if (!element || (element.type !== "text" && element.type !== "table")) return;
    const apply = (draft: Deck) => {
      for (const item of selectedElements.length > 1 ? selectedElements : [element]) {
        const target = findElement(draft, slide.id, item.id);
        if (target?.type === element.type && (target.type === "text" || target.type === "table")) Object.assign(target.style, patch);
      }
    };
    if (continuous) { preview(apply); scheduleCommit(); } else { commit(); mutate(apply); }
  };
  const updateElement = (fn: (target: SlideElement) => void) => element && mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target) fn(target); });
  const textLike = element?.type === "text" || element?.type === "table" ? element : undefined;
  const exportDeck = async (command: "exportPdf" | "exportPng" | "exportPptx" | "exportWeb" | "exportProject", label: string, slideIds?: string[]) => {
    if (command === "exportPptx" || command === "exportWeb" || command === "exportProject") {
      const requestId = crypto.randomUUID();
      notifyToast({ id: requestId, kind: "progress", message: `Exporting ${label}…` });
      useDeckStore.getState().runCommand(command, slideIds, requestId);
      return;
    }
    useDeckStore.getState().commit();
    const requestId = crypto.randomUUID();
    notifyToast({ id: requestId, kind: "progress", message: `Exporting ${label}…` });
    try {
      if (command === "exportPng") {
        const deck = useDeckStore.getState().deck;
        if (!deck) throw new Error("No deck");
        const node = document.getElementById(`export-slide-${slide.id}`);
        if (!node) throw new Error("Slide not found in DOM. Try re-opening the editor.");
        const restoreVideos = await inlineVideos(node);
        const restoreImages = await inlineImages(node);
        try {
          const pngPage = slideSize(deck.size, slide.orientation);
          const dataUrl = await captureSlidePng(node, pngPage.width, pngPage.height);
          postMessage({ type: "saveExport", format: "png", data: dataUrl });
        } finally { restoreImages(); restoreVideos(); }
      } else if (command === "exportPdf") {
        const deck = useDeckStore.getState().deck;
        if (!deck) throw new Error("No deck");
        const visibleSlides = deck.slides.filter(s => !s.hidden);
        if (visibleSlides.length === 0) throw new Error("No visible slides to export");
        const firstPage = slideSize(deck.size, visibleSlides[0]!.orientation);
        const pdf = new jsPDF({ orientation: firstPage.width >= firstPage.height ? "landscape" : "portrait", unit: "pt", format: [firstPage.width * 0.75, firstPage.height * 0.75], compress: true });
        for (const [i, s] of visibleSlides.entries()) {
          const node = document.getElementById(`export-slide-${s.id}`);
          if (!node) throw new Error(`DOM node not found for slide ${i + 1}. Try re-opening the editor.`);
          const restoreVideos = await inlineVideos(node);
          const restoreImages = await inlineImages(node);
          try {
            const pdfPage = slideSize(deck.size, s.orientation);
            const wPt = pdfPage.width * 0.75;
            const hPt = pdfPage.height * 0.75;
            const dataUrl = await captureSlidePng(node, pdfPage.width, pdfPage.height);
            if (i > 0) pdf.addPage([wPt, hPt], pdfPage.width >= pdfPage.height ? "landscape" : "portrait");
            pdf.addImage(dataUrl, "PNG", 0, 0, wPt, hPt, undefined, "FAST");
          } finally { restoreImages(); restoreVideos(); }
        }
        const bytes = pdf.output("arraybuffer");
        const u8 = new Uint8Array(bytes);
        let b64 = "";
        for (let i = 0; i < u8.length; i += 0x8000) b64 += String.fromCharCode(...u8.subarray(i, i + 0x8000));
        postMessage({ type: "saveExport", format: "pdf", data: `data:application/pdf;base64,${btoa(b64)}` });
      }
      notifyToast({ id: requestId, kind: "dismiss" });
    } catch (error) {
      let detail = "Unknown export error";
      try { detail = describeExportError(error); } catch { detail = String(error); }
      try { postMessage({ type: "log", level: "error", message: `Export ${label} failed:\n${detail}` }); } catch { /* Host logging is best-effort. */ }
      notifyToast({ id: requestId, kind: "error", message: `Failed to export ${label}: ${detail.split("\n")[0]}` });
    }
  };
  useEffect(() => {
    requestCapture = (format) => {
      void exportDeck(format === "pdf" ? "exportPdf" : "exportPng", format === "pdf" ? "PDF" : "PNG", format === "png" ? [slide.id] : undefined);
    };
    return () => { requestCapture = undefined; };
  });
  return <><header className="toolbar-shell">
    <RibbonScroll className="toolbar toolbar-primary" label="Show more ribbon actions">
      <div className="ribbon-group"><div className="ribbon-actions">
        <RibbonButton icon="package" label="Embed all media" disabled={!hasLinkedMedia} onClick={() => useDeckStore.getState().postDeferred({ version: 2, type: "embedMedia" })} />
        <RibbonButton icon="save" label="Save" onClick={() => runCommand("save")} />
        <RibbonMenu icon="export" label="Export" items={[
          { icon: "file-media", label: "PNG", onClick: () => exportDeck("exportPng", "PNG", [slide.id]) },
          { icon: "file-pdf", label: "PDF", onClick: () => exportDeck("exportPdf", "PDF") },
          { icon: "file", label: "PowerPoint", onClick: () => exportDeck("exportPptx", "PowerPoint") },
          { icon: "globe", label: "Web", onClick: () => exportDeck("exportWeb", "web presentation") },
          { icon: "folder", label: "Project", onClick: () => exportDeck("exportProject", "project") }
        ]} />
      </div></div>
      <div className="ribbon-group history-actions"><div className="ribbon-actions">
        <RibbonButton icon="discard" label="Undo" disabled={historyBusy || !canUndo} onClick={() => runCommand("undo")} />
        <RibbonButton icon="redo" label="Redo" disabled={historyBusy || !canRedo} onClick={() => runCommand("redo")} />
        <RibbonButton icon="git-compare" label="Changes" onClick={() => postDeferred({ version: 2, type: "versionDiff", requestId: crypto.randomUUID() })} />
      </div></div>
      <div className="ribbon-group"><div className="ribbon-actions">
        <RibbonButton icon="sparkle" label="AI" onClick={() => postMessage({ type: "command", command: "configureMcp" })} />
      </div></div>
      <div className="ribbon-group"><span className="ribbon-label">Insert</span><div className="ribbon-actions">
        <RibbonMenu icon="symbol-string" label="Media" items={[
          { icon: "symbol-string", label: "Text", onClick: addText },
          { icon: "file-media", label: "Image", onClick: chooseImage },
          { icon: "device-camera-video", label: "Video", onClick: chooseVideo },
          { icon: "unmute", label: "Audio", onClick: chooseAudio },
          { icon: "code", label: "HTML", onClick: addHtml },
          { icon: "symbol-numeric", label: "Counter", onClick: addCounter }
        ]} />
        <RibbonButton icon="table" label="Table" onClick={addTable} />
        <TemplateMenu disabled={templateLocked} blankSlide={templateBlank} onPick={insertTemplate} />
        <RibbonMenu icon="symbol-structure" label="Shape" items={[
          { icon: "symbol-structure", label: "Rectangle", onClick: () => addShape("rectangle") },
          { icon: "circle-large-outline", label: "Circle", onClick: () => addShape("ellipse") },
          { icon: "triangle-up", label: "Triangle", onClick: () => addShape("triangle") },
          { icon: "edit", label: "Path", onClick: () => addVector("path") },
          { icon: "file-code", label: "SVG", onClick: () => addVector("svg") }
        ]} />
        <RibbonMenu icon="arrow-right" label="Arrow" items={[
          { icon: "arrow-right", label: "Arrow", onClick: () => addVector("connector") },
          { icon: "arrow-both", label: "Elbow", onClick: () => addVector("elbow") }
        ]} />
        <RibbonMenu icon="graph" label="Chart" items={[
          { icon: "graph", label: "Bar", onClick: () => addChart("bar") },
          { icon: "graph-line", label: "Line", onClick: () => addChart("line") },
          { icon: "pulse", label: "Area", onClick: () => addChart("area") },
          { icon: "pie-chart", label: "Pie", onClick: () => addChart("pie") },
          { icon: "type-hierarchy", label: "Mermaid", onClick: () => addMermaid() }
        ]} />
        <RibbonMenu icon="symbol-misc" label="Component" items={[
          { icon: "save", label: "Save selection", onClick: saveComponent },
          ...components.map((component) => ({ icon: "symbol-misc", label: component.name || "Component", onClick: () => insertComponent(component.id) }))
        ]} />
        <RibbonMenu icon="run-all" label="Manim" items={[
          { icon: "file-media", label: "Still image", onClick: () => addManim("image") },
          { icon: "device-camera-video", label: "Video", onClick: () => addManim("video") },
          { icon: "run-all", label: "Render all", onClick: renderAllManim },
          { icon: "settings-gear", label: "Set up Manim…", onClick: setupManim },
          { icon: "symbol-number", label: "Quality: Low", disabled: manimQualityDisabled, onClick: () => setManimQuality("low") },
          { icon: "symbol-number", label: "Quality: Medium", disabled: manimQualityDisabled, onClick: () => setManimQuality("medium") },
          { icon: "symbol-number", label: "Quality: High", disabled: manimQualityDisabled, onClick: () => setManimQuality("high") },
          { icon: "symbol-number", label: "Quality: Production", disabled: manimQualityDisabled, onClick: () => setManimQuality("production") }
        ].map((item) => manimLocked ? { ...item, onClick: () => showError("Manim runs on the host during live collaboration.") } : item)} />
      </div></div>
      <div className="ribbon-group"><span className="ribbon-label">Slide show</span><div className="ribbon-actions">
        <RibbonButton icon="play" label="Present" primary onClick={() => runCommand("present")} />
        <RibbonButton icon="multiple-windows" label="Presenter" onClick={() => runCommand("presenter")} />
        <RibbonButton icon="broadcast" label={sharing ? "Copy invite" : "Share"} onClick={() => runCommand(sharing ? "copyLiveInvite" : "startLive")} />
      </div></div>
    </RibbonScroll>
    <div className="context-toolbar" aria-label="Selection formatting">
      <RibbonScroll className="context-toolbar-main" label="Show more formatting actions">
      {textLike ? <>
        <CompactFontPicker value={textLike.style.fontFamily} onChange={(fontFamily) => updateStyle({ fontFamily })} />
        <label className="context-number" title="Font size"><span>Size</span><input aria-label="Font size" type="number" min="1" value={textLike.style.fontSize} onChange={(event) => updateStyle({ fontSize: Math.max(1, Number(event.target.value)) }, true)} onBlur={commit} /></label>
        <label className="context-color" title="Text color"><span>Color</span><input aria-label="Text color" type="color" value={/^#[0-9a-f]{6}$/i.test(textLike.style.color) ? textLike.style.color : "#000000"} onChange={(event) => updateStyle({ color: event.target.value }, true)} onBlur={commit} /></label>
        {element?.type === "text" && <div className="segmented-control" aria-label="Markdown formatting">
          <ContextIcon icon="bold" label="Bold (Ctrl/Cmd+B)" onClick={() => formatText("bold")} />
          <ContextIcon icon="italic" label="Italic (Ctrl/Cmd+I)" onClick={() => formatText("italic")} />
          <ContextIcon icon="list-unordered" label="Bulleted list" onClick={() => formatText("unordered-list")} />
          <ContextIcon icon="list-ordered" label="Numbered list" onClick={() => formatText("ordered-list")} />
        </div>}
        <AlignmentButtons label="Horizontal alignment" value={textLike.style.textAlign} values={["left", "center", "right"]} onChange={(textAlign) => updateStyle({ textAlign })} />
        <AlignmentButtons label="Vertical alignment" value={textLike.style.verticalAlign} values={["top", "middle", "bottom"]} onChange={(verticalAlign) => updateStyle({ verticalAlign })} />
        {element?.type === "text" && <button className="context-action" onClick={() => editAdvanced(element.id)}><span className="codicon codicon-open-preview" /> Advanced editor</button>}
      </> : <span className="context-hint">{selectedElements.length > 1 ? `${selectedElements.length} items selected` : element ? `${elementLabel(element)} selected` : "Select an element to format it"}</span>}
      {selectedElements.length > 0 && <AlignControls count={selectedElements.length} unlocked={selectedElements.filter((item) => !item.locked).length} align={align} distribute={distribute} />}
      {element && <div className="context-arrange">
        <ContextIcon icon="copy" label="Duplicate" onClick={duplicateElement} />
        {repeatTarget && <RepeatControl x={repeatTarget.x} y={repeatTarget.y} width={repeatTarget.width} height={repeatTarget.height} pageWidth={repeatTarget.pageWidth} pageHeight={repeatTarget.pageHeight} tileCount={repeatTarget.tileCount} onGhosts={onRepeatGhosts} onApply={onRepeat} />}
        {selectedElements.length > 1 && <ContextIcon icon="group-by-ref-type" label="Group" onClick={groupSelection} />}
        {element?.type === "group" && <ContextIcon icon="ungroup-by-ref-type" label="Ungroup" onClick={ungroupSelection} />}
        <ContextIcon icon="arrow-up" label="Bring forward" onClick={() => updateElement((target) => { target.z += 1; })} />
        <ContextIcon icon="arrow-down" label="Send backward" onClick={() => updateElement((target) => { target.z -= 1; })} />
        <ContextIcon icon={element.locked ? "lock" : "unlock"} label={element.locked ? "Unlock" : "Lock"} pressed={element.locked} onClick={() => updateElement((target) => { target.locked = !target.locked; })} />
        <ContextIcon icon="trash" label="Delete" danger onClick={deleteSelected} />
      </div>}
      </RibbonScroll>
      <div className="zoom-control" aria-label="Canvas zoom" title={`Canvas zoom ${zoomPercent}% · Ctrl/Cmd + mouse wheel also zooms`}>
        <IconButton icon="zoom-out" label={`Zoom out from ${zoomPercent}%`} onClick={() => setZoom(zoom - 0.1)} />
        <span className="zoom-value">{zoomPercent}%</span>
        <IconButton icon="zoom-in" label={`Zoom in from ${zoomPercent}%`} onClick={() => setZoom(zoom + 0.1)} />
      </div>
    </div>
    <EditTimeline edits={edits} />
  </header>
  {versionDiff && <VersionDiffPanel result={versionDiff} onClose={() => setVersionDiff(undefined)} resolveAsset={resolveAsset} />}
  </>;
}

function EditTimeline({ edits }: { edits: HistoryEdit[] }) {
  return <ol className="edit-timeline" aria-label="Edit history. Ctrl+Z undoes the latest change.">
    <li className="edit-timeline-label">Edit history</li>
    {edits.length === 0 ? <li>No edits yet</li> : edits.map((edit, index) => <li key={`${index}:${edit.label}`} className={edit.current ? "current" : edit.undone ? "undone" : undefined} title={edit.undone ? "Undone. Ctrl+Y or Ctrl+Shift+Z restores it." : "Ctrl+Z undoes the latest change."}>{edit.label}</li>)}
  </ol>;
}

function RibbonButton({ icon, label, primary, disabled, onClick }: { icon: string; label: string; primary?: boolean; disabled?: boolean; onClick(): void }) {
  return <button className={`ribbon-button ${primary ? "primary" : ""}`} title={label} disabled={disabled} onClick={onClick}><span className={`codicon codicon-${icon}`} /><span>{label}</span></button>;
}

function RibbonMenu({ icon, label, items }: { icon: string; label: string; items: { icon: string; label: string; disabled?: boolean; onClick(): void }[] }) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const place = useMenuAnchor(open, button);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menu.current?.contains(target) || panel.current?.contains(target)) return;
      setOpen(false);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);
  return <div className="ribbon-menu-control" ref={menu}>
    <button ref={button} type="button" className="ribbon-button" aria-haspopup="menu" aria-expanded={open} aria-label={label} onClick={() => setOpen((value) => !value)}><span className={`codicon codicon-${icon}`} /><span>{label}</span><span className="codicon codicon-chevron-down" /></button>
    {open && createPortal(<div ref={panel} className="ribbon-menu" role="menu" style={{ left: place.left, top: place.top }}>
      {items.map((item) => <button key={item.label} type="button" role="menuitem" disabled={item.disabled} onClick={() => { if (item.disabled) return; setOpen(false); item.onClick(); }}><span className={`codicon codicon-${item.icon}`} /> {item.label}</button>)}
    </div>, document.body)}
  </div>;
}

function ContextIcon({ icon, label, disabled, pressed, danger, onClick }: { icon: string; label: string; disabled?: boolean; pressed?: boolean; danger?: boolean; onClick(): void }) {
  return <button type="button" className={`context-icon ${danger ? "danger" : ""}`} title={label} aria-label={label} aria-pressed={pressed} disabled={disabled} onPointerDown={(event) => event.preventDefault()} onClick={onClick}><span className={`codicon codicon-${icon}`} /></button>;
}

function IconButton({ icon, label, disabled, pressed, onClick }: { icon: string; label: string; disabled?: boolean; pressed?: boolean; onClick(): void }) {
  return <button type="button" title={label} aria-label={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}><span className={`codicon codicon-${icon}`} /></button>;
}

function AlignmentButtons({ label, value, values, onChange }: { label: string; value: string; values: string[]; onChange(value: string): void }) {
  const icons: Record<string, string> = { left: "layout-panel-left", center: "layout-panel-center", right: "layout-panel-right", top: "arrow-up", middle: "layout-panel-center", bottom: "arrow-down" };
  return <div className="segmented-control" role="group" aria-label={label}>{values.map((item) => <button key={item} type="button" title={`${label}: ${item}`} aria-label={`${label}: ${item}`} aria-pressed={value === item} onPointerDown={(event) => event.preventDefault()} onClick={() => onChange(item)}><span className={`codicon codicon-${icons[item]}`} /></button>)}</div>;
}

function AlignControls({ count, unlocked, align, distribute }: { count: number; unlocked: number; align(action: AlignAction, relativeTo: AlignRelativeTo): void; distribute(action: DistributeAction): void }) {
  const [relativeTo, setRelativeTo] = useState<AlignRelativeTo>("page");
  const relative = count > 1 ? relativeTo : "page";
  const canAlign = unlocked > 0;
  const canDistribute = unlocked >= 3;
  return <div className="align-controls">
    <label className="align-relative" title="Align relative to the slide or the selected items">
      <span>Align</span>
      <select aria-label="Align relative to" value={relative} disabled={count < 2} onChange={(event) => setRelativeTo(event.target.value as AlignRelativeTo)}>
        <option value="page">Page</option>
        <option value="selection">Selection</option>
      </select>
    </label>
    <div className="segmented-control" role="group" aria-label="Horizontal object alignment">
      <ContextIcon icon="layout-sidebar-left" label={`Align left edges to ${relative}`} disabled={!canAlign} onClick={() => align("left", relative)} />
      <ContextIcon icon="layout-centered" label={`Center horizontally on ${relative}`} disabled={!canAlign} onClick={() => align("center", relative)} />
      <ContextIcon icon="layout-sidebar-right" label={`Align right edges to ${relative}`} disabled={!canAlign} onClick={() => align("right", relative)} />
    </div>
    <div className="segmented-control" role="group" aria-label="Vertical object alignment">
      <ContextIcon icon="fold-up" label={`Align top edges to ${relative}`} disabled={!canAlign} onClick={() => align("top", relative)} />
      <ContextIcon icon="layout-panel" label={`Center vertically on ${relative}`} disabled={!canAlign} onClick={() => align("middle", relative)} />
      <ContextIcon icon="fold-down" label={`Align bottom edges to ${relative}`} disabled={!canAlign} onClick={() => align("bottom", relative)} />
    </div>
    <ContextIcon icon="target" label="Center on page" disabled={!canAlign} onClick={() => align("center-page", "page")} />
    <div className="segmented-control" role="group" aria-label="Distribute">
      <ContextIcon icon="split-horizontal" label="Distribute horizontal centers" disabled={!canDistribute} onClick={() => distribute("horizontal-centers")} />
      <ContextIcon icon="layout-panel-justify" label="Equal horizontal gaps" disabled={!canDistribute} onClick={() => distribute("horizontal-gaps")} />
      <ContextIcon icon="split-vertical" label="Distribute vertical centers" disabled={!canDistribute} onClick={() => distribute("vertical-centers")} />
      <ContextIcon icon="three-bars" label="Equal vertical gaps" disabled={!canDistribute} onClick={() => distribute("vertical-gaps")} />
    </div>
  </div>;
}

function SlideRail({ collapsed, onToggleCollapse, deck, selectedId, peerColors, citations, select, mutate, preview, commit, resolveAsset }: { collapsed: boolean; onToggleCollapse(): void; deck: Deck; selectedId: string; peerColors: Map<string, string[]>; citations: readonly Citation[]; select(id: string): void; mutate(fn: (deck: Deck) => void): void; preview(fn: (deck: Deck) => void): void; commit(): void; resolveAsset(source: string, storage: MediaStorage): string }) {
  const [transitionSlideId, setTransitionSlideId] = useState<string>();
  const [drag, setDrag] = useState<{ id: string; from: number; dy: number; to: number }>();
  const listRef = useRef<HTMLDivElement>(null);
  const dragGesture = useRef<{ id: string; from: number; startY: number; pointerId: number; active: boolean } | undefined>(undefined);
  const suppressClick = useRef(false);
  const addSlide = (index?: number) => {
    const id = crypto.randomUUID();
    mutate((draft) => {
      const source = index === undefined
        ? draft.slides.find((item) => item.id === selectedId) ?? draft.slides.at(-1)
        : draft.slides[Math.max(0, index - 1)] ?? draft.slides[index];
      const slide = { id, title: `Slide ${draft.slides.length + 1}`, notes: "", hidden: false, bibliography: false, hidePageNumber: false, orientation: source?.orientation ?? "landscape" as const, advance: "click" as const, advanceDelayMs: 0, transition: { type: "none" as const, durationMs: 500, easing: "ease-in-out" }, timeline: [], animationGroups: [], morphStates: [], slots: {}, elements: [] };
      if (index === undefined) draft.slides.push(slide);
      else draft.slides.splice(index, 0, slide);
    });
    select(id);
  };
  const marker = drag ? (drag.to > drag.from ? drag.to + 1 : drag.to) : undefined;
  const entryMidpoints = (dy: number) => [...(listRef.current?.querySelectorAll<HTMLElement>(".rail-entry") ?? [])].map((entry) => {
    const rect = entry.getBoundingClientRect();
    const shift = entry.classList.contains("dragging") ? dy : 0;
    return rect.top - shift + rect.height / 2;
  });
  const beginDrag = (event: ReactPointerEvent<HTMLButtonElement>, index: number, id: string) => {
    if (event.button !== 0) return;
    suppressClick.current = false;
    dragGesture.current = { id, from: index, startY: event.clientY, pointerId: event.pointerId, active: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const gesture = dragGesture.current;
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const dy = event.clientY - gesture.startY;
    if (!gesture.active && Math.abs(dy) < 6) return;
    if (!gesture.active) select(gesture.id);
    gesture.active = true;
    const list = listRef.current;
    if (list) {
      const bounds = list.getBoundingClientRect();
      if (event.clientY < bounds.top + 28) list.scrollTop -= 14;
      else if (event.clientY > bounds.bottom - 28) list.scrollTop += 14;
    }
    setDrag({ id: gesture.id, from: gesture.from, dy, to: railDropIndex(entryMidpoints(dy), event.clientY, gesture.from) });
  };
  const finishDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const gesture = dragGesture.current;
    dragGesture.current = undefined;
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    if (!gesture.active) {
      setDrag(undefined);
      return;
    }
    suppressClick.current = true;
    const to = railDropIndex(entryMidpoints(event.clientY - gesture.startY), event.clientY, gesture.from);
    setDrag(undefined);
    if (to === gesture.from) return;
    mutate((draft) => {
      const from = draft.slides.findIndex((item) => item.id === gesture.id);
      if (from < 0 || from === to) return;
      const [item] = draft.slides.splice(from, 1);
      if (item) draft.slides.splice(to, 0, item);
    });
  };
  const [openAnimations, setOpenAnimations] = useState<Record<string, boolean>>({});
  const animatedIds = deck.slides.filter((slide) => slide.timeline.length > 0).map((slide) => slide.id);
  return <aside className={`slide-rail${collapsed ? " collapsed" : ""}`}>
    <div className="rail-header">
      <strong>Slides</strong>
      {animatedIds.length > 0 && <span className="rail-animation-toggles">
        <button type="button" className="text-button" onClick={() => setOpenAnimations(Object.fromEntries(animatedIds.map((id) => [id, true])))}>Expand all</button>
        <button type="button" className="text-button" onClick={() => setOpenAnimations({})}>Collapse all</button>
      </span>}
      <button type="button" className="icon-button panel-toggle" title={collapsed ? "Show slides" : "Collapse slides"} aria-label={collapsed ? "Show slides" : "Collapse slides"} aria-expanded={!collapsed} onClick={onToggleCollapse}>
        <span className={`codicon codicon-chevron-${collapsed ? "right" : "left"}`} />
      </button>
    </div>
    <div className="rail-scroll" ref={listRef}>
      {deck.slides.map((slide, index) => {
        const thumbPage = slideSize(deck.size, slide.orientation);
        const thumbScale = Math.min(192 / thumbPage.width, 108 / thumbPage.height);
        return <div key={slide.id} className={`rail-entry${drag?.id === slide.id ? " dragging" : ""}${marker === index ? " drop-before" : ""}${marker === deck.slides.length && index === deck.slides.length - 1 ? " drop-after" : ""}`} style={drag?.id === slide.id ? { transform: `translateY(${drag.dy}px)` } : undefined}>
        {index > 0 && <div className="transition-row"><button type="button" className="insert-slide" title="Insert blank slide here" aria-label="Insert blank slide here" onClick={() => addSlide(index)}><span className="codicon codicon-add" /></button><button className={`transition-gap ${transitionSlideId === slide.id ? "active" : ""} ${slide.transition.type !== "none" ? "has-transition" : ""}`} title="Edit incoming transition" onClick={() => setTransitionSlideId((current) => current === slide.id ? undefined : slide.id)}><span className="codicon codicon-arrow-swap" /> <span>{slide.transition.type === "none" ? "Add transition" : transitionLabel(slide.transition.type)}</span></button></div>}
        {index > 0 && transitionSlideId === slide.id && <TransitionEditor transition={slide.transition} update={(patch) => mutate((draft) => Object.assign(draft.slides[index]!.transition, patch))} preview={(patch) => preview((draft) => Object.assign(draft.slides[index]!.transition, patch))} commit={commit} applyAll={() => mutate((draft) => { const transition = { ...draft.slides[index]!.transition }; for (const item of draft.slides) item.transition = { ...transition }; })} close={() => setTransitionSlideId(undefined)} />}
        <button className={`thumbnail ${selectedId === slide.id ? "active" : ""}`} title="Drag up or down to reorder" onPointerDown={(event) => beginDrag(event, index, slide.id)} onPointerMove={moveDrag} onPointerUp={finishDrag} onPointerCancel={() => { dragGesture.current = undefined; setDrag(undefined); }} onClick={() => { if (suppressClick.current) { suppressClick.current = false; return; } select(slide.id); }}>
          <span className="slide-index">{index + 1}</span>
          <div className="thumb-clip" style={{ width: thumbPage.width * thumbScale, height: thumbPage.height * thumbScale }}><SlideView deck={deck} slide={slideAtMorphState(slide, 0)} citations={citations} scale={thumbScale} resolveAsset={resolveAsset} /></div>
          <span className="slide-title">{slide.title}{slide.hidden ? " (hidden)" : ""}</span>
          {(peerColors.get(slide.id) ?? []).length > 0 && <span className="live-dots">{(peerColors.get(slide.id) ?? []).map((color, dot) => <i key={`${color}-${dot}`} style={{ background: color }} />)}</span>}
        </button>
        {index > 0 && <div className="slide-chain">
          <label>Animations<select aria-label={`How slide ${index + 1} starts`} value={slide.advance} onChange={(event) => mutate((draft) => { draft.slides[index]!.advance = event.target.value as Slide["advance"]; })}><option value="click">On click</option><option value="afterPrevious">Chain after previous</option></select></label>
          {slide.advance === "afterPrevious" && <NumberField label="Delay ms" value={slide.advanceDelayMs} min={0} max={60000} onChange={(advanceDelayMs) => preview((draft) => { draft.slides[index]!.advanceDelayMs = advanceDelayMs; })} onCommit={commit} />}
        </div>}
        {slide.timeline.length > 0 && <div className="slide-animations">
          <button type="button" className="slide-animations-toggle" aria-expanded={Boolean(openAnimations[slide.id])} onClick={() => setOpenAnimations((current) => ({ ...current, [slide.id]: !current[slide.id] }))}>
            <span className={`codicon codicon-chevron-${openAnimations[slide.id] ? "down" : "right"}`} />
            {slide.timeline.length} animation{slide.timeline.length === 1 ? "" : "s"}
          </button>
          {openAnimations[slide.id] && <ol className="slide-chain-steps">{slide.timeline.map((step) => <li key={step.id}>{step.effect}{step.delayMs ? ` · ${step.delayMs} ms` : ""} · {step.trigger === "onClick" ? "click" : step.trigger === "withPrevious" ? "together" : "chained"}</li>)}</ol>}
        </div>}
        <div className="rail-actions">
          <IconButton icon="copy" label="Duplicate" onClick={() => { let copyId = ""; mutate((draft) => { const from = draft.slides.findIndex((item) => item.id === slide.id); if (from < 0) return; const copy = duplicateSlide(draft.slides[from]!); copyId = copy.id; draft.slides.splice(from + 1, 0, copy); }); if (copyId) select(copyId); }} />
          <IconButton icon={slide.hidden ? "eye-closed" : "eye"} label={slide.hidden ? "Show slide" : "Hide slide"} pressed={slide.hidden} onClick={() => mutate((draft) => { draft.slides[index]!.hidden = !draft.slides[index]!.hidden; })} />
          <IconButton icon="trash" label="Delete" disabled={deck.slides.length === 1} onClick={() => { const removedId = slide.id; const neighbor = slideAfterRemoval(deck.slides.map((item) => item.id), removedId); mutate((draft) => { const from = draft.slides.findIndex((item) => item.id === removedId); if (from >= 0) draft.slides.splice(from, 1); }); if (selectedId === removedId && neighbor) select(neighbor); }} />
        </div>
      </div>;
      })}
      <button className="add-slide-tile" onClick={() => addSlide()}><span className="codicon codicon-add" /><span>Add slide</span></button>
    </div>
  </aside>;
}

function MorphStateRail({ count, current, onSelect, onAdd, onRemove }: { count: number; current: number; onSelect(index: number): void; onAdd(): void; onRemove(index: number): void }) {
  return <div className="morph-state-rail" role="toolbar" aria-label="Morph states">
    {Array.from({ length: count }, (_, index) => <button key={index} type="button" className={current === index ? "active" : ""} title={`Show morph state ${index + 1}. Double-click to delete.`} aria-label={`Morph state ${index + 1}`} aria-pressed={current === index} onClick={() => onSelect(index)} onDoubleClick={() => { if (count > 1) onRemove(index); }}>{index + 1}</button>)}
    <button type="button" className="morph-state-add" title="Add morph state" aria-label="Add morph state" onClick={onAdd}>+</button>
  </div>;
}

function TransitionEditor({ transition, update, preview, commit, applyAll, close }: { transition: Transition; update(patch: Partial<Transition>): void; preview(patch: Partial<Transition>): void; commit(): void; applyAll(): void; close(): void }) {
  return <div className="transition-editor" onClick={(event) => event.stopPropagation()}>
    <header><strong>Incoming transition</strong><button className="icon-button" aria-label="Close transition editor" onClick={close}><span className="codicon codicon-close" /></button></header>
    <TransitionControls transition={transition} update={update} preview={preview} commit={commit} applyAll={applyAll} />
  </div>;
}

function TransitionControls({ transition, update, preview, commit, applyAll }: { transition: Transition; update(patch: Partial<Transition>): void; preview?(patch: Partial<Transition>): void; commit?(): void; applyAll?: () => void }) {
  const changeDuration = preview ?? update;
  return <div className="transition-controls">
    <div className="transition-options">{transitionTypes.map((type) => <button key={type} className={transition.type === type ? "active" : ""} title={transitionLabel(type)} onClick={() => update({ type })}><span className={`codicon codicon-${transitionIcon(type)}`} /><span>{transitionLabel(type)}</span></button>)}</div>
    <RangeField label="Duration" value={transition.durationMs} min={0} max={3000} step={100} suffix=" ms" onChange={(durationMs) => changeDuration({ durationMs })} onCommit={commit} />
    {applyAll && <button type="button" className="apply-transition" onClick={applyAll}>Apply to all slides</button>}
  </div>;
}

type MediaElement = Extract<SlideElement, { type: "image" | "video" }>;

function VectorHandles({ element, peers, zoom, preview, commit }: { element: Extract<SlideElement, { type: "vector" }>; peers: readonly SlideElement[]; zoom: number; preview(fn: (target: Extract<SlideElement, { type: "vector" }>) => void): void; commit(): void }) {
  const size = 14 / zoom;
  if (element.kind === "connector" && element.from && element.to) {
    const bend = connectorBendPoint(element.from, element.to, element.routing, element.bend);
    const dragEndpoint = (end: "from" | "to") => (event: ReactPointerEvent<HTMLButtonElement>) => {
      const initial = { ...(end === "from" ? element.from! : element.to!) };
      startPointerDrag(event, (deltaX, deltaY) => {
        const local = localPointerDelta(deltaX, deltaY, 0, zoom);
        const point = { x: initial.x + local.x, y: initial.y + local.y };
        const snapped = nearestAnchor(point, peers, element.id, 24 / zoom);
        preview((target) => { target[end] = snapped ?? { x: point.x, y: point.y, anchor: "center" }; });
      }, commit);
    };
    const dragBend = (event: ReactPointerEvent<HTMLButtonElement>) => {
      startPointerDrag(event, (deltaX, deltaY) => {
        const local = localPointerDelta(deltaX, deltaY, 0, zoom);
        const point = { x: bend.x + local.x, y: bend.y + local.y };
        preview((target) => {
          target.routing = target.routing === "elbow" ? "elbow" : "curve";
          target.bend = point;
        });
      }, commit);
    };
    return <div className="media-controls" style={{ inset: 0 }}>
      <button type="button" className="media-handle vector-anchor" title="Drag the start. It snaps onto another object." aria-label="Move arrow start" style={{ left: element.from.x, top: element.from.y, width: size, height: size }} onPointerDown={dragEndpoint("from")} />
      <button type="button" className="media-handle vector-bend" title="Drag to bend the arrow" aria-label="Bend arrow" style={{ left: bend.x, top: bend.y, width: size, height: size }} onPointerDown={dragBend} />
      <button type="button" className="media-handle vector-anchor" title="Drag the end. It snaps onto another object." aria-label="Move arrow end" style={{ left: element.to.x, top: element.to.y, width: size, height: size }} onPointerDown={dragEndpoint("to")} />
    </div>;
  }
  if (element.kind !== "path") return null;
  const handles = pathHandles(element.d);
  const dragHandle = (handle: PathHandle) => (event: ReactPointerEvent<HTMLButtonElement>) => {
    startPointerDrag(event, (deltaX, deltaY) => {
      const local = localPointerDelta(deltaX, deltaY, element.rotation, zoom);
      const x = clamp(handle.x + (local.x / Math.max(1, element.width)) * 100, -20, 120);
      const y = clamp(handle.y + (local.y / Math.max(1, element.height)) * 100, -20, 120);
      preview((target) => { target.d = movePathHandle(target.d, handle.segment, handle.field, x, y); });
    }, commit);
  };
  return <div className="media-controls" style={{ left: element.x, top: element.y, width: element.width, height: element.height, transform: `rotate(${element.rotation}deg)` }}>
    <svg className="vector-guides" viewBox="0 0 100 100" preserveAspectRatio="none">
      {handles.filter((handle) => handle.kind === "control").map((handle) => {
        const anchor = handles.find((item) => item.kind === "anchor" && item.segment === handle.linkSegment);
        if (!anchor) return null;
        return <line key={`${handle.segment}-${handle.field}`} x1={handle.x} y1={handle.y} x2={anchor.x} y2={anchor.y} stroke="#2563eb" strokeWidth={1} vectorEffect="non-scaling-stroke" />;
      })}
    </svg>
    {handles.map((handle) => <button key={`${handle.segment}-${handle.field}`} type="button" className={`media-handle ${handle.kind === "anchor" ? "vector-anchor" : "vector-bend"}`} title={handle.kind === "anchor" ? "Drag this point" : "Drag this curve handle"} aria-label={handle.kind === "anchor" ? "Move path point" : "Move curve handle"} style={{ left: `${handle.x}%`, top: `${handle.y}%`, width: size, height: size }} onPointerDown={dragHandle(handle)} />)}
  </div>;
}
function MediaControls({ element, cropping, zoom, preview, commit, finishCrop }: { element: MediaElement; cropping: boolean; zoom: number; preview(patch: Partial<MediaElement>): void; commit(): void; finishCrop(): void }) {
  const maxRadius = Math.max(1, Math.min(element.width, element.height) / 2);
  const radius = Math.min(maxRadius, element.borderRadius);
  const handleSize = 14 / zoom;
  const overlayStyle = { left: element.x, top: element.y, width: element.width, height: element.height, transform: `rotate(${element.rotation}deg)` };
  const radiusDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const initial = radius;
    startPointerDrag(event, (deltaX, deltaY) => {
      const local = localPointerDelta(deltaX, deltaY, element.rotation, zoom);
      preview({ borderRadius: clamp(initial + local.x, 0, maxRadius) });
    }, commit);
  };
  const fadeDrag = element.type === "image" ? (event: ReactPointerEvent<HTMLButtonElement>) => {
    const initial = element.edgeFade;
    startPointerDrag(event, (deltaX, deltaY) => {
      const local = localPointerDelta(deltaX, deltaY, element.rotation, zoom);
      preview({ edgeFade: clamp(initial - local.y, 0, Math.min(element.width, element.height) / 2) });
    }, commit);
  } : undefined;
  const shapeDrag = (edges: { left?: boolean; right?: boolean; top?: boolean; bottom?: boolean }) => (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (element.type !== "image") return;
    const initial: CropBox = { x: element.x, y: element.y, width: element.width, height: element.height, crop: { ...element.crop } };
    startPointerDrag(event, (deltaX, deltaY) => {
      const local = localPointerDelta(deltaX, deltaY, element.rotation, zoom);
      const next = cropBoxByEdges(initial, {
        left: edges.left ? local.x : 0,
        right: edges.right ? -local.x : 0,
        top: edges.top ? local.y : 0,
        bottom: edges.bottom ? -local.y : 0
      });
      preview({ ...next, aspectRatio: next.width / Math.max(1, next.height) });
    }, commit);
  };
  const panImage = element.type === "image" ? (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    const initial = { ...element.crop };
    startPointerDrag(event, (deltaX, deltaY) => {
      const local = localPointerDelta(deltaX, deltaY, element.rotation, zoom);
      preview({ crop: panCrop(initial, local.x, local.y, element.width, element.height) });
    }, commit);
  } : undefined;

  return <div className={`media-controls ${cropping ? "crop-active" : ""}`} style={overlayStyle}>
    {cropping && element.type === "image" && <div className="crop-surface" title="Drag the picture to reposition it, or drag an edge to crop." onPointerDown={panImage}>
      <button className="crop-done" style={{ fontSize: 12 / zoom, top: 8 / zoom, right: 8 / zoom, padding: `${4 / zoom}px ${8 / zoom}px` }} onPointerDown={(event) => event.stopPropagation()} onClick={finishCrop}>Done</button>
      <button className="crop-edge left" aria-label="Crop left edge" style={{ width: 10 / zoom, height: 28 / zoom }} onPointerDown={shapeDrag({ left: true })} />
      <button className="crop-edge right" aria-label="Crop right edge" style={{ width: 10 / zoom, height: 28 / zoom }} onPointerDown={shapeDrag({ right: true })} />
      <button className="crop-edge top" aria-label="Crop top edge" style={{ width: 28 / zoom, height: 10 / zoom }} onPointerDown={shapeDrag({ top: true })} />
      <button className="crop-edge bottom" aria-label="Crop bottom edge" style={{ width: 28 / zoom, height: 10 / zoom }} onPointerDown={shapeDrag({ bottom: true })} />
      <button className="crop-edge corner nw" aria-label="Crop top-left corner" style={{ width: 12 / zoom, height: 12 / zoom }} onPointerDown={shapeDrag({ left: true, top: true })} />
      <button className="crop-edge corner ne" aria-label="Crop top-right corner" style={{ width: 12 / zoom, height: 12 / zoom }} onPointerDown={shapeDrag({ right: true, top: true })} />
      <button className="crop-edge corner sw" aria-label="Crop bottom-left corner" style={{ width: 12 / zoom, height: 12 / zoom }} onPointerDown={shapeDrag({ left: true, bottom: true })} />
      <button className="crop-edge corner se" aria-label="Crop bottom-right corner" style={{ width: 12 / zoom, height: 12 / zoom }} onPointerDown={shapeDrag({ right: true, bottom: true })} />
    </div>}
    {!cropping && <>
      <button className="media-handle radius-handle" title="Drag to change corner radius" aria-label="Adjust corner radius" style={{ left: `${(radius / Math.max(1, element.width)) * 100}%`, width: handleSize, height: handleSize }} onPointerDown={radiusDrag} />
      {element.type === "image" && <button className="media-handle fade-handle" title="Drag inward to fade all edges" aria-label="Adjust edge fade" style={{ bottom: `${(element.edgeFade / Math.max(1, element.height)) * 100}%`, width: handleSize, height: handleSize }} onPointerDown={fadeDrag} />}
    </>}
  </div>;
}

function ManimInspector({ slideId, slideSize, element, mutate, preview, scheduleCommit, commit }: {
  slideId: string;
  slideSize: Deck["size"];
  element: Extract<SlideElement, { type: "manim" }>;
  mutate(fn: (deck: Deck) => void): void;
  preview(fn: (deck: Deck) => void): void;
  scheduleCommit(): void;
  commit(): void;
}) {
  const [scenes, setScenes] = useState<string[]>([]);
  const [contentFingerprint, setContentFingerprint] = useState<string>();
  const [rendering, setRendering] = useState(false);
  const [renderPercent, setRenderPercent] = useState<number | null>(null);
  useEffect(() => {
    const stopProgress = onManimProgress((detail) => {
      if (detail.elementId !== element.id) return;
      if (detail.status !== "progress") {
        setRendering(false);
        setRenderPercent(null);
        return;
      }
      setRendering(true);
      setRenderPercent(detail.percent);
    });
    const stopClear = onManimProgressClear(() => {
      setRendering(false);
      setRenderPercent(null);
    });
    return () => { stopProgress(); stopClear(); };
  }, [element.id]);
  const renderedFingerprint = manimRenderedFingerprints.get(element.id);
  const stale = Boolean(
    element.outputMedia
    && renderedFingerprint
    && contentFingerprint
    && renderedFingerprint !== manimRenderFingerprint(manimSettingsFingerprint(element), contentFingerprint)
  );
  const status = rendering
    ? "Rendering…"
    : !element.outputMedia
      ? "Not rendered yet"
      : stale
        ? "Render is out of date"
        : "Rendered";

  useEffect(() => {
    if (!element.script) {
      setScenes([]);
      setContentFingerprint(undefined);
      return;
    }
    const requestId = crypto.randomUUID();
    pendingManimScenes.set(requestId, (message) => {
      if (message.error) return void showError(message.error);
      setScenes(message.scenes ?? []);
      if (message.contentFingerprint) setContentFingerprint(message.contentFingerprint);
    });
    postMessage({ type: "listManimScenes", requestId, script: element.script });
    return () => { pendingManimScenes.delete(requestId); };
  }, [element.id, element.script]);

  const chooseScript = () => {
    const requestId = crypto.randomUUID();
    pendingManimScripts.set(requestId, (message) => {
      if (message.error) return void showError(message.error);
      if (!message.script) return;
      mutate((draft) => {
        const target = findElement(draft, slideId, element.id);
        if (target?.type !== "manim") return;
        target.script = message.script;
        if (!target.scene && message.scenes?.length === 1) target.scene = message.scenes[0];
      });
    });
    postMessage({ type: "selectManimScript", requestId, elementId: element.id });
  };

  const createScript = () => {
    const requestId = crypto.randomUUID();
    pendingManimCreates.set(requestId, (message) => {
      if (message.error) showError(message.error);
    });
    postMessage({ type: "createManimScript", requestId, elementId: element.id });
  };

  const renderScene = () => {
    const requestId = crypto.randomUUID();
    setRendering(true);
    pendingManimRenders.set(requestId, (message) => {
      setRendering(false);
      setRenderPercent(null);
      if (message.error && message.error !== "Manim render cancelled.") return void showError(message.error);
      if (message.ok && message.settingsFingerprint) manimRenderedFingerprints.set(element.id, message.settingsFingerprint);
    });
    postMessage({ type: "renderManim", requestId, elementId: element.id });
  };

  const updateManim = (fn: (target: Extract<SlideElement, { type: "manim" }>) => void, live = true) => {
    const apply = (draft: Deck) => {
      const target = findElement(draft, slideId, element.id);
      if (target?.type !== "manim") return;
      fn(target);
    };
    if (live) { preview(apply); scheduleCommit(); }
    else mutate(apply);
  };

  const canRender = Boolean(element.script?.trim() && element.scene?.trim());

  return <>
    <h4 className="property-heading">Manim</h4>
    <div className="media-source-card">
      <code title={element.script ?? ""}>{element.script ?? "No script selected"}</code>
      <div>
        <button type="button" onClick={chooseScript}>Choose…</button>
        <button type="button" onClick={createScript}>Create script…</button>
        {element.script && <button type="button" onClick={() => postMessage({ type: "openManimScript", script: element.script! })}>Open</button>}
      </div>
    </div>
    <label>Scene
      {scenes.length > 1
        ? <select value={element.scene ?? ""} onChange={(event) => updateManim((target) => { target.scene = event.target.value; }, false)}>
          <option value="">Select a scene…</option>
          {scenes.map((scene) => <option key={scene} value={scene}>{scene}</option>)}
        </select>
        : <input autoComplete="off" value={element.scene ?? ""} placeholder="SceneClass" onChange={(event) => updateManim((target) => { target.scene = event.target.value; })} onBlur={commit} />}
    </label>
    <label>Output<select value={element.output} onChange={(event) => updateManim((target) => { target.output = event.target.value as "image" | "video"; }, false)}>
      <option value="image">Still image</option>
      <option value="video">Video</option>
    </select></label>
    <label>Orientation<select value={element.orientation} onChange={(event) => {
      const orientation = event.target.value as ManimOrientation;
      updateManim((target) => {
        target.orientation = orientation;
        if (!target.lockAspectRatio) return;
        const aspectRatio = manimElementAspectRatio(orientation);
        target.aspectRatio = aspectRatio;
        const fitted = fitAspectBoxInSlide(target, aspectRatio, slideSize);
        target.x = fitted.x;
        target.y = fitted.y;
        target.width = fitted.width;
        target.height = fitted.height;
      }, false);
    }}>
      <option value="horizontal">Horizontal (16:9)</option>
      <option value="vertical">Vertical (9:16)</option>
    </select></label>
    <label>Quality<select value={element.quality} onChange={(event) => updateManim((target) => { target.quality = event.target.value as typeof element.quality; }, false)}>
      <option value="low">Low</option>
      <option value="medium">Medium</option>
      <option value="high">High</option>
      <option value="production">Production</option>
    </select></label>
    <CheckboxField label="Transparent background" checked={element.transparent} onChange={(transparent) => updateManim((target) => { target.transparent = transparent; }, false)} />
    {element.output === "video" && <>
      <label>Playback<select value={element.playback.mode} onChange={(event) => updateManim((target) => { target.playback.mode = event.target.value as "manual" | "autoplay"; }, false)}><option value="manual">Manual</option><option value="autoplay">Autoplay</option></select></label>
      <CheckboxField label="Muted" checked={element.playback.muted} onChange={(muted) => updateManim((target) => { target.playback.muted = muted; }, false)} />
      <CheckboxField label="Loop" checked={element.playback.loop} onChange={(loop) => updateManim((target) => { target.playback.loop = loop; }, false)} />
      <CheckboxField label="Controls" checked={element.playback.controls} onChange={(controls) => updateManim((target) => { target.playback.controls = controls; }, false)} />
    </>}
    {element.outputMedia && <div className="media-source-card"><span className="storage-badge embedded">embedded</span><code title={element.outputMedia.src}>{element.outputMedia.src}</code></div>}
    <p className="panel-help manim-status">{status}</p>
    <button className="edit-text-button" type="button" disabled={!canRender || rendering} onClick={renderScene}>{rendering ? "Rendering…" : "Render"}</button>
    {renderPercent !== null && <progress className="manim-progress" max={100} value={renderPercent} aria-label={`Manim render ${renderPercent}%`} />}
    <CheckboxField label="Keep original aspect ratio" checked={element.lockAspectRatio} onChange={(locked) => {
      if (!locked) return updateManim((target) => { target.lockAspectRatio = false; }, false);
      updateManim((target) => {
        target.lockAspectRatio = true;
        target.aspectRatio = manimElementAspectRatio(target.orientation);
      }, false);
    }} />
  </>;
}

function Inspector({ collapsed, onToggleCollapse, tab, setTab, deck, slide, element, layers, slotElement, designTarget, setDesignTarget, citations, cropping, batchShapeEdit, setBatchShapeEdit, assetUrl, mutate, preview, scheduleCommit, commit, selectElement, editText, editImage, editChart, relinkMedia, chooseBackgroundImage, chooseSlotImage }: {
  collapsed: boolean; onToggleCollapse(): void; tab: Tab; setTab(tab: Tab): void; deck: Deck; slide: Slide; element?: SlideElement; layers: SlideElement[]; slotElement?: SlideElement; designTarget?: { kind: "layout" | "component"; id: string }; setDesignTarget(target?: { kind: "layout" | "component"; id: string }): void; citations: readonly Citation[]; cropping: boolean; batchShapeEdit: boolean; setBatchShapeEdit(enabled: boolean): void; assetUrl(reference: string, storage: MediaStorage): string; mutate(fn: (deck: Deck) => void): void; preview(fn: (deck: Deck) => void): void; scheduleCommit(): void; commit(): void; selectElement(id?: string, additive?: boolean): void; editText(id: string): void; editImage(id: string): void; editChart(id: string): void; relinkMedia(kind: "image" | "video" | "audio", id: string): void; chooseBackgroundImage(): void; chooseSlotImage(id: string): void;
}) {
  const selectedIds = useDeckStore((state) => state.selectedElementIds);
  const morphIndex = useDeckStore((state) => state.morphStates[slide.id] ?? 0);
  const page = slideSize(deck.size, designTarget?.kind === "component" ? "landscape" : slide.orientation);
  const update = (patch: Partial<SlideElement>) => element && mutate((draft) => Object.assign(findElement(draft, slide.id, element.id)!, patch));
  const paintSelected = (fn: (target: SlideElement) => void, live = true) => {
    if (!element) return;
    const apply = (draft: Deck) => {
      const ids = selectedIds.length > 1 ? selectedIds : [element.id];
      for (const id of ids) {
        const target = findElement(draft, slide.id, id);
        if (target?.type === element.type) fn(target);
      }
    };
    if (live) { preview(apply); scheduleCommit(); } else mutate(apply);
  };
  const updateContinuous = (patch: Partial<SlideElement>) => {
    if (!element) return;
    preview((draft) => {
      Object.assign(findElement(draft, slide.id, element.id)!, patch);
      if (batchShapeEdit && element.type === "shape" && !("name" in patch)) syncNamedShapes(draft, slide.id, element.id);
    });
    scheduleCommit();
  };
  const updateGeometry = (patch: Partial<SlideElement>) => {
    if (!element) return;
    const rounded = { ...patch };
    if (rounded.x !== undefined) rounded.x = Math.round(rounded.x);
    if (rounded.y !== undefined) rounded.y = Math.round(rounded.y);
    if (rounded.width !== undefined) rounded.width = Math.max(0, Math.round(rounded.width));
    if (rounded.height !== undefined) rounded.height = Math.max(0, Math.round(rounded.height));
    if (rounded.rotation !== undefined) rounded.rotation = Math.round(rounded.rotation);
    patch = rounded;
    if (selectedIds.length < 2) {
      updateContinuous(patch);
      return;
    }
    preview((draft) => {
      const elements = hostElements(draft, slide.id);
      const primary = elements.find((item) => item.id === element.id);
      if (!primary) return;
      applySelectionGeometry(elements, selectedIds, primary, patch);
    });
    scheduleCommit();
  };
  const editShape = (fn: (target: Extract<SlideElement, { type: "shape" }>) => void, live = true) => {
    if (!element) return;
    const apply = (draft: Deck) => {
      const ids = selectedIds.length > 1 ? selectedIds : [element.id];
      for (const id of ids) {
        const target = findElement(draft, slide.id, id);
        if (target?.type !== "shape") continue;
        fn(target);
        if (batchShapeEdit) syncNamedShapes(draft, slide.id, target.id);
      }
    };
    if (live) { preview(apply); scheduleCommit(); }
    else mutate(apply);
  };
  const continuous = (fn: (draft: Deck) => void) => { preview(fn); scheduleCommit(); };
  return <aside className={`inspector${collapsed ? " collapsed" : ""}`}>
    <div className="inspector-header">
      <button type="button" className="icon-button panel-toggle" title={collapsed ? "Show properties" : "Collapse properties"} aria-label={collapsed ? "Show properties" : "Collapse properties"} aria-expanded={!collapsed} onClick={onToggleCollapse}>
        <span className={`codicon codicon-chevron-${collapsed ? "left" : "right"}`} />
      </button>
      <nav>{(["properties", "layers", "animations", ...(slide.bibliography ? ["bibliography"] as const : [])] as const).map((value) => <button className={tab === value ? "active" : ""} onClick={() => setTab(value)} key={value}>{value}</button>)}</nav>
    </div>
    <div className="inspector-body">
      {tab === "properties" && <>
        <h3>{selectedIds.length > 1 ? `${selectedIds.length} items` : element ? element.type : slotElement ? "Placeholder" : designTarget ? designTarget.kind : "Slide"}</h3>
        {element ? <>
          <label>Element name<input autoComplete="off" value={element.name ?? ""} placeholder={elementLabel(element)} onChange={(event) => updateContinuous({ name: event.target.value.trimStart() || undefined })} onBlur={commit} /></label>
          {designTarget?.kind === "layout" && element.placeholder && <>
            <label>Placeholder prompt<input value={element.placeholder.prompt} onChange={(event) => updateContinuous({ placeholder: { ...element.placeholder!, prompt: event.target.value } })} onBlur={commit} /></label>
            <button className="danger-quiet" onClick={() => mutate((draft) => { const layout = draft.layouts[designTarget.id]; if (layout) layout.elements = layout.elements.filter((item) => item.id !== element.id); })}>Delete placeholder</button>
          </>}
          <p className="panel-help">The same name on both slides morphs this object. A blank name, or the same name twice on one slide, does not morph.</p>
          <DuplicateFollowing deck={deck} slideId={slide.id} elementId={element.id} unavailable={Boolean(designTarget)} mutate={mutate} />
          <h4 className="property-heading">Geometry</h4>
          <div className="field-grid geometry-grid">
            <NumberField label="X" value={element.x} onChange={(x) => updateGeometry({ x })} onCommit={commit} />
            <NumberField label="Y" value={element.y} onChange={(y) => updateGeometry({ y })} onCommit={commit} />
            <NumberField label="W" value={element.width} min={0} onChange={(width) => updateGeometry(elementSizePatch(element, "width", width))} onCommit={commit} />
            <NumberField label="H" value={element.height} min={0} onChange={(height) => updateGeometry(elementSizePatch(element, "height", height))} onCommit={commit} />
            <NumberField label="Rotate" value={element.rotation} disabled={element.type === "group"} onChange={(rotation) => updateGeometry({ rotation })} onCommit={commit} />
            <NumberField label="Opacity" value={element.opacity} step={0.05} min={0} max={1} onChange={(opacity) => updateGeometry({ opacity })} onCommit={commit} />
          </div>
          <h4 className="property-heading">Appearance</h4>
          {element.type === "text" && <>
            <button className="edit-text-button" onClick={() => editText(element.id)}>Open advanced Markdown · LaTeX · Code editor…</button>
            <ColorField label="Text color" value={element.style.color} onChange={(color) => paintSelected((target) => { if (target.type === "text") target.style.color = color; })} onCommit={commit} />
            <NumberField label="Font size" value={element.style.fontSize} onChange={(fontSize) => paintSelected((target) => { if (target.type === "text") target.style.fontSize = fontSize; })} onCommit={commit} />
            <NumberField label="Vertical spacing" value={element.style.lineHeight} step={0.1} min={0.5} max={4} onChange={(lineHeight) => paintSelected((target) => { if (target.type === "text") target.style.lineHeight = lineHeight; })} onCommit={commit} />
            <FontFamilyPicker value={element.style.fontFamily} onChange={(fontFamily) => paintSelected((target) => { if (target.type === "text") target.style.fontFamily = fontFamily; }, false)} />
            <span className="inspector-control-label">Horizontal alignment</span><AlignmentButtons label="Horizontal alignment" value={element.style.textAlign} values={["left", "center", "right"]} onChange={(value) => paintSelected((target) => { if (target.type === "text") target.style.textAlign = value as "left" | "center" | "right"; }, false)} />
            <span className="inspector-control-label">Vertical alignment</span><AlignmentButtons label="Vertical alignment" value={element.style.verticalAlign} values={["top", "middle", "bottom"]} onChange={(value) => paintSelected((target) => { if (target.type === "text") target.style.verticalAlign = value as "top" | "middle" | "bottom"; }, false)} />
          </>}
          {element.type === "counter" && <>
            <NumberField label="Value" value={element.value} onChange={(value) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "counter") target.value = value; })} onCommit={commit} />
            <div className="field-grid"><NumberField label="From" value={element.from} onChange={(from) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "counter") target.from = from; })} onCommit={commit} /><NumberField label="To" value={element.to} onChange={(to) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "counter") target.to = to; })} onCommit={commit} /></div>
            <NumberField label="Step" value={element.step} onChange={(step) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "counter") target.step = step; })} onCommit={commit} />
            <label>Stages<input value={element.stages.join(", ")} onChange={(event) => preview((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "counter") target.stages = event.target.value.split(",").map((item) => Number(item.trim())).filter((item) => Number.isFinite(item)); })} onBlur={commit} /></label>
            <NumberField label="Decimals" value={element.decimals} min={0} max={6} onChange={(decimals) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "counter") target.decimals = Math.max(0, Math.min(6, Math.round(decimals))); })} onCommit={commit} />
            <label>Prefix<input value={element.prefix} onChange={(event) => preview((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "counter") target.prefix = event.target.value; })} onBlur={commit} /></label>
            <label>Suffix<input value={element.suffix} onChange={(event) => preview((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "counter") target.suffix = event.target.value; })} onBlur={commit} /></label>
            <span className="inspector-control-label">Digit alignment</span><AlignmentButtons label="Digit alignment" value={element.padAlign} values={["left", "center", "right"]} onChange={(value) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "counter") target.padAlign = value as "left" | "center" | "right"; })} />
            <NumberField label="Characters" value={element.padWidth} min={0} max={12} onChange={(padWidth) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "counter") target.padWidth = Math.max(0, Math.min(12, Math.round(padWidth))); })} onCommit={commit} />
            <CheckboxField label="Zero pad" checked={element.padZero} onChange={(padZero) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "counter") target.padZero = padZero; })} />
            <label>Curve<select value={element.curve} onChange={(event) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "counter") target.curve = event.target.value as typeof element.curve; })}><option value="linear">Linear</option><option value="ease-in">Slow then fast</option><option value="ease-out">Fast then slow</option></select></label>
            <label>Motion<select value={element.motion} onChange={(event) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "counter") target.motion = event.target.value as typeof element.motion; })}><option value="none">None</option><option value="pulse">Grow then shrink</option><option value="slide">Slide digits</option></select></label>
            <CheckboxField label="Bind to morph states" checked={element.bindMorph} onChange={(bindMorph) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "counter") target.bindMorph = bindMorph; })} />
            <ColorField label="Text color" value={element.style.color} onChange={(color) => paintSelected((target) => { if (target.type === "counter") target.style.color = color; })} onCommit={commit} />
            <NumberField label="Font size" value={element.style.fontSize} onChange={(fontSize) => paintSelected((target) => { if (target.type === "counter") target.style.fontSize = fontSize; })} onCommit={commit} />
          </>}
          {element.type === "shape" && <>
            <h4 className="property-heading">Batch edit</h4>
            <CheckboxField label="Same name on other slides" checked={batchShapeEdit} onChange={setBatchShapeEdit} />
            <p className="panel-help">{element.name?.trim() ? "Color, size, and position copy to every other slide’s shape with this name." : "Give this shape an element name first. Only shapes with that same name are updated."}</p>
            <ColorField label="Fill" value={element.fill} allowTransparent onChange={(fill) => editShape((target) => { target.fill = fill; })} onCommit={commit} />
            <NumberField label="Border width" value={element.strokeWidth} onChange={(strokeWidth) => editShape((target) => { target.strokeWidth = Math.max(0, strokeWidth); })} onCommit={commit} />
            <ColorField label="Border color" value={element.stroke} allowTransparent onChange={(stroke) => editShape((target) => { target.stroke = stroke; })} onCommit={commit} />
            <CheckboxField label="Shadow" checked={element.shadow.enabled} onChange={(enabled) => editShape((target) => { target.shadow.enabled = enabled; }, false)} />
            {element.shadow.enabled && <>
              <ColorField label="Shadow color" value={element.shadow.color} allowTransparent onChange={(color) => editShape((target) => { target.shadow.color = color; })} onCommit={commit} />
              <div className="field-grid"><NumberField label="Shadow X" value={element.shadow.offsetX} onChange={(offsetX) => editShape((target) => { target.shadow.offsetX = offsetX; })} onCommit={commit} /><NumberField label="Shadow Y" value={element.shadow.offsetY} onChange={(offsetY) => editShape((target) => { target.shadow.offsetY = offsetY; })} onCommit={commit} /></div>
              <RangeField label="Shadow blur" value={element.shadow.blur} min={0} max={160} onChange={(blur) => editShape((target) => { target.shadow.blur = blur; })} onCommit={commit} />
            </>}
          </>}
          {element.type === "manim" && <ManimInspector slideId={slide.id} slideSize={page} element={element} mutate={mutate} preview={preview} scheduleCommit={scheduleCommit} commit={commit} />}
          {element.type === "table" && <>
            <div className="table-size-actions">
              <button onClick={() => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "table") resizeTable(target, target.rows + 1, target.columns); })}><span className="codicon codicon-add" /> Row</button>
              <button disabled={element.rows <= 1} onClick={() => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "table") resizeTable(target, target.rows - 1, target.columns); })}><span className="codicon codicon-remove" /> Row</button>
              <button onClick={() => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "table") resizeTable(target, target.rows, target.columns + 1); })}><span className="codicon codicon-add" /> Column</button>
              <button disabled={element.columns <= 1} onClick={() => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "table") resizeTable(target, target.rows, target.columns - 1); })}><span className="codicon codicon-remove" /> Column</button>
            </div>
            <CheckboxField label="Header row" checked={element.headerRow} onChange={(headerRow) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "table") target.headerRow = headerRow; })} />
            <div className="table-cell-editor" style={{ gridTemplateColumns: `repeat(${element.columns}, minmax(86px, 1fr))` }}>
              {Array.from({ length: element.rows }, (_, row) => Array.from({ length: element.columns }, (_, column) => <textarea className={row === 0 && element.headerRow ? "header-cell" : ""} key={`${row}-${column}`} aria-label={`Row ${row + 1}, column ${column + 1}`} value={element.cells[row]?.[column] ?? ""} onKeyDown={(event) => applyTextTab(event, element.cells[row]?.[column] ?? "", (text) => { preview((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type !== "table") return; target.cells = normalizedTableCells(target); target.cells[row]![column] = text; }); scheduleCommit(); })} onChange={(event) => { preview((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type !== "table") return; target.cells = normalizedTableCells(target); target.cells[row]![column] = event.target.value; }); scheduleCommit(); }} onBlur={commit} />))}
            </div>
            <NumberField label="Font size" value={element.style.fontSize} onChange={(fontSize) => paintSelected((target) => { if (target.type === "table") target.style.fontSize = Math.max(0, fontSize); })} onCommit={commit} />
            <FontFamilyPicker value={element.style.fontFamily} onChange={(fontFamily) => paintSelected((target) => { if (target.type === "table") target.style.fontFamily = fontFamily; }, false)} />
            <ColorField label="Text color" value={element.style.color} onChange={(color) => paintSelected((target) => { if (target.type === "table") target.style.color = color; })} onCommit={commit} />
            <ColorField label="Header fill" value={element.style.headerFill} allowTransparent onChange={(headerFill) => paintSelected((target) => { if (target.type === "table") target.style.headerFill = headerFill; })} onCommit={commit} />
            <ColorField label="Cell fill" value={element.style.cellFill} allowTransparent onChange={(cellFill) => paintSelected((target) => { if (target.type === "table") target.style.cellFill = cellFill; })} onCommit={commit} />
            <NumberField label="Border width" value={element.style.borderWidth} onChange={(borderWidth) => paintSelected((target) => { if (target.type === "table") target.style.borderWidth = Math.max(0, borderWidth); })} onCommit={commit} />
            <ColorField label="Border color" value={element.style.borderColor} allowTransparent onChange={(borderColor) => paintSelected((target) => { if (target.type === "table") target.style.borderColor = borderColor; })} onCommit={commit} />
            <span className="inspector-control-label">Horizontal alignment</span><AlignmentButtons label="Horizontal alignment" value={element.style.textAlign} values={["left", "center", "right"]} onChange={(value) => paintSelected((target) => { if (target.type === "table") target.style.textAlign = value as "left" | "center" | "right"; }, false)} />
            <span className="inspector-control-label">Vertical alignment</span><AlignmentButtons label="Vertical alignment" value={element.style.verticalAlign} values={["top", "middle", "bottom"]} onChange={(value) => paintSelected((target) => { if (target.type === "table") target.style.verticalAlign = value as "top" | "middle" | "bottom"; }, false)} />
          </>}
          {(element.type === "image" || element.type === "video") && <>
            <div className="media-source-card"><span className={`storage-badge ${element.storage}`}>{element.storage}</span><code title={element.src}>{element.src}</code><div><button onClick={() => relinkMedia(element.type, element.id)}>Choose linked file…</button>{element.storage === "linked" && <button onClick={() => useDeckStore.getState().postDeferred({ version: 2, type: "embedMedia", elementIds: [element.id] })}>Embed in .assets</button>}</div></div>
            <CheckboxField label="Keep original aspect ratio" checked={element.lockAspectRatio} onChange={(locked) => {
              if (!locked) {
                mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "image" || target?.type === "video") target.lockAspectRatio = false; });
                return;
              }
              mutate((draft) => {
                const target = findElement(draft, slide.id, element.id);
                if (target?.type !== "image" && target?.type !== "video") return;
                target.lockAspectRatio = true;
                target.aspectRatio = target.width / Math.max(1, target.height);
              });
            }} />
            <p className="panel-help">Locks the current frame ratio. Cropping updates that ratio; normal resize keeps it.</p>
            <RangeField label="Corner radius" value={element.borderRadius} min={0} max={Math.max(1, Math.round(Math.min(element.width, element.height) / 2))} onChange={(borderRadius) => paintSelected((target) => { if (target.type === "image" || target.type === "video") target.borderRadius = borderRadius; })} onCommit={commit} />
            <p className="panel-help">Drag the yellow point on the top edge to round corners.</p>
          </>}
          {element.type === "image" && <>
            <RangeField label="Border width" value={element.border.width} min={0} max={40} onChange={(width) => paintSelected((target) => { if (target.type === "image") target.border.width = width; })} onCommit={commit} />
            <ColorField label="Border color" value={element.border.color} allowTransparent onChange={(color) => paintSelected((target) => { if (target.type === "image") target.border.color = color; })} onCommit={commit} />
            <RangeField label="Edge fade" value={element.edgeFade} min={0} max={Math.max(1, Math.round(Math.min(element.width, element.height) / 2))} onChange={(edgeFade) => paintSelected((target) => { if (target.type === "image") target.edgeFade = edgeFade; })} onCommit={commit} />
            <p className="panel-help">Drag the blue point upward from the bottom edge to fade all four sides.</p>
            <button className={`edit-text-button ${cropping ? "active" : ""}`} onClick={() => editImage(element.id)}>{cropping ? "Done cropping" : "Crop edges"}</button>
            <label>Alt text<textarea value={element.alt ?? ""} onChange={(event) => updateContinuous({ alt: event.target.value })} onBlur={commit} /></label>
          </>}
          {element.type === "html" && <>
            <label>HTML<textarea value={element.html} onChange={(event) => preview((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "html") target.html = event.target.value; })} onBlur={commit} /></label>
            <p className="panel-help">The editor shows a still preview of the embed. Present runs it in a sandboxed frame. Script cannot reach the editor, the parent page, or the network.</p>
          </>}
          {element.type === "audio" && <>
            <div className="media-source-card"><span className={`storage-badge ${element.storage}`}>{element.storage}</span><code title={element.src}>{element.src}</code><div><button onClick={() => relinkMedia("audio", element.id)}>Choose linked file…</button>{element.storage === "linked" && <button onClick={() => useDeckStore.getState().postDeferred({ version: 2, type: "embedMedia", elementIds: [element.id] })}>Embed in .assets</button>}</div></div>
            <label>Playback<select value={element.playback.mode} onChange={(event) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "audio") target.playback.mode = event.target.value as "manual" | "autoplay"; })}><option value="manual">Manual</option><option value="autoplay">Autoplay</option></select></label>
            <CheckboxField label="Muted" checked={element.playback.muted} onChange={(muted) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "audio") target.playback.muted = muted; })} />
            <CheckboxField label="Loop" checked={element.playback.loop} onChange={(loop) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "audio") target.playback.loop = loop; })} />
            <CheckboxField label="Controls" checked={element.playback.controls} onChange={(controls) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "audio") target.playback.controls = controls; })} />
            <label>Display<select value={element.playback.display ?? "controls"} onChange={(event) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "audio") target.playback.display = event.target.value as "controls" | "icon" | "hidden"; })}><option value="controls">Player</option><option value="icon">Icon</option><option value="hidden">Hidden</option></select></label>
            {slide.morphStates.length > 0 && <CheckboxField label="Play on this morph state" checked={Boolean(slide.morphStates[morphIndex]?.poses[element.id]?.audioPlay)} onChange={(audioPlay) => mutate((draft) => { const targetSlide = draft.slides.find((item) => item.id === slide.id); if (!targetSlide) return; ensureMorphStates(targetSlide); const pose = targetSlide.morphStates[morphIndex]?.poses[element.id]; if (pose) pose.audioPlay = audioPlay; })} />}
          </>}
          {element.type === "video" && <>
            <label>Playback<select value={element.playback.mode} onChange={(event) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "video") target.playback.mode = event.target.value as "manual" | "autoplay"; })}><option value="manual">Manual</option><option value="autoplay">Autoplay</option></select></label>
            <CheckboxField label="Muted" checked={element.playback.muted} onChange={(muted) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "video") target.playback.muted = muted; })} />
            <CheckboxField label="Loop" checked={element.playback.loop} onChange={(loop) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "video") target.playback.loop = loop; })} />
            <CheckboxField label="Controls" checked={element.playback.controls} onChange={(controls) => mutate((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "video") target.playback.controls = controls; })} />
          </>}
          {element.type === "vector" && <VectorFields element={element} peers={layers} slideId={slide.id} selectedIds={selectedIds} mutate={mutate} preview={preview} scheduleCommit={scheduleCommit} commit={commit} />}
          {element.type === "chart" && <ChartFields element={element} peers={layers} slideId={slide.id} selectedIds={selectedIds} mutate={mutate} preview={preview} scheduleCommit={scheduleCommit} commit={commit} onEdit={() => editChart(element.id)} />}
          {element.type === "mermaid" && <>
            <label>Mermaid<textarea value={element.source} onKeyDown={(event) => { if (event.key !== "Tab") return; event.preventDefault(); const input = event.currentTarget; const start = input.selectionStart; const end = input.selectionEnd; const next = `${element.source.slice(0, start)}  ${element.source.slice(end)}`; preview((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "mermaid") target.source = next; }); scheduleCommit(); requestAnimationFrame(() => input.setSelectionRange(start + 2, start + 2)); }} onChange={(event) => { preview((draft) => { const target = findElement(draft, slide.id, element.id); if (target?.type === "mermaid") target.source = event.target.value; }); scheduleCommit(); }} onBlur={commit} /></label>
            <p className="panel-help">Mindmaps and other indented diagrams need two spaces per level. Tab inserts those spaces. Colors follow the deck theme unless you set them here. A Mermaid init block in the source can also set a theme.</p>
            <ColorField label="Background" value={element.background ?? deck.theme.background} onChange={(background) => paintSelected((target) => { if (target.type === "mermaid") target.background = background; })} onCommit={commit} />
            <ColorField label="Foreground" value={element.foreground ?? deck.theme.foreground} onChange={(foreground) => paintSelected((target) => { if (target.type === "mermaid") target.foreground = foreground; })} onCommit={commit} />
            <ColorField label="Accent" value={element.accent ?? deck.theme.accent} onChange={(accent) => paintSelected((target) => { if (target.type === "mermaid") target.accent = accent; })} onCommit={commit} />
          </>}
          {element.type === "group" && <p className="panel-help">A group moves and scales every nested member, including groups inside it. The frame stays axis-aligned.</p>}
          {element.type === "component" && <>
            <p className="panel-help">{deck.components[element.componentId]?.name ?? "Missing component"}. Editing the component updates every instance.</p>
            <button className="edit-text-button" onClick={() => setDesignTarget({ kind: "component", id: element.componentId })}>Edit component</button>
            <button className="edit-text-button" onClick={() => mutate((draft) => detachComponent(draft, slide.id, element.id))}>Detach into objects</button>
          </>}
          {element.parentId && <button className="edit-text-button" onClick={() => selectElement(element.parentId)}>Select parent group</button>}
        </> : slotElement ? <SlotFields slide={slide} element={slotElement} mutate={mutate} preview={preview} scheduleCommit={scheduleCommit} commit={commit} chooseSlotImage={chooseSlotImage} /> : designTarget ? <DesignFields deck={deck} target={designTarget} mutate={mutate} preview={preview} scheduleCommit={scheduleCommit} commit={commit} finish={() => setDesignTarget(undefined)} /> : <>
          <label>Slide title<input value={slide.title} onChange={(event) => { preview((draft) => { draft.slides.find((item) => item.id === slide.id)!.title = event.target.value; }); scheduleCommit(); }} onBlur={commit} /></label>
          <span className="inspector-control-label">Format</span>
          <div className="segmented-control format-choice" role="group" aria-label="Slide format">
            <button type="button" aria-pressed={slide.orientation !== "portrait"} onClick={() => mutate((draft) => { const target = draft.slides.find((item) => item.id === slide.id); if (target) target.orientation = "landscape"; })}>Landscape</button>
            <button type="button" aria-pressed={slide.orientation === "portrait"} onClick={() => mutate((draft) => { const target = draft.slides.find((item) => item.id === slide.id); if (target) target.orientation = "portrait"; })}>Portrait</button>
          </div>
          <p className="panel-help">Portrait swaps this page's width and height. Objects keep their coordinates. Header, footer, and page numbers stay on the same edges.</p>
          <ColorField label="Background" value={slide.background ?? deck.theme.background} onChange={(background) => continuous((draft) => { draft.slides.find((item) => item.id === slide.id)!.background = background; })} onCommit={commit} />
          <h4 className="property-heading">Background image</h4>
          {slide.backgroundImage ? <div className="media-source-card"><span className={`storage-badge ${slide.backgroundImage.storage}`}>{slide.backgroundImage.storage}</span><code title={slide.backgroundImage.src}>{slide.backgroundImage.src}</code><div><button onClick={chooseBackgroundImage}>Replace image…</button><button className="danger-quiet" onClick={() => mutate((draft) => { delete draft.slides.find((item) => item.id === slide.id)!.backgroundImage; })}>Remove</button></div></div> : <button className="edit-text-button" onClick={chooseBackgroundImage}><span className="codicon codicon-file-media" /> Choose background image…</button>}
          <LayoutFields deck={deck} slide={slide} mutate={mutate} setDesignTarget={setDesignTarget} />
          <CollapsibleOptions title="Header">
            <ChromeTextFields item={deck.header} onChange={(patch) => continuous((draft) => Object.assign(draft.header, patch))} onCommit={commit} />
          </CollapsibleOptions>
          <CollapsibleOptions title="Footer">
            <ChromeTextFields item={deck.footer} onChange={(patch) => continuous((draft) => Object.assign(draft.footer, patch))} onCommit={commit} />
          </CollapsibleOptions>
          <CollapsibleOptions title="Pagination">
          <CheckboxField label="Show page number" checked={deck.pageNumbers.enabled} onChange={(enabled) => mutate((draft) => { draft.pageNumbers.enabled = enabled; })} />
          <CheckboxField label="Hide pagination on this slide" checked={slide.hidePageNumber} onChange={(hidePageNumber) => mutate((draft) => { const target = draft.slides.find((item) => item.id === slide.id); if (target) target.hidePageNumber = hidePageNumber; })} />
          <label>Format<input value={deck.pageNumbers.format} onChange={(event) => { preview((draft) => { draft.pageNumbers.format = event.target.value; }); scheduleCommit(); }} onBlur={commit} /></label>
          <p className="panel-help">Use {"{n}"} for the slide number and {"{total}"} for the number of visible slides. For example, {"{n}/{total}"}.</p>
          <ColorField label="Number color" value={deck.pageNumbers.color} onChange={(color) => continuous((draft) => { draft.pageNumbers.color = color; })} onCommit={commit} />
          <NumberField label="Number size" value={deck.pageNumbers.fontSize} onChange={(fontSize) => continuous((draft) => { draft.pageNumbers.fontSize = fontSize; })} onCommit={commit} />
          <span className="inspector-control-label">Number alignment</span><AlignmentButtons label="Number alignment" value={deck.pageNumbers.align} values={["left", "center", "right"]} onChange={(value) => mutate((draft) => { draft.pageNumbers.align = value as "left" | "center" | "right"; })} />
          <div className="field-grid geometry-grid">
            <NumberField label="X" value={deck.pageNumbers.x} onChange={(x) => continuous((draft) => { draft.pageNumbers.x = x; })} onCommit={commit} />
            <NumberField label="Y" value={deck.pageNumbers.y} onChange={(y) => continuous((draft) => { draft.pageNumbers.y = y; })} onCommit={commit} />
            <NumberField label="W" value={deck.pageNumbers.width} min={0} onChange={(width) => continuous((draft) => { draft.pageNumbers.width = width; })} onCommit={commit} />
            <NumberField label="H" value={deck.pageNumbers.height} min={0} onChange={(height) => continuous((draft) => { draft.pageNumbers.height = height; })} onCommit={commit} />
          </div>
          <CheckboxField label="Progress bar" checked={deck.pageNumbers.progress.enabled} onChange={(enabled) => mutate((draft) => { draft.pageNumbers.progress.enabled = enabled; })} />
          {deck.pageNumbers.progress.enabled && <>
            <ColorField label="Progress color" value={deck.pageNumbers.progress.color} onChange={(color) => continuous((draft) => { draft.pageNumbers.progress.color = color; })} onCommit={commit} />
            <NumberField label="Thickness" value={deck.pageNumbers.progress.thickness} min={0} onChange={(thickness) => continuous((draft) => { draft.pageNumbers.progress.thickness = thickness; })} onCommit={commit} />
            <div className="field-grid geometry-grid">
              <NumberField label="X" value={deck.pageNumbers.progress.x} onChange={(x) => continuous((draft) => { draft.pageNumbers.progress.x = x; })} onCommit={commit} />
              <NumberField label="Y" value={deck.pageNumbers.progress.y} onChange={(y) => continuous((draft) => { draft.pageNumbers.progress.y = y; })} onCommit={commit} />
              <NumberField label="W" value={deck.pageNumbers.progress.width} min={0} onChange={(width) => continuous((draft) => { draft.pageNumbers.progress.width = width; })} onCommit={commit} />
            </div>
          </>}
          </CollapsibleOptions>
          <h4 className="property-heading">Bibliography</h4>
          <CheckboxField label="Bibliography slide" checked={slide.bibliography} onChange={(bibliography) => { mutate((draft) => { const target = draft.slides.find((item) => item.id === slide.id); if (target) target.bibliography = bibliography; }); if (bibliography) setTab("bibliography"); }} />
          <p className="panel-help">A tagged slide lists the reference file. Cite a work from any text with [@citation-key].</p>
          <h4 className="property-heading">Transition</h4>
          <TransitionControls transition={slide.transition} update={(patch) => mutate((draft) => Object.assign(draft.slides.find((item) => item.id === slide.id)!.transition, patch))} preview={(patch) => preview((draft) => { const target = draft.slides.find((item) => item.id === slide.id); if (target) Object.assign(target.transition, patch); })} commit={commit} applyAll={() => mutate((draft) => { const source = draft.slides.find((item) => item.id === slide.id); if (!source) return; const transition = { ...source.transition }; for (const item of draft.slides) item.transition = { ...transition }; })} />
        </>}
      </>}
      {tab === "layers" && <><h3>Layers</h3><p className="panel-help">Shift-click to add items to the selection for align and distribute. Indent shows nested groups.</p>{[...layers].sort((a, b) => b.z - a.z).map((item) => <div className={`layer-row ${selectedIds.includes(item.id) ? "active" : ""}`} key={item.id} style={{ paddingLeft: 8 + groupDepth(layers, item.id) * 12 }} onClick={(event) => selectElement(item.id, event.shiftKey)}><span>{item.name ?? `${item.type} ${item.id.slice(0, 4)}`}</span><button title={item.locked ? "Unlock" : "Lock"} aria-label={item.locked ? "Unlock" : "Lock"} onClick={(event) => { event.stopPropagation(); mutate((draft) => { const target = findElement(draft, slide.id, item.id); if (target) target.locked = !target.locked; }); }}><span className={`codicon codicon-${item.locked ? "lock" : "unlock"}`} /></button><button title={item.hidden ? "Show" : "Hide"} aria-label={item.hidden ? "Show" : "Hide"} onClick={(event) => { event.stopPropagation(); mutate((draft) => { const target = findElement(draft, slide.id, item.id); if (target) target.hidden = !target.hidden; }); }}><span className={`codicon codicon-${item.hidden ? "eye-closed" : "eye"}`} /></button><button title="Bring forward" aria-label="Bring forward" onClick={(event) => { event.stopPropagation(); mutate((draft) => { const target = findElement(draft, slide.id, item.id); if (target) target.z += 1; }); }}><span className="codicon codicon-arrow-up" /></button><button title="Send backward" aria-label="Send backward" onClick={(event) => { event.stopPropagation(); mutate((draft) => { const target = findElement(draft, slide.id, item.id); if (target) target.z -= 1; }); }}><span className="codicon codicon-arrow-down" /></button></div>)}</>}
      {tab === "bibliography" && slide.bibliography && <BibliographyFields deck={deck} citations={citations} mutate={mutate} preview={preview} scheduleCommit={scheduleCommit} commit={commit} />}
      {tab === "animations" && <><h3>Animation timeline</h3>{designTarget ? <p className="panel-help">Animations stay with the slide. Finish editing this {designTarget.kind} to change them.</p> : <AnimationBoard slide={slide} selectedId={element?.id} selectElement={selectElement} mutate={(fn) => mutate((draft) => { const target = draft.slides.find((item) => item.id === slide.id); if (target) fn(target); })} preview={(fn) => preview((draft) => { const target = draft.slides.find((item) => item.id === slide.id); if (target) fn(target); })} commit={commit} />}</>}
    </div>
  </aside>;
}

function CollapsibleOptions({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <section className="collapsible-options">
    <button type="button" className="property-heading collapsible-heading" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      <span className="collapse-arrow" aria-hidden="true">{open ? "⌵" : ">"}</span>
      {title}
    </button>
    {open && children}
  </section>;
}

function ChromeTextFields({ item, onChange, onCommit }: { item: Deck["header"]; onChange(patch: Partial<Deck["header"]>): void; onCommit(): void }) {
  return <>
    <CheckboxField label="Show" checked={item.enabled} onChange={(enabled) => onChange({ enabled })} />
    <label>Text<input value={item.text} onChange={(event) => onChange({ text: event.target.value })} onBlur={onCommit} /></label>
    <ColorField label="Color" value={item.color} onChange={(color) => onChange({ color })} onCommit={onCommit} />
    <NumberField label="Font size" value={item.fontSize} onChange={(fontSize) => onChange({ fontSize })} onCommit={onCommit} />
    <span className="inspector-control-label">Alignment</span><AlignmentButtons label="Alignment" value={item.align} values={["left", "center", "right"]} onChange={(value) => onChange({ align: value as Deck["header"]["align"] })} />
    <div className="field-grid geometry-grid">
      <NumberField label="X" value={item.x} onChange={(x) => onChange({ x })} onCommit={onCommit} />
      <NumberField label="Y" value={item.y} onChange={(y) => onChange({ y })} onCommit={onCommit} />
      <NumberField label="W" value={item.width} min={0} onChange={(width) => onChange({ width })} onCommit={onCommit} />
      <NumberField label="H" value={item.height} min={0} onChange={(height) => onChange({ height })} onCommit={onCommit} />
    </div>
  </>;
}

function DuplicateFollowing({ deck, slideId, elementId, unavailable = false, mutate }: { deck: Deck; slideId: string; elementId: string; unavailable?: boolean; mutate(fn: (deck: Deck) => void): void }) {
  const [custom, setCustom] = useState("");
  const last = deck.slides.findIndex((item) => item.id === slideId) >= deck.slides.length - 1;
  const off = unavailable || last;
  const copy = (every?: number, limit?: number) => { if (unavailable) return; mutate((draft) => duplicateElementOntoFollowingSlides(draft, slideId, elementId, every, limit)); };
  const reason = unavailable ? "Finish editing the layout or component before duplicating onto slides" : undefined;
  return <div className="duplicate-split">
    <button type="button" className="edit-text-button" disabled={off} title={reason ?? "Duplicate on all following slides"} onClick={() => copy()}><span className="duplicate-rest">Duplicate on following slides</span><span className="duplicate-hover">All following slides</span></button>
    <button type="button" className="edit-text-button duplicate-once" disabled={off} title={reason ?? "Duplicate on the next slide only"} onClick={() => copy(1, 1)}>Next slide</button>
    <button type="button" className="edit-text-button duplicate-next" disabled={off} title={reason ?? "Duplicate on every 2nd following slide"} onClick={() => copy(2)}>Every 2 slides</button>
    <input className="duplicate-custom" aria-label="Duplicate every n following slides" placeholder="Every n" disabled={off} value={custom} onChange={(event) => setCustom(event.target.value)} onKeyDown={(event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      const every = Number(custom.trim());
      if (!Number.isInteger(every) || every < 1) return;
      copy(every);
      setCustom("");
    }} />
  </div>;
}

function assignChromeBox(deck: Deck, kind: ChromeKind, box: ChromeBox): void {
  if (kind === "header") Object.assign(deck.header, box);
  else if (kind === "footer") Object.assign(deck.footer, box);
  else if (kind === "bibliography") Object.assign(deck.bibliography.titleBox, box);
  else Object.assign(deck.bibliography.listBox, box);
}

function BibliographyFields({ deck, citations, mutate, preview, scheduleCommit, commit }: { deck: Deck; citations: readonly Citation[]; mutate(fn: (deck: Deck) => void): void; preview(fn: (deck: Deck) => void): void; scheduleCommit(): void; commit(): void }) {
  const bibliographyText = [deck.bibliography.title || "Bibliography", bibliographyBody(citations, deck.bibliography.format, deck.bibliography.indent, Boolean(deck.bibliography.file.trim() || deck.bibliography.source.trim()))].join("\n");
  const choose = () => {
    const requestId = crypto.randomUUID();
    pendingBibliography.set(requestId, (message) => {
      if (message.file) mutate((draft) => {
        draft.bibliography.file = message.file ?? "";
        draft.bibliography.storage = "linked";
        if (typeof message.source === "string") draft.bibliography.source = message.source;
      });
      else if (message.error) notifyToast({ id: requestId, kind: "error", message: message.error });
    });
    postMessage({ type: "selectBibliography", requestId });
  };
  return <>
    <h3>Bibliography</h3>
    <label>Displayed name<input value={deck.bibliography.title} onChange={(event) => { preview((draft) => { draft.bibliography.title = event.target.value; }); scheduleCommit(); }} onBlur={commit} /></label>
    <div className="media-source-card">{deck.bibliography.file ? <code title={deck.bibliography.file}>{deck.bibliography.file}</code> : <span>No reference file</span>}<div><button onClick={choose}>Choose reference file…</button>{deck.bibliography.storage !== "embedded" && (deck.bibliography.file || deck.bibliography.source) && <button onClick={() => postMessage({ type: "embedBibliography" })}>Embed in assets</button>}{deck.bibliography.file && <button className="danger-quiet" onClick={() => mutate((draft) => { draft.bibliography.file = ""; draft.bibliography.storage = "linked"; })}>Remove</button>}</div>{deck.bibliography.storage === "embedded" && <span>Embedded in the deck assets.</span>}</div>
    <label>Bibliography format<textarea value={deck.bibliography.format} onChange={(event) => { preview((draft) => { draft.bibliography.format = event.target.value; }); scheduleCommit(); }} onBlur={commit} /></label>
    <label>In-slide citation<textarea value={deck.bibliography.citationFormat} onChange={(event) => { preview((draft) => { draft.bibliography.citationFormat = event.target.value; }); scheduleCommit(); }} onBlur={commit} /></label>
    <button type="button" onClick={() => { postMessage({ type: "copyText", text: bibliographyText }); notifyToast({ id: "copy-bibliography", kind: "success", message: "Bibliography copied" }); }}>Copy bibliography</button>
    <NumberField label="Indent spaces" value={deck.bibliography.indent} min={0} max={32} onChange={(indent) => continuousIndent(preview, scheduleCommit, indent)} onCommit={commit} />
    <p className="panel-help">#indent in the format inserts this many spaces.</p>
    <p className="cheat-sheet">{CITATION_CHEAT_SHEET}</p>
  </>;
}

function continuousIndent(preview: (fn: (deck: Deck) => void) => void, scheduleCommit: () => void, indent: number) {
  preview((draft) => { draft.bibliography.indent = Math.max(0, Math.min(32, Math.round(indent))); });
  scheduleCommit();
}

function TextEditor({ deck, slideId, elementId, citations, preview, scheduleCommit, commit, close }: { deck: Deck; slideId: string; elementId: string; citations: readonly Citation[]; preview(fn: (deck: Deck) => void): void; scheduleCommit(): void; commit(): void; close(): void }) {
  const element = findElement(deck, slideId, elementId);
  const slide = deck.slides.find((item) => item.id === slideId);
  if (element?.type !== "text") return null;
  const background = slide?.background ?? deck.layouts[slide?.layout ?? ""]?.background ?? deck.theme.background;
  const finish = () => { commit(); close(); };
  return <div className="modal-backdrop" onMouseDown={finish}><div className="text-editor" onMouseDown={(event) => event.stopPropagation()}><header><strong>Markdown · LaTeX · Code</strong><button onClick={finish}>Done</button></header><textarea autoFocus value={element.markdown} onKeyDown={(event) => { if (applyTextTab(event, element.markdown, (markdown) => { preview((draft) => { const target = findElement(draft, slideId, elementId); if (target?.type === "text") target.markdown = markdown; }); scheduleCommit(); })) return; if (event.key === "Escape" || ((event.ctrlKey || event.metaKey) && event.key === "Enter")) { event.preventDefault(); finish(); } }} onChange={(event) => { preview((draft) => { const target = findElement(draft, slideId, elementId); if (target?.type === "text") target.markdown = event.target.value; }); scheduleCommit(); }} onBlur={commit} /><section className="text-preview-panel"><strong>Live preview</strong><div className="text-preview" style={{ background, fontFamily: element.style.fontFamily, fontSize: Math.min(element.style.fontSize, 34), fontWeight: element.style.fontWeight, color: element.style.color, textAlign: element.style.textAlign, lineHeight: element.style.lineHeight }} dangerouslySetInnerHTML={{ __html: renderMarkdown(expandCitationMarkers(element.markdown, citations, deck.bibliography.citationFormat, deck.bibliography.indent)) }} /></section><p>Use <code>$x^2$</code>, <code>$$…$$</code>, and fenced code blocks. Press <code>Tab</code> for a tab stop. Press <code>Ctrl/Cmd+Enter</code> or <code>Escape</code> to finish.</p></div></div>;
}

const InlineTextEditor = forwardRef<InlineTextEditorHandle, {
  element: Extract<SlideElement, { type: "text" }>;
  selectAll: boolean;
  preview(markdown: string): void;
  finish(): void;
}>(function InlineTextEditor({ element, selectAll, preview, finish }, ref) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  const applyFormat = (command: TextFormatCommand) => {
    const input = textarea.current;
    if (!input) return;
    const selection: TextSelection = { start: input.selectionStart, end: input.selectionEnd };
    const edit = command === "bold"
      ? toggleInlineMarkdown(element.markdown, selection, "**")
      : command === "italic"
        ? toggleInlineMarkdown(element.markdown, selection, "_")
        : toggleMarkdownList(element.markdown, selection, command === "ordered-list");
    preview(edit.text);
    requestAnimationFrame(() => {
      textarea.current?.focus();
      textarea.current?.setSelectionRange(edit.selection.start, edit.selection.end);
    });
  };
  useImperativeHandle(ref, () => ({ format: applyFormat, focus: () => textarea.current?.focus() }), [element.markdown]);
  useLayoutEffect(() => {
    const input = textarea.current;
    if (!input) return;
    input.focus();
    if (selectAll) input.select(); else input.setSelectionRange(input.value.length, input.value.length);
  }, [element.id]);
  const keyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    const accelerator = (event.ctrlKey || event.metaKey) && !event.altKey;
    if (accelerator && (event.key.toLowerCase() === "b" || event.key.toLowerCase() === "i")) {
      event.preventDefault();
      event.stopPropagation();
      applyFormat(event.key.toLowerCase() === "b" ? "bold" : "italic");
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      const input = event.currentTarget;
      const edit = insertTextTab(element.markdown, { start: input.selectionStart, end: input.selectionEnd }, event.shiftKey);
      preview(edit.text);
      requestAnimationFrame(() => input.setSelectionRange(edit.selection.start, edit.selection.end));
      return;
    }
    if (event.key === "Escape" || (accelerator && event.key === "Enter")) {
      event.preventDefault();
      event.stopPropagation();
      finish();
    }
  };
  const shellStyle: CSSProperties = {
    left: element.x,
    top: element.y,
    width: element.width,
    height: element.height,
    transform: `rotate(${element.rotation}deg)`,
    opacity: element.opacity,
    zIndex: 2147482000
  };
  const style: CSSProperties = {
    fontFamily: element.style.fontFamily,
    fontSize: element.style.fontSize,
    fontWeight: element.style.fontWeight,
    color: element.style.color,
    textAlign: element.style.textAlign,
    lineHeight: element.style.lineHeight,
    padding: element.style.padding
  };
  return <div className="inline-text-editor-shell" style={shellStyle}>
    <span className="inline-text-editor-badge" aria-live="polite">editing...</span>
    <textarea ref={textarea} className="inline-text-editor" aria-label="Edit text box Markdown" title="Markdown text · Ctrl/Cmd+Enter or Escape to finish" value={element.markdown} style={style} onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} onKeyDown={keyDown} onChange={(event) => preview(event.target.value)} onBlur={finish} />
  </div>;
});

const SYSTEM_FONT_STACK = "system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif";
const FONT_CANDIDATES = [
  { label: "System UI", value: SYSTEM_FONT_STACK },
  { label: "Arial", value: "Arial, sans-serif" },
  { label: "Aptos", value: "Aptos, sans-serif" },
  { label: "Calibri", value: "Calibri, sans-serif" },
  { label: "Helvetica Neue", value: "\"Helvetica Neue\", Helvetica, sans-serif" },
  { label: "Verdana", value: "Verdana, sans-serif" },
  { label: "Georgia", value: "Georgia, serif" },
  { label: "Times New Roman", value: "\"Times New Roman\", serif" },
  { label: "Courier New", value: "\"Courier New\", monospace" },
  { label: "Menlo", value: "Menlo, monospace" },
  { label: "Monaco", value: "Monaco, monospace" }
] as const;

function FontFamilyPicker({ value, onChange }: { value: string; onChange(value: string): void }) {
  const available = [...FONT_CANDIDATES];
  const custom = available.some((font) => font.value === value) ? [] : [{ label: `Current: ${value}`, value }];
  const discover = () => {
    const requestId = crypto.randomUUID();
    pendingFonts.set(requestId, (family, error) => {
      pendingFonts.delete(requestId);
      if (error) showError(`Could not list system fonts: ${error}`);
      else if (family) onChange(family);
    });
    postMessage({ type: "selectFont", requestId, current: value });
  };
  return <label>Font family<div className="font-picker"><select value={value} onChange={(event) => onChange(event.target.value)}>{[...custom, ...available].map((font) => <option key={font.value} value={font.value} style={{ fontFamily: font.value }}>{font.label}</option>)}</select><button type="button" title="Choose a font installed on this computer" onClick={discover}>System fonts…</button></div></label>;
}

function CompactFontPicker({ value, onChange }: { value: string; onChange(value: string): void }) {
  const available = [...FONT_CANDIDATES];
  const custom = available.some((font) => font.value === value) ? [] : [{ label: `Current: ${value}`, value }];
  const discover = () => {
    const requestId = crypto.randomUUID();
    pendingFonts.set(requestId, (family, error) => {
      pendingFonts.delete(requestId);
      if (error) showError(`Could not list system fonts: ${error}`);
      else if (family) onChange(family);
    });
    postMessage({ type: "selectFont", requestId, current: value });
  };
  return <div className="context-font"><select aria-label="Font family" value={value} onChange={(event) => onChange(event.target.value)}>{[...custom, ...available].map((font) => <option key={font.value} value={font.value}>{font.label}</option>)}</select><button type="button" title="Choose a system font" aria-label="Choose a system font" onClick={discover}>…</button></div>;
}

function ColorField({ label, value, allowTransparent = false, onChange, onCommit }: { label: string; value: string; allowTransparent?: boolean; onChange(value: string): void; onCommit?(): void }) {
  const transparent = value.trim().toLowerCase() === "transparent";
  return <label>{label}<span className="color-field"><input type="color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#000000"} disabled={transparent} onChange={(event) => onChange(event.target.value)} onBlur={onCommit} /><input value={value} onChange={(event) => onChange(event.target.value)} onBlur={onCommit} />{allowTransparent && <button type="button" className={`transparent-toggle ${transparent ? "active" : ""}`} title={transparent ? "Use an opaque color" : "Make transparent"} aria-label={transparent ? `Disable transparent ${label}` : `Make ${label} transparent`} onClick={() => { onChange(transparent ? "#000000" : "transparent"); onCommit?.(); }}><span className="codicon codicon-circle-slash" /></button>}</span></label>;
}
function CheckboxField({ label, checked, onChange }: { label: string; checked: boolean; onChange(checked: boolean): void }) { return <label className="checkbox-field"><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} /><span>{label}</span></label>; }

function ToastStack() {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  useEffect(() => onToast((toast) => {
    setToasts((current) => updateToasts(current, toast));
  }), []);
  useEffect(() => {
    const timers = toasts.filter((toast) => toast.kind === "success").map((toast) => window.setTimeout(() => {
      setToasts((current) => current.filter((item) => item.id !== toast.id));
    }, 2500));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [toasts]);
  if (!toasts.length) return null;
  return <div className="toast-stack" role="region" aria-label="Notifications">{toasts.map((toast) => <div className={`toast ${toast.kind}`} role={toast.kind === "error" ? "alert" : "status"} key={toast.id}>
    <span className={`codicon codicon-${toast.kind === "progress" ? "loading codicon-modifier-spin" : toast.kind === "success" ? "check" : "error"}`} />
    <span className="toast-body">{toast.message}{typeof toast.progress === "number" && <progress className="toast-progress" max={100} value={toast.progress} aria-label={`${toast.progress}%`} />}</span>
    {toast.kind === "error" && <button title="Dismiss" aria-label="Dismiss notification" onClick={() => notifyToast({ id: toast.id, kind: "dismiss" })}><span className="codicon codicon-close" /></button>}
  </div>)}</div>;
}

function showError(message: string): void { notifyToast({ id: crypto.randomUUID(), kind: "error", message }); }
function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

function InvalidDeck({ message, gitConflict }: { message: string; gitConflict: boolean }) { return <div className="invalid"><h1>{gitConflict ? "This deck has an unresolved Git conflict" : "SlidePix could not open this deck"}</h1><pre>{message}</pre>{gitConflict ? <p><button onClick={() => postMessage({ type: "command", command: "resolveGitConflict" })}>Resolve with SlidePix</button> <button onClick={() => postMessage({ type: "command", command: "openTextEditor" })}>Open as text</button></p> : <p>Fix the JSON in the text editor. SlidePix will reopen the last valid preview automatically.</p>}</div>; }

function MergeConflictDialog({ conflict, resolve, useLatest }: { conflict?: import("@slidepix/core").DeckMergeConflict; resolve(id: string, resolution: import("@slidepix/core").DeckMergeResolution): void; useLatest(): void }) {
  useEffect(() => {
    const swallow = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === "z" || key === "y")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", swallow, true);
    return () => window.removeEventListener("keydown", swallow, true);
  }, []);
  if (!conflict) return null;
  const context = [conflict.slideId && `slide ${conflict.slideId}`, conflict.elementId && `element ${conflict.elementId}`, conflict.animationId && `animation ${conflict.animationId}`, conflict.animationGroupId && `animation group ${conflict.animationGroupId}`].filter(Boolean).join(" · ");
  const show = (value: unknown) => value === undefined ? "(deleted)" : typeof value === "string" ? value : JSON.stringify(value);
  return <div className="modal-backdrop"><div className="merge-conflict"><header><strong>Concurrent edit conflict</strong></header><p>{conflict.message}</p><p><code>{context || conflict.path}</code></p><div className="merge-values"><button onClick={() => resolve(conflict.id, "ours")}><strong>Keep mine</strong><span>{show(conflict.ours)}</span></button><button onClick={() => resolve(conflict.id, "theirs")}><strong>Use latest</strong><span>{show(conflict.theirs)}</span></button><button onClick={() => resolve(conflict.id, "base")}><strong>Use original</strong><span>{show(conflict.base)}</span></button></div><button className="danger-quiet" onClick={useLatest}>Discard all my pending changes</button></div></div>;
}

function baseElement(z: number, type: SlideElement["type"]) { const id = crypto.randomUUID(); return { id, name: `${type}-${id.slice(0, 4)}`, morphKey: crypto.randomUUID(), x: 240, y: 240, width: 640, height: 360, rotation: 0, opacity: 1, z, locked: false, hidden: false } as const; }
function elementLabel(element: SlideElement): string { return element.name?.trim() || `${element.type}-${element.id.slice(0, 4)}`; }
function transitionLabel(type: Transition["type"]): string { return ({ none: "None", fade: "Fade", "slide-left": "From left", "slide-right": "From right", "slide-up": "From top", "slide-down": "From bottom", morph: "Morph" } as Record<Transition["type"], string>)[type]; }
function transitionIcon(type: Transition["type"]): string { return ({ none: "circle-slash", fade: "eye", "slide-left": "arrow-right", "slide-right": "arrow-left", "slide-up": "arrow-down", "slide-down": "arrow-up", morph: "wand" } as Record<Transition["type"], string>)[type]; }
function hostPage(draft: Deck, slideId: string): { width: number; height: number } {
  const design = useDeckStore.getState().designTarget;
  if (design?.kind === "component") return draft.size;
  const host = draft.slides.find((item) => item.id === slideId);
  return slideSize(draft.size, host?.orientation ?? "landscape");
}
function hostElements(draft: Deck, slideId: string): SlideElement[] {
  const design = useDeckStore.getState().designTarget;
  if (design?.kind === "layout") return draft.layouts[design.id]?.elements ?? [];
  if (design?.kind === "component") return draft.components[design.id]?.elements ?? [];
  return draft.slides.find((item) => item.id === slideId)?.elements ?? [];
}
function findElement(deck: Deck, slideId: string, elementId: string) { return hostElements(deck, slideId).find((item) => item.id === elementId); }
function addLayoutPlaceholder(deck: Deck, layoutId: string, kind: "text" | "image"): void {
  const layout = deck.layouts[layoutId];
  if (!layout) return;
  const id = crypto.randomUUID();
  const z = layout.elements.reduce((max, element) => Math.max(max, element.z), 0) + 1;
  const common = { id, morphKey: crypto.randomUUID(), name: `${kind}-${id.slice(0, 4)}`, x: 160, y: 160, width: 640, height: kind === "image" ? 360 : 120, rotation: 0, opacity: 1, z, locked: false, hidden: false };
  if (kind === "image") layout.elements.push({ ...common, type: "image", src: "placeholder", storage: "embedded", crop: { x: 0, y: 0, width: 1, height: 1 }, borderRadius: 0, edgeFade: 0, border: { width: 0, color: "transparent" }, lockAspectRatio: false, placeholder: { role: "image", prompt: "Add an image" } });
  else layout.elements.push({ ...common, type: "text", markdown: "", style: { fontFamily: deck.theme.fontFamily, fontSize: 32, fontWeight: 400, color: deck.theme.foreground, textAlign: "left", verticalAlign: "top", lineHeight: 1.2, padding: 8 }, placeholder: { role: "body", prompt: "Add text" } });
}
function moveAligned(elements: SlideElement[], next: { id: string; x: number; y: number }[]): void {
  const selected = new Set(next.map((box) => box.id));
  for (const box of next) {
    const element = elements.find((item) => item.id === box.id);
    if (!element) continue;
    const dx = box.x - element.x;
    const dy = box.y - element.y;
    element.x = box.x;
    element.y = box.y;
    for (const child of descendants(elements, element.id)) {
      if (selected.has(child.id)) continue;
      child.x += dx;
      child.y += dy;
    }
  }
}
function applySelectionGeometry(elements: SlideElement[], selectedIds: readonly string[], primary: SlideElement, patch: Partial<SlideElement>): void {
  const ids = topLevelIds(elements, selectedIds);
  const originX = primary.x;
  const originY = primary.y;
  const originRotation = primary.rotation;
  if (patch.width !== undefined || patch.height !== undefined) {
    const sx = patch.width !== undefined ? patch.width / Math.max(1, primary.width) : 1;
    const sy = patch.height !== undefined ? patch.height / Math.max(1, primary.height) : 1;
    for (const id of ids) {
      const item = elements.find((element) => element.id === id);
      if (!item) continue;
      const members = [item, ...descendants(elements, id)].map((member) => vectorSnapshot(member));
      scaleMembers(elements, members, { x: item.x, y: item.y, width: item.width, height: item.height }, {
        x: item.x,
        y: item.y,
        width: Math.max(1, item.width * sx),
        height: Math.max(1, item.height * sy)
      });
    }
  }
  const dx = patch.x !== undefined ? patch.x - originX : 0;
  const dy = patch.y !== undefined ? patch.y - originY : 0;
  const dRot = patch.rotation !== undefined && primary.type !== "group" ? patch.rotation - originRotation : 0;
  const dOpacity = patch.opacity !== undefined ? patch.opacity - primary.opacity : 0;
  if (dOpacity) {
    for (const id of ids) {
      const item = elements.find((element) => element.id === id);
      if (item) item.opacity = clamp(item.opacity + dOpacity, 0, 1);
    }
  }
  if (!dx && !dy && !dRot) return;
  for (const id of ids) {
    const item = elements.find((element) => element.id === id);
    if (!item) continue;
    shiftPose(item, dx, dy, item.type === "group" ? 0 : dRot);
    for (const child of descendants(elements, id)) shiftPose(child, dx, dy, 0);
  }
}
function shiftPose(element: SlideElement, dx: number, dy: number, dRot: number): void {
  element.x += dx;
  element.y += dy;
  element.rotation += dRot;
  if (element.type !== "vector") return;
  if (element.kind === "connector") {
    if (element.from && !element.from.elementId) { element.from.x += dx; element.from.y += dy; }
    if (element.to && !element.to.elementId) { element.to.x += dx; element.to.y += dy; }
  }
  if (element.bend) { element.bend.x += dx; element.bend.y += dy; }
}
function vectorSnapshot(item: SlideElement) {
  return {
    id: item.id,
    x: item.x,
    y: item.y,
    width: item.width,
    height: item.height,
    from: item.type === "vector" && item.from ? { x: item.from.x, y: item.from.y } : undefined,
    to: item.type === "vector" && item.to ? { x: item.to.x, y: item.to.y } : undefined,
    bend: item.type === "vector" && item.bend ? { x: item.bend.x, y: item.bend.y } : undefined
  };
}
function dragFamily(elements: readonly SlideElement[], ids: readonly string[]) {
  const seen = new Set<string>();
  const result: { id: string; x: number; y: number; from?: { x: number; y: number; bound: boolean }; to?: { x: number; y: number; bound: boolean }; bend?: { x: number; y: number } }[] = [];
  for (const id of ids) {
    const root = elements.find((item) => item.id === id);
    if (!root) continue;
    for (const item of [root, ...descendants(elements, root.id)]) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      result.push({
        id: item.id,
        x: item.x,
        y: item.y,
        from: item.type === "vector" && item.from ? { x: item.from.x, y: item.from.y, bound: Boolean(item.from.elementId) } : undefined,
        to: item.type === "vector" && item.to ? { x: item.to.x, y: item.to.y, bound: Boolean(item.to.elementId) } : undefined,
        bend: item.type === "vector" && item.bend ? { x: item.bend.x, y: item.bend.y } : undefined
      });
    }
  }
  return result;
}
function groupDepth(elements: readonly SlideElement[], id: string): number {
  let depth = 0;
  let parent = elements.find((item) => item.id === id)?.parentId;
  while (parent) {
    depth += 1;
    parent = elements.find((item) => item.id === parent)?.parentId;
    if (depth > 32) break;
  }
  return depth;
}
function detachComponent(draft: Deck, slideId: string, elementId: string): void {
  const elements = hostElements(draft, slideId);
  const index = elements.findIndex((item) => item.id === elementId);
  const instance = elements[index];
  if (!instance || instance.type !== "component") return;
  const component = draft.components[instance.componentId];
  if (!component) return;
  const sx = instance.width / component.width;
  const sy = instance.height / component.height;
  const copies = reidentifyElements(structuredClone(component.elements), false);
  for (const copy of copies) {
    copy.x = instance.x + copy.x * sx;
    copy.y = instance.y + copy.y * sy;
    copy.width = Math.max(1, copy.width * sx);
    copy.height = Math.max(1, copy.height * sy);
    copy.rotation += instance.rotation;
    if (copy.type === "text") copy.style = { ...copy.style, fontSize: copy.style.fontSize * Math.min(sx, sy) };
    if (copy.type === "table") copy.style = { ...copy.style, fontSize: copy.style.fontSize * Math.min(sx, sy) };
  }
  elements.splice(index, 1, ...copies);
}
function lockedElementAspectRatio(element: SlideElement): number | undefined {
  if (element.type !== "image" && element.type !== "video" && element.type !== "manim") return undefined;
  if (!element.lockAspectRatio) return undefined;
  if (element.aspectRatio && element.aspectRatio > 0) return element.aspectRatio;
  if (element.type === "manim") return manimElementAspectRatio(element.orientation);
  return element.width / Math.max(1, element.height);
}
function elementSizePatch(element: SlideElement, driver: "width" | "height", value: number): Partial<SlideElement> {
  const aspectRatio = lockedElementAspectRatio(element);
  if (!aspectRatio) {
    return driver === "width" ? { width: value } : { height: value };
  }
  return driver === "width"
    ? { width: value, height: heightForLockedAspect(value, aspectRatio) }
    : { height: value, width: widthForLockedAspect(value, aspectRatio) };
}
function lockMediaAspect(slideId: string, elementId: string, aspectRatio: number, mutate: (fn: (deck: Deck) => void) => void) {
  if (!(aspectRatio > 0)) return;
  mutate((draft) => {
    const target = findElement(draft, slideId, elementId);
    if (target?.type !== "image" && target?.type !== "video" && target?.type !== "manim") return;
    const fitted = fitAspectBoxInSlide(target, aspectRatio, hostPage(draft, slideId));
    target.x = fitted.x;
    target.y = fitted.y;
    target.width = fitted.width;
    target.height = fitted.height;
    target.lockAspectRatio = true;
    target.aspectRatio = aspectRatio;
  });
}
function measureMediaAspect(url: string, kind: "image" | "video"): Promise<number> {
  return new Promise((resolve, reject) => {
    if (kind === "image") {
      const image = new Image();
      image.onload = () => image.naturalWidth > 0 && image.naturalHeight > 0 ? resolve(image.naturalWidth / image.naturalHeight) : reject(new Error("missing size"));
      image.onerror = () => reject(new Error("image"));
      image.src = url;
      return;
    }
    const video = document.createElement("video");
    video.preload = "metadata";
    video.onloadedmetadata = () => video.videoWidth > 0 && video.videoHeight > 0 ? resolve(video.videoWidth / video.videoHeight) : reject(new Error("missing size"));
    video.onerror = () => reject(new Error("video"));
    video.src = url;
  });
}
let shiftKeyDown = false;
function shiftHeld(event: Event | undefined): boolean {
  return shiftKeyDown || Boolean(event && "shiftKey" in event && (event as { shiftKey?: boolean }).shiftKey);
}
function normalizedTableCells(table: Extract<SlideElement, { type: "table" }>): string[][] { return Array.from({ length: table.rows }, (_, row) => Array.from({ length: table.columns }, (_, column) => table.cells[row]?.[column] ?? "")); }
function resizeTable(table: Extract<SlideElement, { type: "table" }>, rows: number, columns: number): void { table.rows = clamp(Math.round(rows), 1, 50); table.columns = clamp(Math.round(columns), 1, 20); table.cells = normalizedTableCells(table); }
function isTextEntryTarget(target: EventTarget | null): boolean { return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)); }
function isCanvasShortcutTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true;
  return !target.closest("[role='slider'], button, .inspector, .toolbar-shell");
}
function deleteElements(slideId: string, elementIds: string[], mutate: (fn: (deck: Deck) => void) => void, select: (id?: string) => void) {
  if (!elementIds.length) return;
  mutate((draft) => {
    const design = useDeckStore.getState().designTarget;
    const current = hostElements(draft, slideId);
    const removed = removedElementIds(current, elementIds);
    const next = withoutElements(current, elementIds);
    if (design?.kind === "layout" && draft.layouts[design.id]) draft.layouts[design.id]!.elements = next;
    else if (design?.kind === "component" && draft.components[design.id]) draft.components[design.id]!.elements = next;
    else {
      const target = draft.slides.find((item) => item.id === slideId);
      if (!target) return;
      target.elements = next;
      dropAnimationTargets(target, removed);
    }
  });
  select();
}
function VectorFields({ element, peers, slideId, selectedIds, mutate, preview, scheduleCommit, commit }: { element: Extract<SlideElement, { type: "vector" }>; peers: readonly SlideElement[]; slideId: string; selectedIds: readonly string[]; mutate(fn: (deck: Deck) => void): void; preview(fn: (deck: Deck) => void): void; scheduleCommit(): void; commit(): void }) {
  const edit = (fn: (target: Extract<SlideElement, { type: "vector" }>) => void, live = true) => {
    const apply = (draft: Deck) => {
      const ids = selectedIds.length > 1 ? selectedIds : [element.id];
      for (const id of ids) {
        const target = findElement(draft, slideId, id);
        if (target?.type === "vector" && target.kind === element.kind) fn(target);
      }
    };
    if (live) { preview(apply); scheduleCommit(); } else mutate(apply);
  };
  const choices = peers.filter((item) => item.id !== element.id && item.type !== "vector");
  return <>
    <p className="panel-help">{element.kind === "connector" ? "Drag the blue points to move the ends. They snap onto another object. Drag the orange diamond to bend the arrow." : element.kind === "svg" ? "Paste an SVG drawing. Comments are kept. Scripts, event handlers, and external images or links are rejected." : "Drag the points on the drawing. Path coordinates use a 0–100 box that stretches with the object."}</p>
    {element.kind !== "svg" && <>
      <ColorField label="Stroke" value={element.stroke} onChange={(stroke) => edit((target) => { target.stroke = stroke; })} onCommit={commit} />
      <NumberField label="Stroke width" value={element.strokeWidth} min={0} onChange={(strokeWidth) => edit((target) => { target.strokeWidth = Math.max(0, strokeWidth); })} onCommit={commit} />
      <ColorField label="Fill" value={element.fill} allowTransparent onChange={(fill) => edit((target) => { target.fill = fill; })} onCommit={commit} />
    </>}
    {element.kind === "connector" && <>
      <label>Route<select value={element.routing} onChange={(event) => edit((target) => { target.routing = event.target.value as "straight" | "elbow" | "curve"; if (target.routing === "straight") delete target.bend; }, false)}><option value="straight">Straight</option><option value="elbow">Elbow</option><option value="curve">Curve</option></select></label>
      <AnchorFields label="From" value={element.from} choices={choices} onChange={(from) => edit((target) => { target.from = from; }, false)} />
      <AnchorFields label="To" value={element.to} choices={choices} onChange={(to) => edit((target) => { target.to = to; }, false)} />
    </>}
    {element.kind === "path" && <details><summary>Path commands</summary><label>Path<textarea value={element.d} onChange={(event) => edit((target) => { target.d = event.target.value; })} onBlur={commit} /></label></details>}
    {element.kind === "svg" && <label>SVG<textarea value={element.svg} onChange={(event) => edit((target) => { target.svg = event.target.value; })} onBlur={commit} /></label>}
    {element.kind !== "svg" && <>
      <label>Start<select value={element.markerStart} onChange={(event) => edit((target) => { target.markerStart = event.target.value as "none" | "arrow"; }, false)}><option value="none">None</option><option value="arrow">Arrow</option></select></label>
      <label>End<select value={element.markerEnd} onChange={(event) => edit((target) => { target.markerEnd = event.target.value as "none" | "arrow"; }, false)}><option value="none">None</option><option value="arrow">Arrow</option></select></label>
    </>}
  </>;
}
function AnchorFields({ label, value, choices, onChange }: { label: string; value?: { x: number; y: number; elementId?: string; anchor: "center" | "top" | "right" | "bottom" | "left" }; choices: readonly SlideElement[]; onChange(anchor: { x: number; y: number; elementId?: string; anchor: "center" | "top" | "right" | "bottom" | "left" }): void }) {
  const anchor = value ?? { x: 0, y: 0, anchor: "center" as const };
  return <>
    <label>{label}<select value={anchor.elementId ?? ""} onChange={(event) => onChange({ ...anchor, elementId: event.target.value || undefined })}><option value="">Free point</option>{choices.map((item) => <option key={item.id} value={item.id}>{item.name || item.type}</option>)}</select></label>
    <label>{label} side<select value={anchor.anchor} onChange={(event) => onChange({ ...anchor, anchor: event.target.value as typeof anchor.anchor })}><option value="center">Center</option><option value="top">Top</option><option value="right">Right</option><option value="bottom">Bottom</option><option value="left">Left</option></select></label>
  </>;
}
function ChartFields({ element, peers, slideId, selectedIds, mutate, onEdit }: { element: Extract<SlideElement, { type: "chart" }>; peers: readonly SlideElement[]; slideId: string; selectedIds: readonly string[]; mutate(fn: (deck: Deck) => void): void; preview(fn: (deck: Deck) => void): void; scheduleCommit(): void; commit(): void; onEdit(): void }) {
  const tables = peers.filter((item) => item.type === "table");
  const resolved = resolveChartData(element, tables);
  const edit = (fn: (target: Extract<SlideElement, { type: "chart" }>) => void) => mutate((draft) => {
    const ids = selectedIds.length > 1 ? selectedIds : [element.id];
    for (const id of ids) {
      const target = findElement(draft, slideId, id);
      if (target?.type === "chart") fn(target);
    }
  });
  return <>
    <label>Chart<select value={element.chart} onChange={(event) => edit((target) => { target.chart = event.target.value as typeof element.chart; })}><option value="bar">Bar</option><option value="line">Line</option><option value="area">Area</option><option value="pie">Pie</option></select></label>
    <button className="edit-text-button" onClick={onEdit}>Edit data</button>
    <label>Data<select value={element.dataLink?.elementId ?? ""} onChange={(event) => edit((target) => {
      if (!event.target.value) {
        const data = resolveChartData(target, tables);
        writeChartSheet(target, sheetFromChart(data.categories, data.series));
        return;
      }
      delete target.sheet;
      target.dataLink = { elementId: event.target.value };
    })}><option value="">Chart sheet</option>{tables.map((table) => <option key={table.id} value={table.id}>{table.name || "Table"}</option>)}</select></label>
    <p className="panel-help">{element.sheet?.source ? `File: ${element.sheet.source.src}` : element.dataLink ? "This chart reads a table on the slide. Column roles are set in the data sheet." : "Double-click the chart, or drag a bar, to edit its sheet. Paste or drop a CSV or XLSX there."}</p>
    <CheckboxField label="Legend" checked={element.legend} onChange={(legend) => edit((target) => { target.legend = legend; })} />
    <CheckboxField label="Value labels" checked={element.valueLabels} onChange={(valueLabels) => edit((target) => { target.valueLabels = valueLabels; })} />
    {resolved.series.map((series) => <ColorField key={series.name} label={series.name} value={series.color} onChange={(color) => edit((target) => {
      const match = target.series.find((item) => item.name === series.name);
      if (match) match.color = color;
      else target.series.push({ name: series.name, values: series.values, color });
    })} onCommit={() => undefined} />)}
  </>;
}
function ChartDataDock({ element, peers, slideId, focus, mutate, preview, scheduleCommit, commit, onClose, onPickFile, onRefresh, onImportFile }: { element: Extract<SlideElement, { type: "chart" }>; peers: readonly SlideElement[]; slideId: string; focus?: { row: number; column: number }; mutate(fn: (deck: Deck) => void): void; preview(fn: (deck: Deck) => void): void; scheduleCommit(): void; commit(): void; onClose(): void; onPickFile(storage: "linked" | "embedded"): void; onRefresh(): void; onImportFile(file: File): void }) {
  const linked = element.dataLink ? peers.find((item) => item.id === element.dataLink?.elementId && item.type === "table") : undefined;
  const sheet = element.sheet ?? sheetFromChart(element.categories, element.series);
  const write = (next: typeof sheet, live = false) => {
    const apply = (draft: Deck) => { const target = findElement(draft, slideId, element.id); if (target?.type === "chart") writeChartSheet(target, next); };
    if (live) { preview(apply); scheduleCommit(); } else mutate(apply);
  };
  const setRole = (column: number, role: "category" | "series" | "ignore") => {
    if (!linked || linked.type !== "table") {
      const roles = sheet.roles.slice();
      if (role === "category") for (let index = 0; index < roles.length; index += 1) if (roles[index] === "category") roles[index] = "ignore";
      roles[column] = role;
      if (!roles.includes("series")) return;
      write({ ...sheet, roles });
      return;
    }
    const roles = Array.from({ length: linked.columns }, (_, index) => element.dataLink?.roles?.[index] ?? (index === 0 ? "category" : "series"));
    if (role === "category") for (let index = 0; index < roles.length; index += 1) if (roles[index] === "category") roles[index] = "ignore";
    roles[column] = role;
    if (!roles.includes("series")) return;
    mutate((draft) => { const target = findElement(draft, slideId, element.id); if (target?.type === "chart" && target.dataLink) target.dataLink.roles = roles; });
  };
  const onPaste = (event: ReactClipboardEvent<HTMLDivElement>) => {
    const text = event.clipboardData.getData("text/plain");
    if (!text.includes("\n") && !text.includes("\t") && !text.includes(",") && !text.includes(";")) return;
    event.preventDefault();
    try {
      const parsed = parseChartTable(text);
      if (parsed.truncated) showError("Only the first 50 rows and 12 columns were imported.");
      write({ headers: parsed.headers, roles: parsed.roles, rows: parsed.rows });
    } catch (error) { showError(error instanceof Error ? error.message : "Could not paste the table."); }
  };
  const headers = linked?.type === "table" ? Array.from({ length: linked.columns }, (_, column) => linked.headerRow ? linked.cells[0]?.[column] || (column === 0 ? "Category" : `Series ${column}`) : column === 0 ? "Category" : `Series ${column}`) : sheet.headers;
  const roles = linked?.type === "table" ? Array.from({ length: linked.columns }, (_, column) => element.dataLink?.roles?.[column] ?? (column === 0 ? "category" as const : "series" as const)) : sheet.roles;
  const rows = linked?.type === "table" ? Array.from({ length: Math.max(0, linked.rows - (linked.headerRow ? 1 : 0)) }, (_, row) => Array.from({ length: linked.columns }, (_, column) => linked.cells[row + (linked.headerRow ? 1 : 0)]?.[column] ?? "")) : sheet.rows;
  const addColumn = () => {
    const nextRoles: ChartColumnRole[] = [...sheet.roles, "series"];
    write({ ...sheet, headers: [...sheet.headers, `Series ${sheet.headers.length}`].slice(0, 12), roles: nextRoles.slice(0, 12), rows: sheet.rows.map((row) => [...row, ""].slice(0, 12)) });
  };
  const seriesCount = roles.filter((role) => role === "series").length;
  useEffect(() => {
    if (!focus) return;
    document.querySelector<HTMLInputElement>(`.chart-sheet input[data-chart-cell="${focus.row}-${focus.column}"]`)?.focus();
  }, [focus]);
  return <section className="chart-sheet" aria-label="Chart data" onPaste={onPaste} onDragOver={(event) => { event.preventDefault(); }} onDrop={(event) => { event.preventDefault(); const file = event.dataTransfer.files[0]; if (file) onImportFile(file); }}>
    <header className="chart-sheet-bar">
      <strong>Chart data</strong>
      <span>{element.sheet?.source ? element.sheet.source.src : linked ? "Linked table" : "In this chart"}</span>
      <button type="button" onClick={() => onPickFile("linked")}>Link file…</button>
      <button type="button" onClick={() => onPickFile("embedded")}>Embed file…</button>
      {element.sheet?.source && <button type="button" onClick={onRefresh}>Refresh</button>}
      {element.sheet?.source && <button type="button" onClick={() => write({ ...sheet, source: undefined })}>Detach file</button>}
      {linked && <button type="button" onClick={() => { const data = resolveChartData(element, peers.filter((item) => item.type === "table")); write(sheetFromChart(data.categories, data.series)); }}>Edit a copy</button>}
      {!linked && <button type="button" onClick={addColumn} disabled={sheet.headers.length >= 12}>Add column</button>}
      {!linked && <button type="button" onClick={() => write({ ...sheet, rows: [...sheet.rows, sheet.headers.map(() => "")].slice(0, 50) })} disabled={sheet.rows.length >= 50}>Add row</button>}
      <button type="button" onClick={onClose}>Done</button>
    </header>
    <p className="panel-help">The first row names the columns. Choose a role for each one. Drop a CSV, TSV, or XLSX file, or paste a table. Up to 8 series are drawn.</p>
    <div className="chart-sheet-scroll">
      <table className="chart-grid">
        <thead><tr>{headers.map((header, column) => <th key={column}>
          {linked ? <span>{header}</span> : <input aria-label={`Column ${column + 1} name`} value={header} onChange={(event) => { const next = sheet.headers.slice(); next[column] = event.target.value; write({ ...sheet, headers: next }, true); }} onBlur={commit} />}
          <select aria-label={`Column ${column + 1} role`} value={roles[column] ?? "ignore"} onChange={(event) => setRole(column, event.target.value as "category" | "series" | "ignore")}>
            <option value="category">Categories</option>
            <option value="series" disabled={seriesCount >= 8 && roles[column] !== "series"}>Series</option>
            <option value="ignore" disabled={roles[column] === "series" && seriesCount === 1}>Ignore</option>
          </select>
        </th>)}</tr></thead>
        <tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{headers.map((_, column) => <td key={column}><input aria-label={`Row ${rowIndex + 1} column ${column + 1}`} data-chart-cell={`${rowIndex}-${column}`} disabled={Boolean(linked)} className={focus?.row === rowIndex && focus.column === column ? "chart-cell-focus" : undefined} value={row[column] ?? ""} onChange={(event) => { const next = sheet.rows.map((line) => line.slice()); while (next.length <= rowIndex) next.push(sheet.headers.map(() => "")); const line = next[rowIndex]; if (!line) return; while (line.length < sheet.headers.length) line.push(""); line[column] = event.target.value; write({ ...sheet, rows: next }, true); }} onBlur={commit} onKeyDown={(event) => { if (event.key !== "Enter") return; event.preventDefault(); event.currentTarget.closest("tr")?.nextElementSibling?.querySelector<HTMLInputElement>(`input[data-chart-cell="${rowIndex + 1}-${column}"]`)?.focus(); }} /></td>)}</tr>)}</tbody>
      </table>
    </div>
  </section>;
}
function SlotFields({ slide, element, mutate, preview, scheduleCommit, commit, chooseSlotImage }: { slide: Slide; element: SlideElement; mutate(fn: (deck: Deck) => void): void; preview(fn: (deck: Deck) => void): void; scheduleCommit(): void; commit(): void; chooseSlotImage(id: string): void }) {
  const slot = slide.slots[element.id];
  if (element.type === "text") {
    return <>
      <p className="panel-help">{element.placeholder?.prompt || "This text comes from the layout until you replace it on this slide."}</p>
      <label>Text<textarea data-slot-text placeholder={element.placeholder?.prompt || "Edit text"} value={slot?.markdown ?? element.markdown} onChange={(event) => { preview((draft) => { const target = draft.slides.find((item) => item.id === slide.id); if (target) target.slots[element.id] = { ...target.slots[element.id], markdown: event.target.value }; }); scheduleCommit(); }} onBlur={commit} /></label>
    </>;
  }
  if (element.type === "image") {
    return <>
      <p className="panel-help">{element.placeholder?.prompt || "Choose a picture for this placeholder."}</p>
      <button className="edit-text-button" onClick={() => chooseSlotImage(element.id)}>Choose image…</button>
      {slot?.src && <p className="panel-help">{slot.src}</p>}
      {slot?.src && <button className="danger-quiet" onClick={() => mutate((draft) => { const target = draft.slides.find((item) => item.id === slide.id); if (target) delete target.slots[element.id]; })}>Use the layout picture</button>}
    </>;
  }
  return <p className="panel-help">This placeholder is edited on the layout.</p>;
}
function DesignFields({ deck, target, mutate, preview, scheduleCommit, commit, finish }: { deck: Deck; target: { kind: "layout" | "component"; id: string }; mutate(fn: (deck: Deck) => void): void; preview(fn: (deck: Deck) => void): void; scheduleCommit(): void; commit(): void; finish(): void }) {
  const record = target.kind === "layout" ? deck.layouts[target.id] : deck.components[target.id];
  if (!record) return null;
  return <>
    <label>Name<input value={record.name} onChange={(event) => { preview((draft) => { const item = target.kind === "layout" ? draft.layouts[target.id] : draft.components[target.id]; if (item) item.name = event.target.value; }); scheduleCommit(); }} onBlur={commit} /></label>
    {target.kind === "layout" && <ColorField label="Background" value={deck.layouts[target.id]?.background ?? deck.theme.background} onChange={(background) => { preview((draft) => { const layout = draft.layouts[target.id]; if (layout) layout.background = background; }); scheduleCommit(); }} onCommit={commit} />}
    {target.kind === "layout" && <>
      <button className="edit-text-button" onClick={() => mutate((draft) => addLayoutPlaceholder(draft, target.id, "text"))}>Add text placeholder</button>
      <button className="edit-text-button" onClick={() => mutate((draft) => addLayoutPlaceholder(draft, target.id, "image"))}>Add image placeholder</button>
    </>}
    <button className="edit-text-button" onClick={finish}>Done</button>
    <button className="danger-quiet" onClick={() => mutate((draft) => {
      if (target.kind === "layout") {
        delete draft.layouts[target.id];
        for (const slide of draft.slides) if (slide.layout === target.id) delete slide.layout;
      } else {
        delete draft.components[target.id];
        for (const slide of draft.slides) slide.elements = slide.elements.filter((item) => item.type !== "component" || item.componentId !== target.id);
        for (const layout of Object.values(draft.layouts)) layout.elements = layout.elements.filter((item) => item.type !== "component" || item.componentId !== target.id);
      }
      finish();
    })}>Delete {target.kind}</button>
  </>;
}
function LayoutFields({ deck, slide, mutate, setDesignTarget }: { deck: Deck; slide: Slide; mutate(fn: (deck: Deck) => void): void; setDesignTarget(target?: { kind: "layout" | "component"; id: string }): void }) {
  return <>
    <h4 className="property-heading">Layout</h4>
    <label>Master layout<select value={slide.layout ?? ""} onChange={(event) => mutate((draft) => {
      const target = draft.slides.find((item) => item.id === slide.id);
      if (!target) return;
      if (event.target.value) target.layout = event.target.value;
      else delete target.layout;
    })}><option value="">None</option>{Object.entries(deck.layouts).map(([id, layout]) => <option key={id} value={id}>{layout.name}</option>)}</select></label>
    <p className="panel-help">A layout paints behind this slide. Text and image placeholders can be filled per slide. Insert → Template adds a ready-made layout.</p>
    <button className="edit-text-button" onClick={() => mutate((draft) => {
      const source = draft.slides.find((item) => item.id === slide.id);
      if (!source) return;
      const id = crypto.randomUUID();
      const copies = reidentifyElements(structuredClone(source.elements), false);
      for (const element of copies) {
        if (element.type === "text") element.placeholder = { role: element.markdown.trim().startsWith("#") ? "title" : "body", prompt: "Edit text" };
        if (element.type === "image") element.placeholder = { role: "image", prompt: "Choose image" };
        if (element.type === "chart") element.placeholder = { role: "chart", prompt: "Chart" };
      }
      draft.layouts[id] = { name: `${source.title} layout`, background: source.background, backgroundImage: source.backgroundImage ? { ...source.backgroundImage } : undefined, elements: copies };
      source.elements = [];
      source.timeline = [];
      source.layout = id;
    })}>New layout from this slide</button>
    {slide.layout && deck.layouts[slide.layout] && <button className="edit-text-button" onClick={() => setDesignTarget({ kind: "layout", id: slide.layout! })}>Edit layout</button>}
    {slide.layout && <p className="panel-help">Insert → Template replaces this slide’s layout. Edit layout to move, rename, or delete placeholders.</p>}
  </>;
}
function handleHostMessage(message: HostToWebviewMessage, setDeck: (deck: Deck, revision: string, uri: string, linkedUri: string, history?: { canUndo?: boolean; canRedo?: boolean; edits?: HistoryEdit[]; external?: boolean; reloaded?: boolean }) => void, setInvalid: (message: string, gitConflict: boolean, uri: string, linkedUri: string) => void, handleEditResult: (message: Extract<HostToWebviewMessage, { type: "documentEditResult" }>) => void, handleHistoryResult: (message: Extract<HostToWebviewMessage, { type: "historyResult" }>) => void, setBibliography: (source: string) => void, setSelectionHighlight: (value: SelectionHighlight) => void) {
  if (message.type === "deck") setDeck(message.deck, message.revision, message.uri, message.linkedUri, { canUndo: message.canUndo, canRedo: message.canRedo, edits: message.edits, external: message.external, reloaded: message.reloaded });
  else if (message.type === "editorSettings") setSelectionHighlight(message.selectionHighlight);
  else if (message.type === "htmlEmbedHost") setHtmlEmbedHost(message.origin, message.token);
  else if (message.type === "htmlEmbedReady") ackHtmlEmbed(message.requestId);
  else if (message.type === "bibliography") setBibliography(message.source);
  else if (message.type === "invalidDeck") setInvalid(message.message, message.gitConflict, message.uri, message.linkedUri);
  else if (message.type === "documentEditResult") handleEditResult(message);
  else if (message.type === "historyResult") handleHistoryResult(message);
  else if (message.type === "chartDataReady") { pendingChartData.get(message.requestId)?.(message); pendingChartData.delete(message.requestId); }
  else if (message.type === "assetImported") {
    pendingAssets.get(message.requestId)?.(message.reference && message.storage ? { reference: message.reference, storage: message.storage } : undefined, message.error);
    pendingAssets.delete(message.requestId);
  } else if (message.type === "fontSelected") pendingFonts.get(message.requestId)?.(message.family, message.error);
  else if (message.type === "bibliographySelected") { pendingBibliography.get(message.requestId)?.(message); pendingBibliography.delete(message.requestId); }
  else if (message.type === "manimScriptSelected") { pendingManimScripts.get(message.requestId)?.(message); pendingManimScripts.delete(message.requestId); }
  else if (message.type === "manimScriptCreated") { pendingManimCreates.get(message.requestId)?.(message); pendingManimCreates.delete(message.requestId); }
  else if (message.type === "manimScenesListed") { pendingManimScenes.get(message.requestId)?.(message); pendingManimScenes.delete(message.requestId); }
  else if (message.type === "manimRenderResult") { pendingManimRenders.get(message.requestId)?.(message); pendingManimRenders.delete(message.requestId); }
  else if (message.type === "manimRenderAllResult") { pendingManimRenderAll.get(message.requestId)?.(message); pendingManimRenderAll.delete(message.requestId); }
  else if (message.type === "collaboration") setCollaboration({ status: message.status, role: message.role, canEdit: message.canEdit, hostName: message.hostName, self: message.self, peers: message.peers, temporaryMirror: message.temporaryMirror });
  else if (message.type === "assetsUpdated") noteAssets(message.references);
  else if (message.type === "startCapture") requestCapture?.(message.format);
  else if (message.type === "notify") {
    manimHostAcked.add(message.notificationId);
    if (message.notificationId === "manim-setup") {
      window.clearTimeout(manimSetupTimer);
      if (message.status !== "progress") manimUiBusy = false;
    }
    notifyToast({ id: message.notificationId, kind: message.status, message: message.message, progress: message.progress });
    if (message.elementId) publishManimProgress({ elementId: message.elementId, status: message.status, percent: message.elementProgress ?? message.progress ?? 0 });
  }
}
async function sendAsset(file: File): Promise<MediaResult | undefined> { const requestId = crypto.randomUUID(); const bytes = new Uint8Array(await file.arrayBuffer()); let binary = ""; for (const byte of bytes) binary += String.fromCharCode(byte); return new Promise((resolve) => { pendingAssets.set(requestId, (result, error) => { if (error) showError(error); resolve(result); }); postMessage({ type: "importAsset", requestId, name: file.name, mime: file.type, base64: btoa(binary) }); }); }
function droppedFileUri(data: DataTransfer): string | undefined {
  const uriList = data.getData("text/uri-list") || data.getData("application/vnd.code.uri-list") || data.getData("ResourceURLs");
  const direct = parseDroppedValues(uriList).find((value) => value.startsWith("file:"));
  if (direct) return direct;
  const paths = parseDroppedValues(data.getData("CodeFiles") || data.getData("codefiles"));
  const filePath = paths[0];
  if (!filePath) return undefined;
  const normalized = filePath.replaceAll("\\", "/");
  return encodeURI(normalized.match(/^[a-z]:\//i) ? `file:///${normalized}` : `file://${normalized.startsWith("/") ? "" : "/"}${normalized}`);
}
function parseDroppedValues(raw: string): string[] { if (!raw) return []; try { const parsed = JSON.parse(raw); if (Array.isArray(parsed)) return parsed.filter((value): value is string => typeof value === "string"); } catch { /* URI lists are newline-delimited, not JSON. */ } return raw.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#")); }
function mediaKindFromPath(value: string): "image" | "video" | "audio" | undefined { const pathname = value.split(/[?#]/)[0]!.toLowerCase(); if (/\.(png|jpe?g|gif|webp|svg|bmp|avif)$/.test(pathname)) return "image"; if (/\.(mp4|webm|mov|m4v|ogv)$/.test(pathname)) return "video"; if (/\.(mp3|wav|ogg|m4a|aac|flac)$/.test(pathname)) return "audio"; return undefined; }
function readSlidePixClipboard(data: DataTransfer): SlidePixClipboard | undefined {
  const raw = data.getData(SLIDEPIX_CLIPBOARD_TYPE);
  if (raw) try {
    const candidate = JSON.parse(raw) as Partial<SlidePixClipboard>;
    const elements = elementSchema.array().safeParse(candidate.elements);
    if (candidate.version === 1 && typeof candidate.token === "string" && typeof candidate.deckId === "string" && typeof candidate.sourceSlideId === "string" && elements.success) {
      slidepixClipboard = { version: 1, token: candidate.token, deckId: candidate.deckId, sourceSlideId: candidate.sourceSlideId, elements: elements.data };
      return slidepixClipboard;
    }
  } catch { /* Ignore malformed external clipboard data. */ }
  const marker = data.getData("text/plain").match(/^slidepix:\/\/clipboard\/(.+)$/)?.[1];
  return marker && slidepixClipboard?.token === marker ? slidepixClipboard : undefined;
}
function cloneElementForPaste(element: SlideElement, preserveMorphKey: boolean): SlideElement {
  const copy = structuredClone(element);
  return { ...copy, id: crypto.randomUUID(), morphKey: preserveMorphKey ? copy.morphKey : crypto.randomUUID(), name: preserveMorphKey ? copy.name : `${elementLabel(copy)} copy`, x: copy.x + (preserveMorphKey ? 0 : 20), y: copy.y + (preserveMorphKey ? 0 : 20) } as SlideElement;
}
function applyTextTab(event: ReactKeyboardEvent<HTMLTextAreaElement>, value: string, apply: (text: string) => void): boolean {
  if (event.key !== "Tab") return false;
  event.preventDefault();
  event.stopPropagation();
  const input = event.currentTarget;
  const edit = insertTextTab(value, { start: input.selectionStart, end: input.selectionEnd }, event.shiftKey);
  apply(edit.text);
  requestAnimationFrame(() => input.setSelectionRange(edit.selection.start, edit.selection.end));
  return true;
}
function startPointerDrag(event: ReactPointerEvent<HTMLElement>, move: (deltaX: number, deltaY: number) => void, finish: () => void): void {
  event.preventDefault();
  event.stopPropagation();
  const pointerId = event.pointerId;
  const startX = event.clientX;
  const startY = event.clientY;
  const target = event.currentTarget;
  try { target.setPointerCapture(pointerId); } catch { /* Window listeners still preserve the drag. */ }
  const onMove = (next: PointerEvent) => { if (next.pointerId === pointerId) move(next.clientX - startX, next.clientY - startY); };
  const stop = (next: PointerEvent) => {
    if (next.pointerId !== pointerId) return;
    if (next.type === "pointerup") move(next.clientX - startX, next.clientY - startY);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
    try { if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId); } catch { /* The optimistic rerender may replace the handle. */ }
    finish();
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
}
