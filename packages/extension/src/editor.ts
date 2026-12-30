import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { deckWarnings, HTML_EMBED_MAX, manimSettingsFingerprint, parseDeckText, serializeDeck, type Deck, type HistoryEdit, type HostToWebviewMessage, type SelectionHighlight, type WebviewToHostMessage } from "@slidepix/core";
import { deckAssetDirectory, resolveMediaPath } from "@slidepix/core/assets";

import { exportPptx } from "./pptx-export-command";
import { exportProject } from "./project-export-command";
import { exportWeb } from "./web-export-command";
import { PresentationServer } from "./presentation";
import { HtmlEmbedHost } from "./html-embed-host";
import { presenterHtml, presenterSlides } from "./presenter";
import { cssFontFamily, discoverSystemFontFamilies } from "./fonts";
import { revisionForText } from "./document-revision";
import type { LiveDeckHost } from "./live/bridge";
import { emptyDocumentHistory, historyFlags, recordDocumentEdit, redoDocument, undoDocument, type DocumentHistory } from "./document-history";
import { readCommittedFile } from "./version-diff";
import type { ExportResult } from "./export-result";
import { EditorResolveRecovery } from "./editor-recovery";
import {
  applyManimRender,
  applyManimScript,
  createStarterScript,
  deleteManimScript,
  findManimElement,
  listScenesForScript,
  ManimCancelled,
  relativeDeckReference,
  runManimRender,
  takenManimOutputStems
} from "./manim-host";
import { ensureManimLaunch, promptManimSetup } from "./manim-setup";
import { assignManimBasenames, discardStagedAsset, manimDeckStem, manimRenderConcurrency, mapWithConcurrency, publishStagedAsset, stageRenderedAsset, type StagedAsset } from "./manim-render";
import { readDeckBibliography } from "./bibliography-file";
import { planBibliographyWrite, type BibliographyBaseline } from "./bibliography-sync";
import { MediaEscapeError, MediaMissingError, resolveContainedMediaPath, resolveContainedMediaPathSync } from "./contained-media";
import { enqueueDocumentEdit } from "./serialized-edit";

export const VIEW_TYPE = "slidepix.deckEditor";

function normalizedDeckText(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

/** A buffer change is external only when disk changed and the buffer itself changed to that new file. */
export function deckChangeIsExternal(internalWrite: boolean, live: boolean, documentText: string, diskText: string | undefined, lastKnownDisk: string | undefined, previousDocumentText?: string): boolean {
  if (internalWrite || live || diskText === undefined || lastKnownDisk === undefined) return false;
  const disk = normalizedDeckText(diskText);
  const document = normalizedDeckText(documentText);
  if (disk === normalizedDeckText(lastKnownDisk) || disk !== document) return false;
  return previousDocumentText !== undefined && normalizedDeckText(previousDocumentText) !== document;
}

/** A watcher event is external only when disk differs from both the buffer and the last file this editor already knew. */
export function diskWriteIsExternal(documentText: string, diskText: string, lastKnownDisk: string | undefined): boolean {
  const disk = normalizedDeckText(diskText);
  if (disk === normalizedDeckText(documentText)) return false;
  return lastKnownDisk === undefined || disk !== normalizedDeckText(lastKnownDisk);
}

export class SlidePixEditorProvider implements vscode.CustomTextEditorProvider {
  private readonly panels = new Map<string, Set<vscode.WebviewPanel>>();
  private readonly sessions = new Map<string, PresentationServer>();
  private readonly htmlEmbeds = new HtmlEmbedHost();
  private readonly presenterPanels = new Map<string, vscode.WebviewPanel>();
  private readonly presentationReloads = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly histories = new Map<string, DocumentHistory>();
  private readonly bibliographyWatchers = new Map<string, vscode.Disposable>();
  private readonly deckWatchers = new Map<string, vscode.Disposable>();
  private readonly internalWrites = new Map<string, number>();
  private readonly lastKnownDisk = new Map<string, string>();
  private readonly lastDocumentText = new Map<string, string>();
  private readonly externalNotices = new Set<string>();
  private readonly bibliographyImports = new Set<string>();
  private readonly bibliographyBaselines = new Map<string, BibliographyBaseline>();
  private readonly bibliographyImportFailed = new Set<string>();
  private readonly bibliographyDivergenceNotified = new Set<string>();
  private activeDocument?: vscode.TextDocument;
  private outputChannel?: vscode.OutputChannel;
  private readonly manimRenderInFlight = new Set<string>();
  private live?: LiveDeckHost;
  private readonly recovery = new EditorResolveRecovery<vscode.Tab>({
    isResolved: (key) => this.panels.has(key),
    hasDocument: (key) => vscode.workspace.textDocuments.some((document) => document.uri.toString() === key),
    reopen: (tab) => reopenUnsyncedEditor(tab),
    report: (error) => void vscode.window.showErrorMessage(`SlidePix could not reopen the deck: ${error instanceof Error ? error.message : String(error)}`)
  });

  private readonly diagnostics = vscode.languages.createDiagnosticCollection("slidepix");
  private readonly dismissedWarnings = new Set<string>();

  constructor(private readonly context: vscode.ExtensionContext) {
    const stored = context.workspaceState.get<string[]>("slidepix.dismissedWarnings") ?? [];
    for (const key of stored) this.dismissedWarnings.add(key);
  }

  dismissWarning(key: string): void {
    this.dismissedWarnings.add(key);
    void this.context.workspaceState.update("slidepix.dismissedWarnings", [...this.dismissedWarnings]);
    for (const document of vscode.workspace.textDocuments) this.publishWarnings(document);
  }

  attachLive(live: LiveDeckHost): void {
    this.live = live;
  }

  postTo(document: vscode.TextDocument, message: HostToWebviewMessage): void {
    for (const panel of this.panels.get(document.uri.toString()) ?? []) void panel.webview.postMessage(message);
  }

  requestCapture(document: vscode.TextDocument, format: "pdf" | "png"): void {
    const panels = this.panels.get(document.uri.toString());
    if (!panels?.size) {
      void vscode.window.showErrorMessage("Open the deck in the SlidePix editor to export PDF or PNG.");
      return;
    }
    this.postTo(document, { version: 2, type: "startCapture", format });
  }

  embedLinkedMedia(document: vscode.TextDocument, elementIds?: string[]): Promise<void> {
    return this.embedMedia(document, elementIds);
  }

  embedBibliographyFile(document: vscode.TextDocument): Promise<void> {
    return this.embedBibliography(document);
  }

  locationOf(document: vscode.TextDocument): { deckPath: string; linkedRoots: string[] } {
    const located = this.paths(document);
    return { deckPath: located.deckPath, linkedRoots: located.roots };
  }

  showLog(): void {
    const channel = this.getOutputChannel();
    channel.show(false);
    const version = String((this.context.extension.packageJSON as { version?: string }).version ?? "unknown");
    this.log(`SlidePix ${version} activated`);
  }

  log(message: string, level: "info" | "warn" | "error" = "info"): void {
    const prefix = level === "error" ? "ERROR" : level === "warn" ? "WARN" : "INFO";
    this.getOutputChannel().appendLine(`${new Date().toISOString()} ${prefix} ${message}`);
    if (level === "error") this.getOutputChannel().show(false);
  }

  private watchTab(tab: vscode.Tab): void {
    if (!tab.isActive || !(tab.input instanceof vscode.TabInputCustom) || tab.input.viewType !== VIEW_TYPE || tab.input.uri.scheme !== "file") return;
    this.recovery.watch(tab.input.uri.toString(), tab);
  }

  register(): vscode.Disposable {
    const provider = vscode.window.registerCustomEditorProvider(VIEW_TYPE, this, { supportsMultipleEditorsPerDocument: true, webviewOptions: { retainContextWhenHidden: true } });
    const changes = vscode.workspace.onDidChangeTextDocument((event) => this.updatePanels(event.document));
    const saves = vscode.workspace.onDidSaveTextDocument((document) => {
      this.rememberDisk(document, document.getText());
      this.schedulePresentationReload(document.uri.toString(), true);
    });
    const tabs = vscode.window.tabGroups.onDidChangeTabs((event) => { for (const tab of [...event.opened, ...event.changed]) this.watchTab(tab); });
    const settings = vscode.workspace.onDidChangeConfiguration((event) => { if (event.affectsConfiguration("slidepix.selection.highlight")) this.postEditorSettings(); });
    for (const group of vscode.window.tabGroups.all) for (const tab of group.tabs) this.watchTab(tab);
    return vscode.Disposable.from(provider, changes, saves, tabs, settings, this.recovery, this.diagnostics, { dispose: () => { for (const timer of this.presentationReloads.values()) clearTimeout(timer); for (const session of this.sessions.values()) session.dispose(); this.htmlEmbeds.dispose(); for (const watcher of this.bibliographyWatchers.values()) watcher.dispose(); for (const watcher of this.deckWatchers.values()) watcher.dispose(); } });
  }

  async resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): Promise<void> {
    this.activeDocument = document;
    const key = document.uri.toString();
    this.recovery.resolved(key);
    const set = this.panels.get(key) ?? new Set<vscode.WebviewPanel>();
    set.add(panel);
    this.panels.set(key, set);
    this.rememberDisk(document, this.readDiskText(document) ?? document.getText());
    this.lastDocumentText.set(key, document.getText());
    this.watchDeckFile(document);
    await this.htmlEmbeds.start();
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.context.extensionUri, "media"),
        vscode.Uri.file(deckAssetDirectory(this.paths(document).deckPath)),
        ...this.resourceRoots(document)
      ],
      portMapping: this.htmlEmbeds.port ? [{ webviewPort: this.htmlEmbeds.port, extensionHostPort: this.htmlEmbeds.port }] : []
    };
    panel.webview.html = this.webviewHtml(panel.webview);
    this.log(`opened ${document.uri.fsPath}`);
    this.publishWarnings(document);
    panel.onDidChangeViewState(() => { if (panel.active) this.activeDocument = document; });
    panel.onDidDispose(() => {
      set.delete(panel);
      if (!set.size) {
        this.panels.delete(key);
        this.diagnostics.delete(document.uri);
        this.histories.delete(key);
        this.deckWatchers.get(key)?.dispose();
        this.deckWatchers.delete(key);
        this.externalNotices.delete(key);
        this.lastKnownDisk.delete(key);
        this.lastDocumentText.delete(key);
        this.stopPresentation(key);
        this.log(`closed ${document.uri.toString()}`);
        void this.live?.panelClosed(document);
      }
    });
    panel.webview.onDidReceiveMessage((message: WebviewToHostMessage) => {
      void this.receive(document, panel, message).catch((error: unknown) => {
        const text = error instanceof Error ? error.message : String(error);
        this.log(`webview message failed: ${text}`, "error");
        void vscode.window.showErrorMessage(`SlidePix: ${text}`);
      });
    });
  }

  currentDocument(): vscode.TextDocument | undefined { return this.activeDocument; }

  async present(document: vscode.TextDocument, presenter = false): Promise<void> {
    this.log(presenter ? "command presenter" : "command present");
    const parsed = parseDeckText(document.getText());
    if (!parsed.ok) {
      this.log(parsed.message, "error");
      return void vscode.window.showErrorMessage(parsed.message);
    }
    const key = document.uri.toString();
    const running = this.sessions.get(key);
    if (running?.isRunning()) {
      running.replaceDeck(parsed.deck);
      this.log("presentation hot reload");
      if (presenter) this.attachPresenter(key, running, parsed.deck);
      if (!running.hasAudience()) await vscode.env.openExternal(vscode.Uri.parse(running.url("/audience")));
      return;
    }
    running?.dispose();
    const located = this.paths(document);
    await this.live?.ensureAssets(document);
    const session = new PresentationServer(parsed.deck, located.deckPath, (index) => {
      this.presenterPanels.get(key)?.webview.postMessage({ type: "state", index });
    }, located.roots, () => this.deckForPresentation(key, located.deckPath));
    await session.start();
    this.sessions.set(key, session);
    if (presenter) this.attachPresenter(key, session, parsed.deck);
    await vscode.env.openExternal(vscode.Uri.parse(session.url("/audience")));
  }

  private attachPresenter(key: string, session: PresentationServer, deck: Deck): vscode.WebviewPanel {
    const current = this.presenterPanels.get(key);
    if (current) {
      this.postPresenterDeck(current, session, deck, true);
      return current;
    }
    const presenterPanel = vscode.window.createWebviewPanel("slidepix.presenter", "SlidePix Presenter", vscode.ViewColumn.Beside, { enableScripts: true, retainContextWhenHidden: true });
    this.presenterPanels.set(key, presenterPanel);
    presenterPanel.webview.html = presenterHtml(session, deck, session.slideIndex);
    presenterPanel.webview.onDidReceiveMessage((message: { command?: "next" | "previous" | "first" | "last" | "skip" | "skip-slide" | "show"; index?: number }) => {
      if (message.command === "show" && Number.isInteger(message.index)) session.show(message.index!);
      else if (message.command === "next" || message.command === "previous" || message.command === "skip-slide") session.control(message.command);
      else if (message.command === "first" || message.command === "last" || message.command === "skip") session.command(message.command);
    });
    presenterPanel.onDidDispose(() => { if (this.presenterPanels.get(key) === presenterPanel) this.presenterPanels.delete(key); });
    return presenterPanel;
  }

  private updatePanels(document: vscode.TextDocument): void {
    const key = document.uri.toString();
    const pendingInternal = this.internalWrites.get(key) ?? 0;
    if (pendingInternal > 0) this.internalWrites.set(key, pendingInternal - 1);
    const disk = this.readDiskText(document);
    const previousDocument = this.lastDocumentText.get(key);
    this.lastDocumentText.set(key, document.getText());
    const external = deckChangeIsExternal(pendingInternal > 0, Boolean(this.live?.isLive(document)), document.getText(), disk, this.lastKnownDisk.get(key), previousDocument);
    if (disk !== undefined && normalizedDeckText(disk) === normalizedDeckText(document.getText())) this.rememberDisk(document, disk);
    const session = this.sessions.get(key);
    if (session?.isRunning()) {
      const parsed = parseDeckText(document.getText());
      if (parsed.ok) session.deck = parsed.deck;
      this.schedulePresentationReload(key);
    }
    this.live?.documentChanged(document);
    this.publishWarnings(document);
    void this.projectBibliography(document);
    const set = this.panels.get(key);
    if (!set) return;
    for (const panel of set) this.postDeck(document, panel, external);
    if (external) this.announceExternalChange(document);
  }

  private schedulePresentationReload(key: string, immediate = false): void {
    const session = this.sessions.get(key);
    if (!session?.isRunning()) return;
    const pending = this.presentationReloads.get(key);
    if (pending) clearTimeout(pending);
    const reload = () => {
      this.presentationReloads.delete(key);
      if (!session.isRunning()) return;
      session.reloadAudience();
      this.refreshPresenter(key);
    };
    if (immediate) reload();
    else this.presentationReloads.set(key, setTimeout(reload, 400));
  }

  private async deckForPresentation(key: string, deckPath: string): Promise<Deck | undefined> {
    const open = vscode.workspace.textDocuments.find((item) => item.uri.toString() === key);
    const buffer = open ? parseDeckText(open.getText()) : undefined;
    let saved: Deck | undefined;
    try {
      const bytes = await vscode.workspace.fs.readFile(vscode.Uri.file(deckPath));
      const parsed = parseDeckText(Buffer.from(bytes).toString("utf8"));
      if (parsed.ok) saved = parsed.deck;
    } catch { /* the deck may not be on disk yet */ }
    if (open?.isDirty && buffer?.ok) return buffer.deck;
    return saved ?? (buffer?.ok ? buffer.deck : undefined);
  }

  private postEditorSettings(): void {
    const message = editorSettingsMessage();
    for (const set of this.panels.values()) for (const panel of set) void panel.webview.postMessage(message);
  }

  private postDeck(document: vscode.TextDocument, panel: vscode.WebviewPanel, external = false, reloaded = false): void {
    const text = document.getText();
    const parsed = parseDeckText(text);
    const revision = revisionForText(text);
    const located = this.paths(document);
    const assetUri = panel.webview.asWebviewUri(vscode.Uri.file(deckAssetDirectory(located.deckPath))).toString();
    const linkedUri = panel.webview.asWebviewUri(vscode.Uri.file(path.dirname(located.deckPath))).toString();
    const flags = this.historyState(document.uri);
    const message: HostToWebviewMessage = parsed.ok
      ? { version: 2, type: "deck", text, deck: parsed.deck, revision, uri: assetUri, linkedUri, ...flags, ...(external ? { external: true } : {}), ...(reloaded ? { reloaded: true } : {}) }
      : { version: 2, type: "invalidDeck", text, revision, message: parsed.message, gitConflict: hasGitConflictMarkers(text), uri: assetUri, linkedUri };
    void panel.webview.postMessage(message);
    if (parsed.ok) void this.postBibliography(document, panel, parsed.deck);
  }

  private rememberDisk(document: vscode.TextDocument, text: string): void {
    if (document.uri.scheme !== "file") return;
    this.lastKnownDisk.set(document.uri.toString(), text);
  }

  private readDiskText(document: vscode.TextDocument): string | undefined {
    if (document.uri.scheme !== "file") return undefined;
    try {
      return readFileSync(document.uri.fsPath, "utf8");
    } catch {
      return undefined;
    }
  }

  private watchDeckFile(document: vscode.TextDocument): void {
    const key = document.uri.toString();
    if (this.deckWatchers.has(key) || document.uri.scheme !== "file") return;
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(path.dirname(document.uri.fsPath)), path.basename(document.uri.fsPath)));
    const refresh = () => { void this.adoptDiskDeck(document); };
    watcher.onDidChange(refresh);
    watcher.onDidCreate(refresh);
    this.deckWatchers.set(key, watcher);
  }

  private async adoptDiskDeck(document: vscode.TextDocument): Promise<void> {
    if (document.uri.scheme !== "file" || this.live?.isLive(document)) return;
    let disk = "";
    try {
      disk = Buffer.from(await vscode.workspace.fs.readFile(document.uri)).toString("utf8");
    } catch {
      return;
    }
    if (normalizedDeckText(disk) === normalizedDeckText(document.getText())) {
      this.rememberDisk(document, disk);
      return;
    }
    if (!diskWriteIsExternal(document.getText(), disk, this.lastKnownDisk.get(document.uri.toString()))) return;
    const parsed = parseDeckText(disk);
    const key = document.uri.toString();
    const set = this.panels.get(key);
    if (!set) return;
    if (!parsed.ok) {
      this.announceExternalChange(document);
      return;
    }
    const revision = revisionForText(disk);
    for (const panel of set) {
      const located = this.paths(document);
      const assetUri = panel.webview.asWebviewUri(vscode.Uri.file(deckAssetDirectory(located.deckPath))).toString();
      const linkedUri = panel.webview.asWebviewUri(vscode.Uri.file(path.dirname(located.deckPath))).toString();
      void panel.webview.postMessage({ version: 2, type: "deck", text: disk, deck: parsed.deck, revision, uri: assetUri, linkedUri, ...this.historyState(document.uri), external: true } satisfies HostToWebviewMessage);
    }
    this.announceExternalChange(document);
  }

  private announceExternalChange(document: vscode.TextDocument): void {
    const key = document.uri.toString();
    if (this.externalNotices.has(key)) return;
    this.externalNotices.add(key);
    void vscode.window.showWarningMessage("Deck modified", "Reload").then((choice) => {
      this.externalNotices.delete(key);
      if (choice === "Reload") void this.reloadDeckFromDisk(document);
    });
  }

  private async reloadDeckFromDisk(document: vscode.TextDocument): Promise<void> {
    if (document.uri.scheme !== "file") {
      this.updatePanels(document);
      return;
    }
    let disk = "";
    try {
      disk = Buffer.from(await vscode.workspace.fs.readFile(document.uri)).toString("utf8");
    } catch (error) {
      this.log(`could not reload deck from disk: ${error instanceof Error ? error.message : String(error)}`, "error");
      return;
    }
    if (disk.replaceAll("\r\n", "\n") !== document.getText().replaceAll("\r\n", "\n")) {
      const applied = await this.applyInternal(document, disk, revisionForText(document.getText()));
      if (!applied) {
        this.log("reloadDeck could not replace the dirty document with the file on disk", "warn");
        return;
      }
    }
    const set = this.panels.get(document.uri.toString());
    if (set) for (const panel of set) this.postDeck(document, panel, false, true);
  }

  private noteInternalWrite(document: vscode.TextDocument): void {
    const key = document.uri.toString();
    this.internalWrites.set(key, (this.internalWrites.get(key) ?? 0) + 1);
  }

  private async applyInternal(document: vscode.TextDocument, text: string, baseRevision: string): Promise<boolean> {
    this.noteInternalWrite(document);
    const applied = await replaceDocument(document, text, baseRevision);
    if (!applied) {
      const key = document.uri.toString();
      const pending = (this.internalWrites.get(key) ?? 1) - 1;
      if (pending > 0) this.internalWrites.set(key, pending);
      else this.internalWrites.delete(key);
    }
    return applied;
  }

  private stopPresentation(key: string): void {
    const timer = this.presentationReloads.get(key);
    if (timer) clearTimeout(timer);
    this.presentationReloads.delete(key);
    this.sessions.get(key)?.dispose();
    this.sessions.delete(key);
    const presenter = this.presenterPanels.get(key);
    this.presenterPanels.delete(key);
    presenter?.dispose();
  }

  private refreshPresenter(key: string): void {
    const panel = this.presenterPanels.get(key);
    const session = this.sessions.get(key);
    if (!panel || !session) return;
    this.postPresenterDeck(panel, session, session.deck, true);
  }

  private postPresenterDeck(panel: vscode.WebviewPanel, session: PresentationServer, deck: Deck, reload: boolean): void {
    void panel.webview.postMessage({
      type: "deck",
      index: session.slideIndex,
      slides: presenterSlides(deck),
      rev: reload ? Date.now() : undefined
    });
  }

  private async postBibliography(document: vscode.TextDocument, panel: vscode.WebviewPanel, deck: Deck): Promise<void> {
    const located = this.paths(document);
    const source = await readDeckBibliography(located.deckPath, deck.bibliography, located.roots);
    await panel.webview.postMessage({ version: 2, type: "bibliography", source } satisfies HostToWebviewMessage);
    this.watchBibliography(document, panel, deck);
    if (!deck.bibliography.source && source) void this.importBibliographySource(document, source);
  }

  private watchBibliography(document: vscode.TextDocument, panel: vscode.WebviewPanel, deck: Deck): void {
    const key = document.uri.toString();
    this.bibliographyWatchers.get(key)?.dispose();
    this.bibliographyWatchers.delete(key);
    const file = deck.bibliography.file.trim();
    if (!file) return;
    const located = this.paths(document);
    let absolute: string;
    try {
      absolute = resolveContainedMediaPathSync(located.deckPath, file, deck.bibliography.storage, located.roots);
    } catch {
      return;
    }
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(path.dirname(absolute)), path.basename(absolute)));
    const refresh = () => { void this.adoptBibliographyFile(document, panel); };
    watcher.onDidChange(refresh);
    watcher.onDidCreate(refresh);
    this.bibliographyWatchers.set(key, watcher);
  }

  private async adoptBibliographyFile(document: vscode.TextDocument, panel: vscode.WebviewPanel): Promise<void> {
    const parsed = parseDeckText(document.getText());
    if (!parsed.ok || !parsed.deck.bibliography.file.trim()) return;
    let text = "";
    try {
      const located = this.paths(document);
      const absolute = await resolveContainedMediaPath(located.deckPath, parsed.deck.bibliography.file, parsed.deck.bibliography.storage, located.roots);
      text = Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.file(absolute))).toString("utf8");
    } catch {
      return;
    }
    if (text === parsed.deck.bibliography.source) {
      await this.postBibliography(document, panel, parsed.deck);
      return;
    }
    await this.importBibliographySource(document, text);
  }

  private async importBibliographySource(document: vscode.TextDocument, source: string): Promise<void> {
    const key = document.uri.toString();
    if (this.bibliographyImports.has(key)) return;
    const baseText = document.getText();
    const parsed = parseDeckText(baseText);
    if (!parsed.ok || parsed.deck.bibliography.source === source) return;
    parsed.deck.bibliography.source = source;
    this.bibliographyImports.add(key);
    try {
      const applied = await this.applyInternal(document, serializeDeck(parsed.deck), revisionForText(baseText));
      if (applied) {
        this.recordHistory(document.uri, baseText, document.getText());
        const file = parsed.deck.bibliography.file;
        this.bibliographyBaselines.set(key, { source, fileKey: `${parsed.deck.bibliography.storage}:${file}` });
        this.bibliographyImportFailed.delete(key);
      } else {
        this.bibliographyImportFailed.add(key);
        this.warnBibliography(document, "SlidePix could not import the bibliography file, so it left that file unchanged.");
      }
    } finally {
      this.bibliographyImports.delete(key);
    }
  }

  private async projectBibliography(document: vscode.TextDocument): Promise<void> {
    const key = document.uri.toString();
    if (this.bibliographyImports.has(key)) return;
    const parsed = parseDeckText(document.getText());
    if (!parsed.ok) return;
    const bib = parsed.deck.bibliography;
    if (!bib.source || !bib.file.trim()) return;
    const located = this.paths(document);
    const fileKey = `${bib.storage}:${bib.file}`;
    let disk: string | null = null;
    let missing = false;
    try {
      const absolute = await resolveContainedMediaPath(located.deckPath, bib.file, bib.storage, located.roots);
      disk = Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.file(absolute))).toString("utf8");
    } catch (error) {
      if (error instanceof MediaEscapeError) {
        if (!this.bibliographyDivergenceNotified.has(key)) {
          this.bibliographyDivergenceNotified.add(key);
          this.warnBibliography(document, "The bibliography file points outside the allowed folder, so SlidePix left it unchanged.");
        }
        return;
      }
      missing = true;
    }
    const plan = planBibliographyWrite({
      baseline: this.bibliographyBaselines.get(key),
      source: bib.source,
      fileKey,
      disk,
      missing,
      importFailed: this.bibliographyImportFailed.has(key)
    });
    this.bibliographyBaselines.set(key, plan.baseline);
    if (plan.clearImportFailure) this.bibliographyImportFailed.delete(key);
    if (plan.action === "remember" || plan.action === "skip") return;
    if (plan.action === "diverged") {
      if (!this.bibliographyDivergenceNotified.has(key)) {
        this.bibliographyDivergenceNotified.add(key);
        this.warnBibliography(document, plan.message ?? "The bibliography file on disk differs from this deck, so SlidePix kept the deck text and left the file unchanged.");
      }
      return;
    }
    this.bibliographyDivergenceNotified.delete(key);
    try {
      if (bib.storage === "embedded") {
        const reference = await storeEmbeddedBytes(located.deckPath, Buffer.from(bib.source, "utf8"), path.basename(bib.file), "");
        if (reference === bib.file) return;
        const latestText = document.getText();
        const latest = parseDeckText(latestText);
        if (!latest.ok || latest.deck.bibliography.source !== bib.source) return;
        latest.deck.bibliography.file = reference;
        latest.deck.bibliography.storage = "embedded";
        if (await this.applyInternal(document, serializeDeck(latest.deck), revisionForText(latestText))) {
          this.recordHistory(document.uri, latestText, document.getText());
          this.bibliographyBaselines.set(key, { source: bib.source, fileKey: `embedded:${reference}` });
        }
        return;
      }
      const target = await resolveContainedMediaPath(located.deckPath, bib.file, "linked", located.roots).catch((error: unknown) => {
        if (error instanceof MediaMissingError) return undefined;
        throw error;
      });
      const destination = target ?? resolveMediaPath(located.deckPath, bib.file, "linked", located.roots);
      await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(destination)));
      await vscode.workspace.fs.writeFile(vscode.Uri.file(destination), Buffer.from(bib.source, "utf8"));
    } catch (error) {
      const message = error instanceof Error ? `Could not update the bibliography file: ${error.message}` : "Could not update the bibliography file.";
      this.warnBibliography(document, message);
    }
  }

  private warnBibliography(document: vscode.TextDocument, message: string): void {
    this.log(message, "warn");
    this.postTo(document, { version: 2, type: "notify", notificationId: `bibliography:${document.uri.toString()}`, status: "error", message });
  }

  private async receive(document: vscode.TextDocument, panel: vscode.WebviewPanel, message: WebviewToHostMessage): Promise<void> {
    if (!message || message.version !== 2) {
      this.log(`rejected webview message version ${message && "version" in message ? String(message.version) : "missing"}`, "error");
      panel.webview.html = this.webviewHtml(panel.webview);
      return;
    }
    if (message.type !== "replaceDocument") {
      const detail = message.type === "command" ? `command ${message.command}` : message.type;
      this.log(`<- ${detail}`);
    }
    if (message.type === "ready") {
      this.postDeck(document, panel);
      void panel.webview.postMessage(editorSettingsMessage());
      void panel.webview.postMessage({ version: 2, type: "htmlEmbedHost", origin: this.htmlEmbeds.origin(), token: this.htmlEmbeds.token } satisfies HostToWebviewMessage);
      this.live?.announce(document);
      return;
    }
    if (message.type === "htmlEmbedContent") {
      if (typeof message.key !== "string" || !message.key || typeof message.html !== "string") return;
      this.htmlEmbeds.set(message.key, message.html.slice(0, HTML_EMBED_MAX));
      void panel.webview.postMessage({ version: 2, type: "htmlEmbedReady", requestId: message.requestId, key: message.key } satisfies HostToWebviewMessage);
      return;
    }
    if (message.type === "reloadDeck") {
      await this.reloadDeckFromDisk(document);
      return;
    }
    if (message.type === "replaceDocument") {
      const currentText = document.getText();
      const currentRevision = revisionForText(currentText);
      if (message.baseRevision !== currentRevision) {
        await panel.webview.postMessage(editResult(message.requestId, false, currentText, "stale", "The deck changed before this edit could be applied.", this.historyState(document.uri)));
        return;
      }
      const incoming = parseDeckText(message.text);
      if (!incoming.ok) {
        await panel.webview.postMessage(editResult(message.requestId, false, currentText, "invalid", incoming.message, this.historyState(document.uri)));
        return;
      }
      const applied = await this.applyInternal(document, message.text, currentRevision);
      const nextText = document.getText();
      if (applied) this.recordHistory(document.uri, currentText, nextText);
      else this.log("replaceDocument rejected: VS Code did not apply the edit", "warn");
      await panel.webview.postMessage(editResult(message.requestId, applied, nextText, applied ? undefined : "applyFailed", applied ? undefined : "VS Code rejected the document edit.", this.historyState(document.uri)));
      return;
    }
    if (message.type === "history") {
      await this.applyHistory(document, panel, message.command, message.requestId);
      return;
    }
    if (message.type === "versionDiff") {
      const current = document.getText().replaceAll("\r\n", "\n");
      const committed = await readCommittedFile(document.uri.fsPath);
      if (committed.status === "ok") {
        const committedText = committed.text.replaceAll("\r\n", "\n");
        const same = committedText === current;
        await panel.webview.postMessage({
          version: 2,
          type: "versionDiffResult",
          requestId: message.requestId,
          status: same ? "same" : "different",
          ...(same ? {} : { committed: committedText, current })
        } satisfies HostToWebviewMessage);
        return;
      }
      await panel.webview.postMessage({
        version: 2,
        type: "versionDiffResult",
        requestId: message.requestId,
        status: committed.status,
        ...(committed.status === "unavailable" ? { message: committed.message } : {})
      } satisfies HostToWebviewMessage);
      return;
    }
    if (message.type === "presence") return this.live?.presence(document, message);
    if (message.type === "importAsset") {
      if (this.live?.isGuest(document)) return this.importGuestAsset(document, panel, message);
      return this.importAsset(document, panel, message);
    }
    if (message.type === "selectMedia") return this.selectMedia(document, panel, message);
    if (message.type === "linkMedia") return this.resolveMedia(document, panel, message, vscode.Uri.parse(message.uri));
    if (message.type === "embedMedia") {
      if (await this.live?.embedOnHost(document, message.elementIds)) return;
      return this.embedMedia(document, message.elementIds);
    }
    if (message.type === "selectFont") return this.selectFont(panel, message);
    if (message.type === "selectBibliography") return this.selectBibliography(document, panel, message);
    if (message.type === "selectChartData") return this.selectChartData(document, panel, message);
    if (message.type === "readChartData") return this.readChartData(document, panel, message);
    if (message.type === "copyText") {
      await vscode.env.clipboard.writeText(message.text);
      return;
    }
    if (message.type === "embedBibliography") {
      if (await this.live?.embedBibliographyOnHost(document)) return;
      return this.embedBibliography(document);
    }
    if (message.type === "selectManimScript") return this.selectManimScript(document, panel, message);
    if (message.type === "createManimScript") return this.createManimScript(document, panel, message);
    if (message.type === "openManimScript") return this.openManimScript(document, message);
    if (message.type === "listManimScenes") return this.listManimScenes(document, panel, message);
    if (message.type === "renderManim") return this.renderManim(document, panel, message);
    if (message.type === "renderAllManim") return this.renderAllManim(document, panel, message);
    if (message.type === "setupManim") return this.setupManim(document, panel);
    if (message.type === "command") {
      if (message.command === "undo" || message.command === "redo") return this.applyHistory(document, panel, message.command);
      if (message.command === "save") return this.live?.isGuest(document) ? this.live.saveOnHost(document) : void document.save();
      if (message.command === "startLive") return this.live?.start(document);
      if (message.command === "copyLiveInvite") return this.live?.copyInvite(document);
      if (message.command === "stopLive") return this.live?.stop(document);
      if (message.command === "saveLiveCopy") return this.live?.saveCopy(document);
      if (message.command === "configureMcp") return void vscode.commands.executeCommand("slidepix.configureMcp");
      if (message.command === "resolveGitConflict") return void vscode.commands.executeCommand("slidepix.resolveGitConflict");
      if (message.command === "openTextEditor") return void vscode.window.showTextDocument(document, { viewColumn: vscode.ViewColumn.Beside });
      const parsed = parseDeckText(document.getText());
      if (!parsed.ok) return void vscode.window.showErrorMessage(parsed.message);
      if (message.command === "exportPptx" || message.command === "exportWeb" || message.command === "exportProject") await this.live?.ensureAssets(document);
      const located = this.paths(document);
      if (message.command === "exportPptx") return this.runExport(panel, message.requestId, "PowerPoint export", () => exportPptx(this.context, parsed.deck, located.deckPath));
      if (message.command === "exportWeb") return this.runExport(panel, message.requestId, "Web export", () => exportWeb(parsed.deck, located.deckPath));
      if (message.command === "exportProject") return this.runExport(panel, message.requestId, "Project export", () => exportProject(parsed.deck, located.deckPath));
      if (message.command === "present") return this.present(document, false);
      if (message.command === "presenter") return this.present(document, true);
    }
    if (message.type === "saveExport") {
      const destination = await vscode.window.showSaveDialog({
        filters: message.format === "pdf" ? { PDF: ["pdf"] } : { PNG: ["png"] },
        defaultUri: vscode.Uri.file(this.paths(document).deckPath.replace(/\.slidepix\.json$/i, message.format === "pdf" ? ".pdf" : ".png"))
      });
      if (destination) {
        const bytes = Buffer.from(message.data.replace(/^data:[^;]+;base64,/, ""), "base64");
        await vscode.workspace.fs.writeFile(destination, bytes);
        void vscode.window.showInformationMessage(`Exported ${message.format.toUpperCase()}`);
      }
      return;
    }
    if (message.type === "log") {
      const channel = this.getOutputChannel();
      const ts = new Date().toISOString();
      const prefix = message.level === "error" ? "[ERROR]" : message.level === "warn" ? "[WARN] " : "[INFO] ";
      channel.appendLine(`${ts} ${prefix} ${message.message}`);
      if (message.level === "error") channel.show(true);
      return;
    }
  }

  private getOutputChannel(): vscode.OutputChannel {
    if (!this.outputChannel) {
      this.outputChannel = vscode.window.createOutputChannel("SlidePix", { log: true });
      this.context.subscriptions.push(this.outputChannel);
    }
    return this.outputChannel;
  }

  private async runExport(panel: vscode.WebviewPanel, requestId: string | undefined, label: string, exportAction: () => Promise<ExportResult>): Promise<void> {
    try {
      const result = await exportAction();
      if (!requestId) return;
      await panel.webview.postMessage({
        version: 2,
        type: "notify",
        notificationId: requestId,
        status: result.status === "cancelled" ? "dismiss" : result.status,
        message: result.status === "cancelled" ? undefined : result.message
      } satisfies HostToWebviewMessage);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (requestId) {
        await panel.webview.postMessage({ version: 2, type: "notify", notificationId: requestId, status: "error", message: `${label} failed: ${detail}` } satisfies HostToWebviewMessage);
        return;
      }
      throw error;
    }
  }

  private async applyHistory(document: vscode.TextDocument, panel: vscode.WebviewPanel, command: "undo" | "redo", requestId?: string): Promise<void> {
    const currentText = document.getText();
    const previous = this.historyFor(document.uri);
    const step = command === "undo" ? undoDocument(previous, currentText) : redoDocument(previous, currentText);
    let error: string | undefined;
    let stackChanged = false;
    if (!step) error = command === "undo" ? "Nothing to undo." : "Nothing to redo.";
    else if ("error" in step) error = step.error;
    else {
      const snapshot = parseDeckText(step.text);
      if (!snapshot.ok) error = snapshot.message;
      else {
        this.setHistory(document.uri, step.history);
        stackChanged = true;
        const applied = await this.applyInternal(document, step.text, revisionForText(currentText));
        if (!applied) {
          this.setHistory(document.uri, previous);
          stackChanged = false;
          error = "VS Code rejected the document edit.";
        }
      }
    }
    const text = document.getText();
    const parsed = parseDeckText(text);
    const flags = this.historyState(document.uri);
    if (!requestId) {
      if (stackChanged) this.postDeck(document, panel);
      return;
    }
    await panel.webview.postMessage({
      version: 2,
      type: "historyResult",
      requestId,
      command,
      ok: !error && parsed.ok,
      revision: revisionForText(text),
      text,
      deck: parsed.ok ? parsed.deck : undefined,
      error: error ?? (parsed.ok ? undefined : parsed.message),
      ...flags
    } satisfies HostToWebviewMessage);
  }

  private historyFor(uri: vscode.Uri): DocumentHistory {
    return this.histories.get(uri.toString()) ?? emptyDocumentHistory();
  }

  private setHistory(uri: vscode.Uri, history: DocumentHistory): void {
    this.histories.set(uri.toString(), history);
  }

  private recordHistory(uri: vscode.Uri, previousText: string, nextText: string): void {
    this.setHistory(uri, recordDocumentEdit(this.historyFor(uri), previousText, nextText));
  }

  private historyState(uri: vscode.Uri): { canUndo: boolean; canRedo: boolean; edits: HistoryEdit[] } {
    return historyFlags(this.historyFor(uri));
  }

  private mediaRoot(document: vscode.TextDocument): vscode.Uri {
    const located = this.paths(document);
    return vscode.Uri.file(located.roots[0] ?? path.dirname(located.deckPath));
  }

  private paths(document: vscode.TextDocument): { deckPath: string; roots: string[] } {
    const located = this.live?.locate(document);
    if (located) return { deckPath: located.deckPath, roots: located.linkedRoots };
    return { deckPath: document.uri.fsPath, roots: linkedRoots(document) };
  }

  private resourceRoots(document: vscode.TextDocument): vscode.Uri[] {
    const located = this.live?.locate(document);
    if (located) {
      const media = located.linkedRoots[0] ?? path.dirname(located.deckPath);
      return [vscode.Uri.file(path.dirname(located.deckPath)), vscode.Uri.file(media)];
    }
    return workspaceRootUris(document);
  }

  private async importGuestAsset(document: vscode.TextDocument, panel: vscode.WebviewPanel, message: Extract<WebviewToHostMessage, { type: "importAsset" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "assetImported", requestId: message.requestId };
    const bytes = Buffer.from(message.base64, "base64");
    const stored = await this.live?.importAsset(document, bytes, message.name, message.mime);
    if (stored && "reference" in stored) {
      response.reference = stored.reference;
      response.storage = stored.storage;
    } else response.error = stored?.error ?? "Could not upload media.";
    await panel.webview.postMessage(response);
  }

  private async selectFont(panel: vscode.WebviewPanel, message: Extract<WebviewToHostMessage, { type: "selectFont" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "fontSelected", requestId: message.requestId };
    try {
      const families = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: "Finding system fonts…" }, discoverSystemFontFamilies);
      const items = families.map((family) => ({ label: family, description: cssFontFamily(family), family: cssFontFamily(family) }));
      const picked = await vscode.window.showQuickPick(items, {
        title: "SlidePix system font",
        placeHolder: "Type to filter fonts installed on this computer",
        matchOnDescription: true
      });
      response.family = picked?.family;
    } catch (error) {
      response.error = error instanceof Error ? error.message : "Could not discover system fonts";
    }
    await panel.webview.postMessage(response);
  }

  private async importAsset(document: vscode.TextDocument, panel: vscode.WebviewPanel, message: Extract<WebviewToHostMessage, { type: "importAsset" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "assetImported", requestId: message.requestId };
    try {
      const bytes = Buffer.from(message.base64, "base64");
      if (bytes.byteLength > 100 * 1024 * 1024) throw new Error("Media files are limited to 100 MB per import.");
      response.reference = await storeEmbeddedBytes(this.paths(document).deckPath, bytes, message.name, message.mime);
      response.storage = "embedded";
    } catch (error) {
      response.error = error instanceof Error ? error.message : "Could not import asset";
    }
    await panel.webview.postMessage(response);
  }

  private async selectMedia(document: vscode.TextDocument, panel: vscode.WebviewPanel, message: Extract<WebviewToHostMessage, { type: "selectMedia" }>): Promise<void> {
    const filters: Record<string, string[]> = message.kind === "image"
      ? { Images: ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"] }
      : message.kind === "audio"
        ? { Audio: ["mp3", "wav", "ogg", "m4a", "aac", "flac"] }
        : { Videos: ["mp4", "webm", "mov", "m4v", "ogv"] };
    const picked = await vscode.window.showOpenDialog({ canSelectMany: false, canSelectFiles: true, canSelectFolders: false, filters, defaultUri: workspaceRootUris(document)[0] });
    if (!picked?.[0]) return void panel.webview.postMessage({ version: 2, type: "assetImported", requestId: message.requestId } satisfies HostToWebviewMessage);
    await this.resolveMedia(document, panel, message, picked[0]);
  }

  private async resolveMedia(document: vscode.TextDocument, panel: vscode.WebviewPanel, message: Extract<WebviewToHostMessage, { type: "selectMedia" | "linkMedia" }>, uri: vscode.Uri): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "assetImported", requestId: message.requestId };
    try {
      if (uri.scheme !== "file") throw new Error("Only local workspace files can be linked.");
      const kind = mediaKind(uri.fsPath);
      if (kind !== message.kind) throw new Error(`Choose a supported ${message.kind} file.`);
      const stat = await vscode.workspace.fs.stat(uri);
      if (stat.size > 100 * 1024 * 1024) throw new Error("Media files are limited to 100 MB.");
      if (this.live?.isGuest(document)) {
        const bytes = await vscode.workspace.fs.readFile(uri);
        const stored = await this.live.importAsset(document, bytes, path.basename(uri.fsPath), "");
        if ("error" in stored) throw new Error(stored.error);
        response.reference = stored.reference;
        response.storage = stored.storage;
        await panel.webview.postMessage(response);
        return;
      }
      const roots = linkedRoots(document);
      const resolved = path.resolve(uri.fsPath);
      const insideWorkspace = roots.some((root) => isInside(root, resolved));
      if (insideWorkspace) {
        response.reference = path.relative(path.dirname(document.uri.fsPath), resolved).replaceAll(path.sep, "/");
        response.storage = "linked";
      } else {
        const bytes = await vscode.workspace.fs.readFile(uri);
        response.reference = await storeEmbeddedBytes(document.uri.fsPath, bytes, path.basename(uri.fsPath), "");
        response.storage = "embedded";
        void vscode.window.showInformationMessage("The selected file is outside the open workspace, so SlidePix embedded a safe copy.");
      }
    } catch (error) {
      response.error = error instanceof Error ? error.message : "Could not add media";
    }
    await panel.webview.postMessage(response);
  }

  private manimLog(): { channel: vscode.OutputChannel; append: (text: string) => void } {
    const channel = this.getOutputChannel();
    return { channel, append: (text) => channel.append(text) };
  }

  private refuseManim(document: vscode.TextDocument): boolean {
    if (this.live?.canUseManim(document) !== false) return false;
    void vscode.window.showInformationMessage("Manim runs on the host during live collaboration.");
    return true;
  }

  private async manimLaunch(document: vscode.TextDocument) {
    const configured = vscode.workspace.getConfiguration("slidepix").get<string>("manim.executable", "") ?? "";
    const log = this.manimLog();
    log.channel.show(false);
    return ensureManimLaunch(document.uri.fsPath, configured, log.append);
  }

  private async setupManim(document: vscode.TextDocument, panel: vscode.WebviewPanel): Promise<void> {
    const log = this.manimLog();
    log.channel.show(false);
    if (this.refuseManim(document)) return;
    this.log("opening Manim setup");
    const notify = (status: "progress" | "success" | "error" | "dismiss", text?: string) => panel.webview.postMessage({ version: 2, type: "notify", notificationId: "manim-setup", status, message: text } satisfies HostToWebviewMessage);
    await notify("progress", "Choose how to set up Manim");
    try {
      const launch = await promptManimSetup(document.uri.fsPath, (text) => {
        log.append(text);
      });
      this.log(launch ? `Manim setup ready: ${launch.command} ${launch.args.join(" ")}` : "Manim setup finished without a saved launcher");
      await notify(launch ? "success" : "dismiss", launch ? `Manim is ready: ${launch.command}` : undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not set up Manim.";
      this.log(message, "error");
      await notify("error", message);
      void vscode.window.showErrorMessage(message);
    }
  }

  private async selectChartData(document: vscode.TextDocument, panel: vscode.WebviewPanel, message: Extract<WebviewToHostMessage, { type: "selectChartData" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "chartDataReady", requestId: message.requestId };
    try {
      const picked = await vscode.window.showOpenDialog({
        canSelectMany: false,
        canSelectFiles: true,
        canSelectFolders: false,
        filters: { "Chart data": ["csv", "tsv", "txt", "xlsx"] },
        defaultUri: this.mediaRoot(document)
      });
      if (!picked?.[0]) return void panel.webview.postMessage(response);
      await this.answerChartFile(document, response, picked[0], message.storage);
    } catch (error) {
      response.error = error instanceof Error ? error.message : "Could not read the chart file.";
    }
    await panel.webview.postMessage(response);
  }

  private async readChartData(document: vscode.TextDocument, panel: vscode.WebviewPanel, message: Extract<WebviewToHostMessage, { type: "readChartData" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "chartDataReady", requestId: message.requestId };
    try {
      const located = this.paths(document);
      const source = await resolveContainedMediaPath(located.deckPath, message.src, message.storage, located.roots);
      await this.answerChartFile(document, response, vscode.Uri.file(source), message.storage, message.src);
    } catch (error) {
      response.error = error instanceof Error ? error.message : "Could not refresh the chart file.";
    }
    await panel.webview.postMessage(response);
  }

  private async answerChartFile(document: vscode.TextDocument, response: Extract<HostToWebviewMessage, { type: "chartDataReady" }>, uri: vscode.Uri, storage: "linked" | "embedded", knownReference?: string): Promise<void> {
    if (uri.scheme !== "file") throw new Error("Only local files can be used as chart data.");
    const name = path.basename(uri.fsPath);
    if (!/\.(csv|tsv|txt|xlsx)$/i.test(name)) throw new Error("Choose a CSV, TSV, or XLSX file.");
    const stat = await vscode.workspace.fs.stat(uri);
    if (stat.size > 2_000_000) throw new Error("Chart files are limited to 2 MB.");
    const bytes = await vscode.workspace.fs.readFile(uri);
    const located = this.paths(document);
    const resolved = path.resolve(uri.fsPath);
    const inside = located.roots.some((root) => isInside(root, resolved));
    if (knownReference) {
      response.src = knownReference;
      response.storage = storage;
    } else if (storage === "linked" && inside) {
      response.src = relativeDeckReference(located.deckPath, resolved);
      response.storage = "linked";
    } else {
      if (storage === "linked") void vscode.window.showInformationMessage("The selected file is outside the open workspace, so SlidePix embedded a safe copy.");
      response.src = await storeEmbeddedBytes(located.deckPath, bytes, name, "");
      response.storage = "embedded";
    }
    response.name = name;
    response.base64 = Buffer.from(bytes).toString("base64");
  }

  private async selectBibliography(document: vscode.TextDocument, panel: vscode.WebviewPanel, message: Extract<WebviewToHostMessage, { type: "selectBibliography" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "bibliographySelected", requestId: message.requestId };
    try {
      const picked = await vscode.window.showOpenDialog({
        canSelectMany: false,
        canSelectFiles: true,
        canSelectFolders: false,
        filters: { Bibliography: ["bib", "bibtex"] },
        defaultUri: this.mediaRoot(document)
      });
      if (!picked?.[0]) return void panel.webview.postMessage(response);
      const resolved = path.resolve(picked[0].fsPath);
      const located = this.paths(document);
      if (!located.roots.some((root) => isInside(root, resolved))) throw new Error("The bibliography file must stay inside an open workspace root.");
      response.file = relativeDeckReference(located.deckPath, resolved);
      response.source = Buffer.from(await vscode.workspace.fs.readFile(picked[0])).toString("utf8");
    } catch (error) {
      response.error = error instanceof Error ? error.message : "Could not choose the bibliography file.";
    }
    await panel.webview.postMessage(response);
  }

  private async selectManimScript(document: vscode.TextDocument, panel: vscode.WebviewPanel, message: Extract<WebviewToHostMessage, { type: "selectManimScript" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "manimScriptSelected", requestId: message.requestId };
    if (this.refuseManim(document)) { response.error = "Manim runs on the host during live collaboration."; return void panel.webview.postMessage(response); }
    try {
      const picked = await vscode.window.showOpenDialog({
        canSelectMany: false,
        canSelectFiles: true,
        canSelectFolders: false,
        filters: { Python: ["py"] },
        defaultUri: workspaceRootUris(document)[0]
      });
      if (!picked?.[0]) return void panel.webview.postMessage(response);
      const resolved = path.resolve(picked[0].fsPath);
      const roots = linkedRoots(document);
      if (!roots.some((root) => isInside(root, resolved))) throw new Error("Manim scripts must stay inside an open workspace root.");
      response.script = relativeDeckReference(document.uri.fsPath, resolved);
      const listed = await listScenesForScript(document.uri.fsPath, response.script, roots);
      response.scenes = listed.scenes;
    } catch (error) {
      response.error = error instanceof Error ? error.message : "Could not choose a Manim script";
    }
    await panel.webview.postMessage(response);
  }

  private async createManimScript(document: vscode.TextDocument, panel: vscode.WebviewPanel, message: Extract<WebviewToHostMessage, { type: "createManimScript" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "manimScriptCreated", requestId: message.requestId };
    if (this.refuseManim(document)) { response.error = "Manim runs on the host during live collaboration."; return void panel.webview.postMessage(response); }
    let createdPath: string | undefined;
    let linked = false;
    try {
      const created = await createStarterScript(document.uri.fsPath);
      createdPath = created.absolutePath;
      response.script = created.reference;
      response.scene = created.scene;
      response.scenes = created.scenes;
      const baseText = document.getText();
      const baseRevision = revisionForText(baseText);
      const parsed = parseDeckText(baseText);
      if (!parsed.ok) throw new Error(parsed.message);
      applyManimScript(parsed.deck, message.elementId, created.reference, created.scene);
      if (!await this.applyInternal(document, serializeDeck(parsed.deck), baseRevision)) {
        throw new Error("The deck changed before the starter script could be linked.");
      }
      linked = true;
      this.recordHistory(document.uri, baseText, document.getText());
      await vscode.window.showTextDocument(vscode.Uri.file(created.absolutePath), { viewColumn: vscode.ViewColumn.Beside });
    } catch (error) {
      if (createdPath && !linked) await deleteManimScript(createdPath).catch(() => undefined);
      response.error = error instanceof Error ? error.message : "Could not create a Manim script";
    }
    await panel.webview.postMessage(response);
  }

  private async openManimScript(document: vscode.TextDocument, message: Extract<WebviewToHostMessage, { type: "openManimScript" }>): Promise<void> {
    if (this.refuseManim(document)) return;
    try {
      const absolutePath = resolveMediaPath(document.uri.fsPath, message.script, "linked", linkedRoots(document));
      await vscode.window.showTextDocument(vscode.Uri.file(absolutePath), { viewColumn: vscode.ViewColumn.Beside });
    } catch (error) {
      void vscode.window.showErrorMessage(error instanceof Error ? error.message : "Could not open the Manim script.");
    }
  }

  private async listManimScenes(document: vscode.TextDocument, panel: vscode.WebviewPanel, message: Extract<WebviewToHostMessage, { type: "listManimScenes" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "manimScenesListed", requestId: message.requestId };
    if (this.refuseManim(document)) { response.error = "Manim runs on the host during live collaboration."; return void panel.webview.postMessage(response); }
    try {
      const listed = await listScenesForScript(document.uri.fsPath, message.script, linkedRoots(document));
      response.scenes = listed.scenes;
      response.contentFingerprint = listed.contentFingerprint;
    } catch (error) {
      response.error = error instanceof Error ? error.message : "Could not inspect the Manim script";
    }
    await panel.webview.postMessage(response);
  }

  private async renderManim(document: vscode.TextDocument, panel: vscode.WebviewPanel, message: Extract<WebviewToHostMessage, { type: "renderManim" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "manimRenderResult", requestId: message.requestId, ok: false, elementId: message.elementId };
    if (this.refuseManim(document)) { response.error = "Manim runs on the host during live collaboration."; return void panel.webview.postMessage(response); }
    const notify = async (status: "progress" | "success" | "error" | "dismiss", text?: string, progress?: number, elementId?: string, elementProgress?: number) => {
      await panel.webview.postMessage({ version: 2, type: "notify", notificationId: message.requestId, status, message: text, progress, elementId, elementProgress } satisfies HostToWebviewMessage);
    };
    await notify("progress", "Rendering Manim…", 0, message.elementId, 0);
    try {
      const rendered = await this.renderManimElements(document, [message.elementId], (update) => {
        void notify("progress", `Rendering ${update.label}… ${update.percent}%`, update.overall, update.elementId, update.percent);
      });
      if (rendered.cancelled) throw new ManimCancelled();
      if (rendered.error) throw new Error(rendered.error);
      const one = rendered.results[0];
      if (!one) throw new Error("Manim element not found.");
      response.ok = true;
      response.settingsFingerprint = one.settingsFingerprint;
      await notify("success", "Manim render complete.");
    } catch (error) {
      if (error instanceof ManimCancelled) {
        await notify("dismiss");
        response.error = error.message;
      } else {
        response.error = error instanceof Error ? error.message : "Manim render failed.";
        await notify("error", response.error);
      }
    }
    await panel.webview.postMessage(response);
  }

  private async renderAllManim(document: vscode.TextDocument, panel: vscode.WebviewPanel, message: Extract<WebviewToHostMessage, { type: "renderAllManim" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "manimRenderAllResult", requestId: message.requestId, ok: false, rendered: 0, skipped: 0 };
    if (this.refuseManim(document)) { response.error = "Manim runs on the host during live collaboration."; return void panel.webview.postMessage(response); }
    const parsed = parseDeckText(document.getText());
    if (!parsed.ok) {
      response.error = parsed.message;
      await panel.webview.postMessage(response);
      return;
    }
    const ready: string[] = [];
    let skipped = 0;
    for (const slide of parsed.deck.slides) {
      for (const element of slide.elements) {
        if (element.type !== "manim") continue;
        if (element.script?.trim() && element.scene?.trim()) ready.push(element.id);
        else skipped += 1;
      }
    }
    response.skipped = skipped;
    this.log(`render all: ${ready.length} ready, ${skipped} skipped`);
    await panel.webview.postMessage({ version: 2, type: "notify", notificationId: message.requestId, status: "progress", message: ready.length ? `Rendering ${ready.length} Manim scene${ready.length === 1 ? "" : "s"}…` : "No Manim scenes to render", progress: 0 } satisfies HostToWebviewMessage);
    if (!ready.length) {
      response.error = skipped ? "No Manim element has both a script and a scene." : "This deck has no Manim elements.";
      await panel.webview.postMessage(response);
      return;
    }
    try {
      const rendered = await this.renderManimElements(document, ready, (update) => {
        void panel.webview.postMessage({ version: 2, type: "notify", notificationId: message.requestId, status: "progress", message: `Rendering ${update.total} Manim scenes… ${update.overall}%`, progress: update.overall, elementId: update.elementId, elementProgress: update.percent } satisfies HostToWebviewMessage);
      });
      response.rendered = rendered.results.length;
      response.results = rendered.results;
      response.ok = !rendered.cancelled && !rendered.error;
      if (rendered.cancelled) response.error = "Manim render cancelled.";
      else if (rendered.error) response.error = rendered.error;
    } catch (error) {
      response.error = error instanceof Error ? error.message : "Manim render failed.";
      response.rendered = 0;
    }
    await panel.webview.postMessage(response);
  }

  private async renderManimElements(document: vscode.TextDocument, elementIds: string[], onSceneProgress?: (update: { elementId: string; index: number; total: number; percent: number; overall: number; label: string }) => void): Promise<{ results: { elementId: string; settingsFingerprint: string }[]; cancelled: boolean; error?: string }> {
    const renderKey = document.uri.toString();
    if (this.manimRenderInFlight.has(renderKey)) throw new Error("A Manim render is already running.");
    this.manimRenderInFlight.add(renderKey);
    const stagedAssets: StagedAsset[] = [];
    let published = false;
    try {
    const log = this.manimLog();
    log.channel.show(true);
    const launch = await this.manimLaunch(document);
    if (!launch) return { results: [], cancelled: false, error: "Manim setup was dismissed." };
    const started = parseDeckText(document.getText());
    if (!started.ok) return { results: [], cancelled: false, error: started.message };
    const jobs = elementIds.flatMap((elementId) => {
      const located = findManimElement(started.deck, elementId);
      if (!located) return [];
      const ownSource = located.element.outputMedia?.src;
      return [{
        elementId,
        located,
        label: located.element.scene || located.element.script || elementId,
        shareKey: manimSettingsFingerprint(located.element),
        ownStem: ownSource ? path.basename(ownSource).replace(/\.[^.]+$/, "") : undefined
      }];
    });
    if (!jobs.length) return { results: [], cancelled: false, error: "Manim element not found." };
    const located = this.paths(document);
    const deckName = manimDeckStem(located.deckPath);
    const sharedKeys = new Set(jobs.map((job) => job.shareKey));
    const basenames = assignManimBasenames(jobs.map((job) => ({
      id: job.elementId,
      deckName,
      scene: job.located.element.scene,
      ownStem: job.ownStem,
      shareKey: job.shareKey
    })), takenManimOutputStems(started.deck, "", sharedKeys));
    const representatives = jobs.filter((job, index) => jobs.findIndex((other) => other.shareKey === job.shareKey) === index);
    const results: { elementId: string; settingsFingerprint: string }[] = [];
    const failures: string[] = [];
    let cancelled = false;
    const percents = representatives.map(() => 0);
    let reportedOverall = 0;
    try {
    await vscode.window.withProgress({
      location: vscode.ProgressLocation.Notification,
      title: "Rendering Manim",
      cancellable: true
    }, async (progress, token) => {
      const signal = abortFrom(token);
      const cores = manimRenderConcurrency(representatives.length);
      progress.report({ message: representatives.length > 1 ? `${representatives.length} scenes on ${cores} cores` : representatives[0]!.label });
      const settled = await mapWithConcurrency(representatives, cores, async (job, index) => {
        if (signal.aborted) return { cancelled: true as const };
        const outputBasename = basenames.get(job.elementId);
        const group = jobs.filter((item) => item.shareKey === job.shareKey);
        log.append(`\n--- ${job.label} ---\n`);
        try {
          const rendered = await runManimRender({
            deckPath: located.deckPath,
            element: job.located.element,
            launch,
            allowedLinkedRoots: located.roots,
            outputBasename,
            hooks: {
              signal,
              onStart: (pid) => log.append(`[${job.label}] process ${pid}\n`),
              onOutput: (text) => {
                for (const line of text.split("\n")) if (line) log.append(`[${job.label}] ${line}\n`);
              },
              onProgress: (percent) => {
                percents[index] = percent;
                const overall = Math.round(percents.reduce((sum, value) => sum + value, 0) / representatives.length);
                const delta = overall - reportedOverall;
                if (delta > 0) progress.report({ increment: delta, message: `${job.label} ${percent}%` });
                reportedOverall = Math.max(reportedOverall, overall);
                for (const member of group) {
                  onSceneProgress?.({ elementId: member.elementId, index, total: representatives.length, percent, overall, label: member.label });
                }
              }
            }
          });
          const staged = await stageRenderedAsset(located.deckPath, rendered.bytes, rendered.fileName);
          stagedAssets.push(staged);
          log.append(`[${job.label}] Staged ${staged.reference}\n`);
          return { ok: true as const, elementId: job.elementId, shareKey: job.shareKey, embeddedReference: staged.reference, settingsFingerprint: rendered.settingsFingerprint, staged };
        } catch (error) {
          if (error instanceof ManimCancelled || signal.aborted) return { cancelled: true as const };
          const message = error instanceof Error ? error.message : "Manim render failed.";
          log.append(`[${job.label}] ${message}\n`);
          return { ok: false as const, label: job.label, message };
        }
      });
      const succeeded = settled.flatMap((item) => "ok" in item && item.ok ? [item] : []);
      for (const item of settled) {
        if ("cancelled" in item) cancelled = true;
        if ("ok" in item && !item.ok) failures.push(`${item.label}: ${item.message}`);
      }
      if (!succeeded.length) return;
      const latestText = document.getText();
      const latestRevision = revisionForText(latestText);
      const latest = parseDeckText(latestText);
      if (!latest.ok) throw new Error(latest.message);
      const applied: { elementId: string; settingsFingerprint: string }[] = [];
      for (const item of succeeded) {
        const ids = manimElementIdsWithShareKey(latest.deck, item.shareKey);
        const ordered = ids.includes(item.elementId) ? [item.elementId, ...ids.filter((id) => id !== item.elementId)] : ids;
        for (const elementId of ordered) {
          applyManimRender(latest.deck, elementId, item.embeddedReference);
          applied.push({ elementId, settingsFingerprint: item.settingsFingerprint });
        }
      }
      if (!await this.applyInternal(document, serializeDeck(latest.deck), latestRevision)) {
        throw new Error("The deck changed while Manim was rendering. Retry after reviewing the latest deck.");
      }
      for (const staged of stagedAssets) await publishStagedAsset(staged);
      published = true;
      this.recordHistory(document.uri, latestText, document.getText());
      results.push(...applied);
    });
    } catch (error) {
      if (error instanceof ManimCancelled) cancelled = true;
      else failures.push(error instanceof Error ? error.message : "Manim render failed.");
    }
    return { results, cancelled, error: failures.length ? failures.join("\n") : undefined };
    } finally {
      if (!published) await Promise.all(stagedAssets.map((staged) => discardStagedAsset(staged)));
      this.manimRenderInFlight.delete(renderKey);
    }
  }

  private async embedBibliography(document: vscode.TextDocument): Promise<void> {
    const baseText = document.getText();
    const baseRevision = revisionForText(baseText);
    const parsed = parseDeckText(baseText);
    if (!parsed.ok) return void vscode.window.showErrorMessage(parsed.message);
    const bib = parsed.deck.bibliography;
    if (bib.storage === "embedded" && bib.file.trim()) return void vscode.window.showInformationMessage("The bibliography is already embedded.");
    if (!bib.file.trim() && !bib.source) return void vscode.window.showInformationMessage("Choose a bibliography file first.");
    try {
      const located = this.paths(document);
      let text = bib.source;
      if (!text && bib.file.trim()) {
        text = Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.file(await resolveContainedMediaPath(located.deckPath, bib.file, bib.storage, located.roots)))).toString("utf8");
      }
      const baseName = path.basename(bib.file.trim() || "references.bib");
      const name = /\.bib(?:tex)?$/i.test(baseName) ? baseName : `${baseName}.bib`;
      bib.file = await storeEmbeddedBytes(located.deckPath, Buffer.from(text, "utf8"), name, "text/x-bibtex");
      bib.storage = "embedded";
      bib.source = text;
      if (!await this.applyInternal(document, serializeDeck(parsed.deck), baseRevision)) {
        return void vscode.window.showWarningMessage("The deck changed while the bibliography was being embedded. No document changes were applied.");
      }
      this.recordHistory(document.uri, baseText, document.getText());
      void vscode.window.showInformationMessage(`Embedded the bibliography in ${path.basename(deckAssetDirectory(this.paths(document).deckPath))}.`);
    } catch (error) {
      void vscode.window.showErrorMessage(error instanceof Error ? `Could not embed the bibliography: ${error.message}` : "Could not embed the bibliography.");
    }
  }

  private async embedMedia(document: vscode.TextDocument, elementIds?: string[]): Promise<void> {
    const baseText = document.getText();
    const baseRevision = revisionForText(baseText);
    const parsed = parseDeckText(baseText);
    if (!parsed.ok) return void vscode.window.showErrorMessage(parsed.message);
    try {
      const wanted = elementIds?.length ? new Set(elementIds) : undefined;
      const located = this.paths(document);
      let count = 0;
      for (const slide of parsed.deck.slides) {
        if (!wanted && slide.backgroundImage?.storage === "linked") {
          const source = await resolveContainedMediaPath(located.deckPath, slide.backgroundImage.src, "linked", located.roots);
          const bytes = await vscode.workspace.fs.readFile(vscode.Uri.file(source));
          slide.backgroundImage.src = await storeEmbeddedBytes(located.deckPath, bytes, path.basename(source), "");
          slide.backgroundImage.storage = "embedded";
          count += 1;
        }
        for (const element of slide.elements) {
          if ((element.type !== "image" && element.type !== "video" && element.type !== "audio") || element.storage !== "linked" || (wanted && !wanted.has(element.id))) continue;
          const source = await resolveContainedMediaPath(located.deckPath, element.src, "linked", located.roots);
          const bytes = await vscode.workspace.fs.readFile(vscode.Uri.file(source));
          element.src = await storeEmbeddedBytes(located.deckPath, bytes, path.basename(source), "");
          element.storage = "embedded";
          count += 1;
        }
      }
      if (!count) return void vscode.window.showInformationMessage("No linked media needed embedding.");
      if (!await this.applyInternal(document, serializeDeck(parsed.deck), baseRevision)) {
        return void vscode.window.showWarningMessage("The deck changed while media was being embedded. No document changes were applied; retry Embed after reviewing the latest deck.");
      }
      this.recordHistory(document.uri, baseText, document.getText());
      void vscode.window.showInformationMessage(`Embedded ${count} media element${count === 1 ? "" : "s"} in ${path.basename(deckAssetDirectory(this.paths(document).deckPath))}.`);
    } catch (error) {
      void vscode.window.showErrorMessage(error instanceof Error ? `Could not embed media: ${error.message}` : "Could not embed media.");
    }
  }

  reloadWebviews(): void {
    const cacheBust = String(Date.now());
    for (const set of this.panels.values()) {
      for (const panel of set) panel.webview.html = this.webviewHtml(panel.webview, cacheBust);
    }
  }

  private webviewHtml(webview: vscode.Webview, cacheBust?: string): string {
    const nonce = crypto.randomUUID().replaceAll("-", "");
    const suffix = cacheBust ? `?v=${cacheBust}` : "";
    const script = `${webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, "media", "webview.js"))}${suffix}`;
    const style = `${webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, "media", "webview.css"))}${suffix}`;
    const media = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, "media"));
    return `<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data: blob:; media-src ${webview.cspSource} blob:; font-src ${webview.cspSource}; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src ${webview.cspSource} data: blob:; frame-src http://127.0.0.1:* http://localhost:* https://www.youtube.com https://youtube.com https://www.youtube-nocookie.com https://youtube-nocookie.com;"><link rel="stylesheet" href="${style}"></head><body data-media="${media}"><script nonce="${nonce}" type="module" src="${script}"></script></body></html>`;
  }

  private publishWarnings(document: vscode.TextDocument): void {
    if (!document.uri.fsPath.endsWith(".slidepix.json")) return;
    const parsed = parseDeckText(document.getText());
    if (!parsed.ok) {
      this.diagnostics.delete(document.uri);
      return;
    }
    const diagnostics = deckWarnings(parsed.deck)
      .filter((warning) => !this.dismissedWarnings.has(warning.key))
      .map((warning) => {
        const diagnostic = new vscode.Diagnostic(new vscode.Range(0, 0, 0, 1), warning.message, vscode.DiagnosticSeverity.Warning);
        diagnostic.source = "SlidePix";
        diagnostic.code = warning.key;
        return diagnostic;
      });
    this.diagnostics.set(document.uri, diagnostics);
  }
}

function manimElementIdsWithShareKey(deck: Deck, shareKey: string): string[] {
  const ids: string[] = [];
  for (const slide of deck.slides) {
    for (const element of slide.elements) {
      if (element.type === "manim" && manimSettingsFingerprint(element) === shareKey) ids.push(element.id);
    }
  }
  return ids;
}

function safeExtension(name: string, mime: string): string {
  const fromName = path.extname(name).toLowerCase();
  if (/^\.[a-z0-9]{1,8}$/.test(fromName)) return fromName;
  const known: Record<string, string> = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp", "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov", "audio/mpeg": ".mp3", "audio/wav": ".wav", "audio/ogg": ".ogg", "audio/mp4": ".m4a", "audio/aac": ".aac", "audio/flac": ".flac" };
  return known[mime] ?? ".bin";
}

function abortFrom(token: vscode.CancellationToken): AbortSignal {
  const controller = new AbortController();
  if (token.isCancellationRequested) controller.abort();
  token.onCancellationRequested(() => controller.abort());
  return controller.signal;
}

export async function storeEmbeddedBytes(deckPath: string, bytes: Uint8Array, name: string, mime: string): Promise<string> {
  const hash = createHash("sha256").update(bytes).digest("hex");
  const reference = `${hash}${safeExtension(name, mime)}`;
  const directory = vscode.Uri.file(deckAssetDirectory(deckPath));
  await vscode.workspace.fs.createDirectory(directory);
  await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(directory, reference), bytes);
  return reference;
}

export function replaceDocument(document: vscode.TextDocument, text: string, baseRevision: string): Promise<boolean> {
  return enqueueDocumentEdit(document.uri.toString(), async () => {
    if (revisionForText(document.getText()) !== baseRevision) return false;
    const end = document.lineAt(Math.max(0, document.lineCount - 1)).range.end;
    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, new vscode.Range(new vscode.Position(0, 0), end), text);
    return vscode.workspace.applyEdit(edit);
  });
}

async function reopenUnsyncedEditor(tab: vscode.Tab): Promise<void> {
  if (!(tab.input instanceof vscode.TabInputCustom)) return;
  const { uri, viewType } = tab.input;
  const head = await vscode.workspace.fs.readFile(uri).then((bytes) => bytes.subarray(0, 3));
  const encoding = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? "utf8bom" : "utf8";
  // An explicit encoding routes through the workbench file resolve, which is
  // what synchronizes a model Cursor opened without extension-host sync.
  await vscode.workspace.openTextDocument(uri, { encoding });
  const current = vscode.window.tabGroups.all.flatMap((group) => group.tabs).find((candidate) =>
    candidate.input instanceof vscode.TabInputCustom && candidate.input.viewType === viewType && candidate.input.uri.toString() === uri.toString() && candidate.group.viewColumn === tab.group.viewColumn);
  if (current) await vscode.window.tabGroups.close(current, true);
  await vscode.commands.executeCommand("vscode.openWith", uri, viewType, { viewColumn: tab.group.viewColumn, preserveFocus: false });
}

function workspaceRootUris(document: vscode.TextDocument): vscode.Uri[] {
  const roots = vscode.workspace.workspaceFolders?.map((folder) => folder.uri).filter((uri) => uri.scheme === "file") ?? [];
  return roots.length ? roots : [vscode.Uri.file(path.dirname(document.uri.fsPath))];
}

function linkedRoots(document: vscode.TextDocument): string[] {
  return workspaceRootUris(document).map((uri) => uri.fsPath);
}

function isInside(root: string, target: string): boolean {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(target);
  return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`);
}

function mediaKind(filePath: string): "image" | "video" | "audio" | undefined {
  const extension = path.extname(filePath).toLowerCase();
  if ([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".avif"].includes(extension)) return "image";
  if ([".mp4", ".webm", ".mov", ".m4v", ".ogv"].includes(extension)) return "video";
  if ([".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac"].includes(extension)) return "audio";
  return undefined;
}

function hasGitConflictMarkers(text: string): boolean {
  return /^(?:<{7}|={7}|>{7})(?: |$)/m.test(text);
}

function editorSettingsMessage(): Extract<HostToWebviewMessage, { type: "editorSettings" }> {
  return { version: 2, type: "editorSettings", selectionHighlight: selectionHighlightSetting() };
}

function selectionHighlightSetting(): SelectionHighlight {
  const value = vscode.workspace.getConfiguration("slidepix").get<string>("selection.highlight", "dim-and-blink");
  if (value === "outline" || value === "dim-others" || value === "blink" || value === "dim-and-blink") return value;
  return "dim-and-blink";
}

function editResult(
  requestId: string,
  accepted: boolean,
  text: string,
  reason?: "stale" | "invalid" | "applyFailed",
  message?: string,
  flags?: { canUndo: boolean; canRedo: boolean; edits: HistoryEdit[] }
): Extract<HostToWebviewMessage, { type: "documentEditResult" }> {
  const parsed = parseDeckText(text);
  return {
    version: 2,
    type: "documentEditResult",
    requestId,
    accepted,
    revision: revisionForText(text),
    text,
    deck: parsed.ok ? parsed.deck : undefined,
    reason,
    message: parsed.ok ? message : message ?? parsed.message,
    ...flags
  };
}
