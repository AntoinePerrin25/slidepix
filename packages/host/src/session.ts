import * as path from "node:path";
import { manimSettingsFingerprint, parseDeckText, serializeDeck, type Deck, type HostToWebviewMessage, type WebviewToHostMessage } from "@slidepix/core";
import { deckAssetDirectory, resolveMediaPath } from "@slidepix/core/assets";
import { readDeckBibliography } from "./bibliography-file.js";
import { revisionForText } from "./document-revision.js";
import { emptyDocumentHistory, historyFlags, recordDocumentEdit, redoDocument, undoDocument, type DocumentHistory } from "./document-history.js";
import { isInside, mediaKind, storeEmbeddedBytes, storeNamedAsset } from "./files.js";
import { cssFontFamily, discoverSystemFontFamilies } from "./fonts.js";
import type { IdePort } from "./ide.js";
import type { SessionLive } from "./live/session-live.js";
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
} from "./manim-host.js";
import { assignManimBasenames, manimDeckStem, manimRenderConcurrency, mapWithConcurrency } from "./manim-render.js";
import { ensureManimLaunch, promptManimSetup, type ManimSetupUi } from "./manim-setup.js";
import { buildPptxExport } from "./pptx-export.js";
import { PresentationServer } from "./presentation.js";
import { presenterHtml } from "./presenter.js";
import { buildProjectArchive, deckHasManimMedia } from "./project-export.js";
import { buildWebExport, pathExists, WebExportDestinationExistsError } from "./web-export.js";
import type { ExportResult } from "./export-result.js";

export interface SessionCommands {
  configureMcp(): Promise<void>;
  resolveGitConflict(key: string): Promise<void>;
  openTextEditor(key: string): Promise<void>;
}

export class DeckSession {
  readonly histories = new Map<string, DocumentHistory>();
  private readonly sessions = new Map<string, PresentationServer>();
  private readonly reloads = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly bibliographyWatchers = new Map<string, { dispose(): void }>();
  private readonly bibliographyImports = new Set<string>();
  private manimRenderInFlight = false;
  live?: SessionLive;
  commands?: SessionCommands;
  private readonly presenterCommands = new Map<string, (command: "next" | "previous" | "first" | "last") => void>();

  constructor(readonly ide: IdePort) {}

  dispose(): void {
    for (const timer of this.reloads.values()) clearTimeout(timer);
    for (const session of this.sessions.values()) session.dispose();
    for (const watcher of this.bibliographyWatchers.values()) watcher.dispose();
  }

  locationOf(key: string): { deckPath: string; linkedRoots: string[] } {
    return this.live?.locate(key) ?? { deckPath: this.ide.deckPath(key), linkedRoots: this.ide.linkedRoots(key) };
  }

  requestCapture(key: string, format: "pdf" | "png"): void {
    this.ide.post(key, { version: 2, type: "startCapture", format });
  }

  async handle(key: string, message: WebviewToHostMessage): Promise<void> {
    if (!message || message.version !== 2) {
      this.ide.log("error", `rejected webview message version ${message && "version" in message ? String(message.version) : "missing"}`);
      return;
    }
    if (message.type !== "replaceDocument") {
      const detail = message.type === "command" ? `command ${message.command}` : message.type;
      this.ide.log("info", `<- ${detail}`);
    }
    if (message.type === "ready") {
      await this.postDeck(key);
      const settings = await this.ide.settings();
      this.ide.post(key, { version: 2, type: "editorSettings", selectionHighlight: settings.selectionHighlight });
      this.live?.announce(key);
      return;
    }
    if (message.type === "replaceDocument") return this.replace(key, message);
    if (message.type === "history") return this.applyHistory(key, message.command, message.requestId);
    if (message.type === "presence") return this.live?.presence(key, message);
    if (message.type === "importAsset") return this.importAsset(key, message);
    if (message.type === "selectMedia") return this.selectMedia(key, message);
    if (message.type === "linkMedia") return this.resolveMedia(key, message, message.uri);
    if (message.type === "embedMedia") {
      if (await this.live?.embedOnHost(key, message.elementIds)) return;
      return this.embedMedia(key, message.elementIds);
    }
    if (message.type === "selectFont") return this.selectFont(key, message);
    if (message.type === "selectBibliography") return this.selectBibliography(key, message);
    if (message.type === "selectChartData") return this.selectChartData(key, message);
    if (message.type === "readChartData") return this.readChartData(key, message);
    if (message.type === "copyText") return void this.ide.clipboardWrite(message.text);
    if (message.type === "embedBibliography") {
      if (await this.live?.embedBibliographyOnHost(key)) return;
      return this.embedBibliography(key);
    }
    if (message.type === "selectManimScript") return this.selectManimScript(key, message);
    if (message.type === "createManimScript") return this.createManimScript(key, message);
    if (message.type === "openManimScript") return this.openManimScript(key, message);
    if (message.type === "listManimScenes") return this.listManimScenes(key, message);
    if (message.type === "renderManim") return this.renderManim(key, message);
    if (message.type === "renderAllManim") return this.renderAllManim(key, message);
    if (message.type === "setupManim") return this.setupManim(key);
    if (message.type === "command") return this.command(key, message);
    if (message.type === "saveExport") return this.saveExport(key, message);
    if (message.type === "log") {
      this.ide.log(message.level, message.message);
      if (message.level === "error") this.ide.showLog();
    }
  }

  presenterCommand(key: string, command: "next" | "previous" | "first" | "last"): void {
    this.presenterCommands.get(key)?.(command);
  }

  async documentChanged(key: string): Promise<void> {
    const session = this.sessions.get(key);
    if (session?.isRunning()) {
      const parsed = parseDeckText(await this.ide.readText(key));
      if (parsed.ok) session.deck = parsed.deck;
      this.schedulePresentationReload(key);
    }
    this.live?.documentChanged(key);
    await this.projectBibliography(key);
  }

  async present(key: string, presenter = false): Promise<void> {
    this.ide.log("info", presenter ? "command presenter" : "command present");
    const text = await this.ide.readText(key);
    const parsed = parseDeckText(text);
    if (!parsed.ok) {
      this.ide.log("error", parsed.message);
      this.ide.message("error", parsed.message);
      return;
    }
    const running = this.sessions.get(key);
    if (running?.isRunning()) {
      running.replaceDeck(parsed.deck);
      this.ide.log("info", "presentation hot reload");
      if (presenter) this.attachPresenter(key, running, parsed.deck);
      if (!running.hasAudience()) await this.ide.openExternal(running.url("/audience"));
      return;
    }
    running?.dispose();
    const located = this.locationOf(key);
    await this.live?.ensureAssets(key);
    const session = new PresentationServer(parsed.deck, located.deckPath, (index) => {
      this.ide.postPresenter(key, { type: "state", index });
    }, located.linkedRoots, () => this.deckForPresentation(key, located.deckPath));
    await session.start();
    this.sessions.set(key, session);
    this.presenterCommands.set(key, (command) => {
      if (command === "next" || command === "previous") session.control(command);
      else session.command(command);
    });
    if (presenter) this.attachPresenter(key, session, parsed.deck);
    await this.ide.openExternal(session.url("/audience"));
  }

  async broadcastSettings(): Promise<void> {
    const settings = await this.ide.settings();
    const message: HostToWebviewMessage = { version: 2, type: "editorSettings", selectionHighlight: settings.selectionHighlight };
    this.ide.post("*", message);
  }

  private attachPresenter(key: string, session: PresentationServer, deck: Deck): void {
    this.ide.openPresenter(key, presenterHtml(session, deck));
  }

  private schedulePresentationReload(key: string, immediate = false): void {
    const session = this.sessions.get(key);
    if (!session?.isRunning()) return;
    const pending = this.reloads.get(key);
    if (pending) clearTimeout(pending);
    const reload = () => {
      this.reloads.delete(key);
      if (session.isRunning()) session.reloadAudience();
    };
    if (immediate) reload();
    else this.reloads.set(key, setTimeout(reload, 400));
  }

  saved(key: string): void {
    this.schedulePresentationReload(key, true);
  }

  private async deckForPresentation(key: string, deckPath: string): Promise<Deck | undefined> {
    const buffer = parseDeckText(await this.ide.readText(key));
    let saved: Deck | undefined;
    try {
      const bytes = await this.ide.files.readFile(deckPath);
      const parsed = parseDeckText(new TextDecoder().decode(bytes));
      if (parsed.ok) saved = parsed.deck;
    } catch { /* the deck may not be on disk yet */ }
    if (this.ide.isDirty(key) && buffer.ok) return buffer.deck;
    return saved ?? (buffer.ok ? buffer.deck : undefined);
  }

  private async postDeck(key: string): Promise<void> {
    const text = await this.ide.readText(key);
    const parsed = parseDeckText(text);
    const revision = revisionForText(text);
    const uris = this.ide.assetUris(key);
    const flags = this.historyState(key);
    const message: HostToWebviewMessage = parsed.ok
      ? { version: 2, type: "deck", text, deck: parsed.deck, revision, uri: uris.uri, linkedUri: uris.linkedUri, ...flags }
      : { version: 2, type: "invalidDeck", text, revision, message: parsed.message, gitConflict: hasGitConflictMarkers(text), uri: uris.uri, linkedUri: uris.linkedUri };
    this.ide.post(key, message);
    if (parsed.ok) await this.postBibliography(key, parsed.deck);
  }

  private async postBibliography(key: string, deck: Deck): Promise<void> {
    const located = this.locationOf(key);
    const source = await readDeckBibliography(located.deckPath, deck.bibliography, located.linkedRoots);
    this.ide.post(key, { version: 2, type: "bibliography", source });
    this.watchBibliography(key, deck);
    if (!deck.bibliography.source && source) await this.importBibliographySource(key, source);
  }

  private watchBibliography(key: string, deck: Deck): void {
    this.bibliographyWatchers.get(key)?.dispose();
    this.bibliographyWatchers.delete(key);
    const file = deck.bibliography.file.trim();
    if (!file) return;
    const located = this.locationOf(key);
    let absolute: string;
    try {
      absolute = resolveMediaPath(located.deckPath, file, deck.bibliography.storage, located.linkedRoots);
    } catch {
      return;
    }
    const watcher = this.ide.watchFile(absolute, () => { void this.adoptBibliographyFile(key); });
    this.bibliographyWatchers.set(key, watcher);
  }

  private async adoptBibliographyFile(key: string): Promise<void> {
    const parsed = parseDeckText(await this.ide.readText(key));
    if (!parsed.ok || !parsed.deck.bibliography.file.trim()) return;
    const located = this.locationOf(key);
    let text = "";
    try {
      const absolute = resolveMediaPath(located.deckPath, parsed.deck.bibliography.file, parsed.deck.bibliography.storage, located.linkedRoots);
      text = new TextDecoder().decode(await this.ide.files.readFile(absolute));
    } catch {
      return;
    }
    if (text === parsed.deck.bibliography.source) {
      await this.postBibliography(key, parsed.deck);
      return;
    }
    await this.importBibliographySource(key, text);
  }

  private async importBibliographySource(key: string, source: string): Promise<void> {
    if (this.bibliographyImports.has(key)) return;
    const baseText = await this.ide.readText(key);
    const parsed = parseDeckText(baseText);
    if (!parsed.ok || parsed.deck.bibliography.source === source) return;
    parsed.deck.bibliography.source = source;
    this.bibliographyImports.add(key);
    try {
      const applied = await this.ide.applyText(key, serializeDeck(parsed.deck), revisionForText(baseText));
      if (applied) this.recordHistory(key, baseText, await this.ide.readText(key));
    } finally {
      this.bibliographyImports.delete(key);
    }
  }

  private async projectBibliography(key: string): Promise<void> {
    if (this.bibliographyImports.has(key)) return;
    const parsed = parseDeckText(await this.ide.readText(key));
    if (!parsed.ok) return;
    const bib = parsed.deck.bibliography;
    if (!bib.source || !bib.file.trim()) return;
    const located = this.locationOf(key);
    let current = "";
    try {
      current = new TextDecoder().decode(await this.ide.files.readFile(resolveMediaPath(located.deckPath, bib.file, bib.storage, located.linkedRoots)));
    } catch {
      current = "";
    }
    if (current === bib.source) return;
    try {
      if (bib.storage === "embedded") {
        const reference = await storeEmbeddedBytes(this.ide.files, located.deckPath, new TextEncoder().encode(bib.source), path.basename(bib.file), "");
        if (reference === bib.file) return;
        const latestText = await this.ide.readText(key);
        const latest = parseDeckText(latestText);
        if (!latest.ok || latest.deck.bibliography.source !== bib.source) return;
        latest.deck.bibliography.file = reference;
        latest.deck.bibliography.storage = "embedded";
        if (await this.ide.applyText(key, serializeDeck(latest.deck), revisionForText(latestText))) this.recordHistory(key, latestText, await this.ide.readText(key));
        return;
      }
      const target = resolveMediaPath(located.deckPath, bib.file, "linked", located.linkedRoots);
      await this.ide.files.writeFile(target, new TextEncoder().encode(bib.source));
    } catch (error) {
      this.ide.log("warn", error instanceof Error ? `Could not update the bibliography file: ${error.message}` : "Could not update the bibliography file.");
    }
  }

  private async replace(key: string, message: Extract<WebviewToHostMessage, { type: "replaceDocument" }>): Promise<void> {
    const currentText = await this.ide.readText(key);
    const currentRevision = revisionForText(currentText);
    if (message.baseRevision !== currentRevision) {
      this.ide.post(key, editResult(message.requestId, false, currentText, "stale", "The deck changed before this edit could be applied.", this.historyState(key)));
      return;
    }
    const incoming = parseDeckText(message.text);
    if (!incoming.ok) {
      this.ide.post(key, editResult(message.requestId, false, currentText, "invalid", incoming.message, this.historyState(key)));
      return;
    }
    const applied = await this.ide.applyText(key, message.text, currentRevision);
    const nextText = await this.ide.readText(key);
    if (applied) this.recordHistory(key, currentText, nextText);
    else this.ide.log("warn", "replaceDocument rejected: the editor did not apply the edit");
    this.ide.post(key, editResult(message.requestId, applied, nextText, applied ? undefined : "applyFailed", applied ? undefined : "The editor rejected the document edit.", this.historyState(key)));
  }

  private async applyHistory(key: string, command: "undo" | "redo", requestId?: string): Promise<void> {
    const currentText = await this.ide.readText(key);
    const step = command === "undo" ? undoDocument(this.historyFor(key), currentText) : redoDocument(this.historyFor(key), currentText);
    let error: string | undefined;
    if (step && "error" in step) error = step.error;
    else if (step) {
      const previous = this.historyFor(key);
      this.histories.set(key, step.history);
      const applied = await this.ide.applyText(key, step.text, revisionForText(currentText));
      if (!applied) {
        this.histories.set(key, previous);
        error = "The editor rejected the document edit.";
      }
    }
    const text = await this.ide.readText(key);
    const parsed = parseDeckText(text);
    if (!requestId) return;
    this.ide.post(key, {
      version: 2,
      type: "historyResult",
      requestId,
      command,
      ok: !error && parsed.ok,
      revision: revisionForText(text),
      text,
      deck: parsed.ok ? parsed.deck : undefined,
      error: error ?? (parsed.ok ? undefined : parsed.message),
      ...this.historyState(key)
    });
  }

  private async command(key: string, message: Extract<WebviewToHostMessage, { type: "command" }>): Promise<void> {
    if (message.command === "undo" || message.command === "redo") return this.applyHistory(key, message.command);
    if (message.command === "save") {
      if (this.live?.isGuest(key)) return this.live.saveOnHost(key);
      await this.ide.saveDocument(key);
      return;
    }
    if (message.command === "startLive") return this.live?.start(key);
    if (message.command === "copyLiveInvite") return this.live?.copyInvite(key);
    if (message.command === "stopLive") return this.live?.stop(key);
    if (message.command === "saveLiveCopy") return this.live?.saveCopy(key);
    if (message.command === "configureMcp") return this.commands?.configureMcp();
    if (message.command === "resolveGitConflict") return this.commands?.resolveGitConflict(key);
    if (message.command === "openTextEditor") return this.commands?.openTextEditor(key);
    const text = await this.ide.readText(key);
    const parsed = parseDeckText(text);
    if (!parsed.ok) return void this.ide.message("error", parsed.message);
    if (message.command === "exportPptx" || message.command === "exportWeb" || message.command === "exportProject") await this.live?.ensureAssets(key);
    const located = this.locationOf(key);
    if (message.command === "exportPptx") return this.runExport(key, message.requestId, "PowerPoint export", () => this.exportPptx(parsed.deck, located.deckPath, located.linkedRoots));
    if (message.command === "exportWeb") return this.runExport(key, message.requestId, "Web export", () => this.exportWeb(parsed.deck, located.deckPath, located.linkedRoots));
    if (message.command === "exportProject") return this.runExport(key, message.requestId, "Project export", () => this.exportProject(parsed.deck, located.deckPath, located.linkedRoots));
    if (message.command === "present") return this.present(key, false);
    if (message.command === "presenter") return this.present(key, true);
    if (message.command === "exportPdf") return this.requestCapture(key, "pdf");
    if (message.command === "exportPng") return this.requestCapture(key, "png");
  }

  async exportPptx(deck: Deck, deckPath: string, roots = this.ide.linkedRoots(deckPath)): Promise<ExportResult> {
    let destination = await this.ide.saveFile({ title: "Export SlidePix PowerPoint", filters: { PowerPoint: ["pptx"] }, defaultPath: deckPath.replace(/\.slidepix\.json$/i, ".pptx") });
    if (!destination) return { status: "cancelled" };
    if (!destination.toLowerCase().endsWith(".pptx")) destination = `${destination}.pptx`;
    const allowed = roots.length ? roots : [path.dirname(deckPath)];
    const result = await this.ide.withProgress({ title: "Exporting editable PowerPoint", cancellable: false }, () => buildPptxExport(deck, deckPath, destination!, allowed));
    const summary = `Exported ${path.basename(destination)} with ${result.nativeObjectCount} native editable object${result.nativeObjectCount === 1 ? "" : "s"}.`;
    if (result.warnings.length) {
      this.ide.appendLog(`SlidePix PowerPoint export: ${destination}\n${result.warnings.map((warning) => warning.message).join("\n")}\n`);
      this.ide.showLog();
    }
    this.ide.message(result.warnings.length ? "warn" : "info", summary);
    return { status: "success", message: summary };
  }

  async exportWeb(deck: Deck, deckPath: string, roots = this.ide.linkedRoots(deckPath)): Promise<ExportResult> {
    while (true) {
      const destination = await this.ide.saveFile({ title: "Export SlidePix web folder", defaultPath: deckPath.replace(/\.slidepix\.json$/i, "-web") });
      if (!destination) return { status: "cancelled" };
      if (await pathExists(destination)) {
        this.ide.message("warn", "That web export folder already exists. Choose another folder name.");
        continue;
      }
      try {
        const allowed = roots.length ? roots : [path.dirname(deckPath)];
        const result = await this.ide.withProgress({ title: "Exporting SlidePix web folder", cancellable: false }, () => buildWebExport(deck, deckPath, destination, allowed));
        const message = `Exported ${path.basename(destination)} with ${result.assetCount} asset${result.assetCount === 1 ? "" : "s"}.`;
        this.ide.message("info", message);
        return { status: "success", message };
      } catch (error) {
        if (error instanceof WebExportDestinationExistsError) {
          this.ide.message("warn", "That web export folder was created while exporting. Choose another folder name.");
          continue;
        }
        const message = error instanceof Error ? error.message : "Unknown export error";
        this.ide.message("error", `Could not export web presentation: ${message}`);
        return { status: "error", message: `Web export failed: ${message}` };
      }
    }
  }

  async exportProject(deck: Deck, deckPath: string, roots = this.ide.linkedRoots(deckPath)): Promise<ExportResult> {
    let includeManimMedia = true;
    if (deckHasManimMedia(deck)) {
      const choice = await this.ide.confirm("Include rendered Manim media in the project zip? Skip it when a render file was deleted.", undefined, ["Export Manim media", "Skip Manim media"]);
      if (choice === "Export Manim media") includeManimMedia = true;
      else if (choice === "Skip Manim media") includeManimMedia = false;
      else return { status: "cancelled" };
    }
    const destination = await this.ide.saveFile({ title: "Export SlidePix project", filters: { "SlidePix project": ["zip"] }, defaultPath: deckPath.replace(/\.slidepix\.json$/i, ".zip") });
    if (!destination) return { status: "cancelled" };
    try {
      const allowed = roots.length ? roots : [path.dirname(deckPath)];
      const archive = await this.ide.withProgress({ title: "Exporting SlidePix project", cancellable: false }, () => buildProjectArchive(deck, deckPath, allowed, { includeManimMedia }));
      await this.ide.files.writeFile(destination, archive.bytes);
      const message = `Exported ${path.basename(destination)} with ${archive.fileCount} file${archive.fileCount === 1 ? "" : "s"}.`;
      this.ide.message("info", message);
      return { status: "success", message };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown export error";
      this.ide.message("error", `Could not export project: ${message}`);
      return { status: "error", message: `Project export failed: ${message}` };
    }
  }

  private async runExport(key: string, requestId: string | undefined, label: string, exportAction: () => Promise<ExportResult>): Promise<void> {
    try {
      const result = await exportAction();
      if (!requestId) return;
      this.ide.post(key, { version: 2, type: "notify", notificationId: requestId, status: result.status === "cancelled" ? "dismiss" : result.status, message: result.status === "cancelled" ? undefined : result.message });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (requestId) this.ide.post(key, { version: 2, type: "notify", notificationId: requestId, status: "error", message: `${label} failed: ${detail}` });
      else throw error;
    }
  }

  private async saveExport(key: string, message: Extract<WebviewToHostMessage, { type: "saveExport" }>): Promise<void> {
    const destination = await this.ide.saveFile({
      filters: message.format === "pdf" ? { PDF: ["pdf"] } : { PNG: ["png"] },
      defaultPath: this.locationOf(key).deckPath.replace(/\.slidepix\.json$/i, message.format === "pdf" ? ".pdf" : ".png")
    });
    if (!destination) return;
    const bytes = Uint8Array.from(Buffer.from(message.data.replace(/^data:[^;]+;base64,/, ""), "base64"));
    await this.ide.files.writeFile(destination, bytes);
    this.ide.message("info", `Exported ${message.format.toUpperCase()}`);
  }

  private async importAsset(key: string, message: Extract<WebviewToHostMessage, { type: "importAsset" }>): Promise<void> {
    if (this.live?.isGuest(key)) {
      const bytes = Uint8Array.from(Buffer.from(message.base64, "base64"));
      const stored = await this.live.importAsset(key, bytes, message.name, message.mime);
      const response: HostToWebviewMessage = { version: 2, type: "assetImported", requestId: message.requestId };
      if ("reference" in stored) {
        response.reference = stored.reference;
        response.storage = stored.storage;
      } else response.error = stored.error;
      this.ide.post(key, response);
      return;
    }
    const response: HostToWebviewMessage = { version: 2, type: "assetImported", requestId: message.requestId };
    try {
      const bytes = Uint8Array.from(Buffer.from(message.base64, "base64"));
      if (bytes.byteLength > 100 * 1024 * 1024) throw new Error("Media files are limited to 100 MB per import.");
      response.reference = await storeEmbeddedBytes(this.ide.files, this.locationOf(key).deckPath, bytes, message.name, message.mime);
      response.storage = "embedded";
    } catch (error) {
      response.error = error instanceof Error ? error.message : "Could not import asset";
    }
    this.ide.post(key, response);
  }

  private async selectMedia(key: string, message: Extract<WebviewToHostMessage, { type: "selectMedia" }>): Promise<void> {
    const filters: Record<string, string[]> = message.kind === "image"
      ? { Images: ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"] }
      : { Videos: ["mp4", "webm", "mov", "m4v", "ogv"] };
    const picked = await this.ide.openFile({ filters, defaultPath: this.ide.linkedRoots(key)[0] });
    if (!picked) return void this.ide.post(key, { version: 2, type: "assetImported", requestId: message.requestId });
    await this.resolveMedia(key, message, picked);
  }

  private async resolveMedia(key: string, message: Extract<WebviewToHostMessage, { type: "selectMedia" | "linkMedia" }>, filePath: string): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "assetImported", requestId: message.requestId };
    try {
      const kind = mediaKind(filePath);
      if (kind !== message.kind) throw new Error(`Choose a supported ${message.kind} file.`);
      const info = await this.ide.files.stat(filePath);
      if (!info || info.size > 100 * 1024 * 1024) throw new Error("Media files are limited to 100 MB.");
      if (this.live?.isGuest(key)) {
        const bytes = await this.ide.files.readFile(filePath);
        const stored = await this.live.importAsset(key, bytes, path.basename(filePath), "");
        if ("error" in stored) throw new Error(stored.error);
        response.reference = stored.reference;
        response.storage = stored.storage;
        this.ide.post(key, response);
        return;
      }
      const located = this.locationOf(key);
      const resolved = path.resolve(filePath);
      const insideWorkspace = located.linkedRoots.some((root) => isInside(root, resolved));
      if (insideWorkspace) {
        response.reference = path.relative(path.dirname(located.deckPath), resolved).replaceAll(path.sep, "/");
        response.storage = "linked";
      } else {
        const bytes = await this.ide.files.readFile(filePath);
        response.reference = await storeEmbeddedBytes(this.ide.files, located.deckPath, bytes, path.basename(filePath), "");
        response.storage = "embedded";
        this.ide.message("info", "The selected file is outside the open workspace, so SlidePix embedded a safe copy.");
      }
    } catch (error) {
      response.error = error instanceof Error ? error.message : "Could not add media";
    }
    this.ide.post(key, response);
  }

  private async selectFont(key: string, message: Extract<WebviewToHostMessage, { type: "selectFont" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "fontSelected", requestId: message.requestId };
    try {
      const families = await this.ide.withProgress({ title: "Finding system fonts…", cancellable: false }, () => discoverSystemFontFamilies());
      const picked = await this.ide.quickPick(families.map((family) => ({ id: cssFontFamily(family), label: family, description: cssFontFamily(family) })), {
        title: "SlidePix system font",
        placeholder: "Type to filter fonts installed on this computer"
      });
      response.family = picked;
    } catch (error) {
      response.error = error instanceof Error ? error.message : "Could not discover system fonts";
    }
    this.ide.post(key, response);
  }

  private async selectChartData(key: string, message: Extract<WebviewToHostMessage, { type: "selectChartData" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "chartDataReady", requestId: message.requestId };
    try {
      const picked = await this.ide.openFile({ title: "Chart data", filters: { "Chart data": ["csv", "tsv", "txt", "xlsx"] }, defaultPath: this.ide.linkedRoots(key)[0] });
      if (!picked) return void this.ide.post(key, response);
      await this.answerChartFile(key, response, picked, message.storage);
    } catch (error) {
      response.error = error instanceof Error ? error.message : "Could not read the chart file.";
    }
    this.ide.post(key, response);
  }

  private async readChartData(key: string, message: Extract<WebviewToHostMessage, { type: "readChartData" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "chartDataReady", requestId: message.requestId };
    try {
      const located = this.locationOf(key);
      const source = resolveMediaPath(located.deckPath, message.src, message.storage, located.linkedRoots);
      await this.answerChartFile(key, response, source, message.storage, message.src);
    } catch (error) {
      response.error = error instanceof Error ? error.message : "Could not refresh the chart file.";
    }
    this.ide.post(key, response);
  }

  private async answerChartFile(key: string, response: Extract<HostToWebviewMessage, { type: "chartDataReady" }>, filePath: string, storage: "linked" | "embedded", knownReference?: string): Promise<void> {
    const name = path.basename(filePath);
    if (!/\.(csv|tsv|txt|xlsx)$/i.test(name)) throw new Error("Choose a CSV, TSV, or XLSX file.");
    const info = await this.ide.files.stat(filePath);
    if (!info || info.size > 2_000_000) throw new Error("Chart files are limited to 2 MB.");
    const bytes = await this.ide.files.readFile(filePath);
    const located = this.locationOf(key);
    const resolved = path.resolve(filePath);
    const inside = located.linkedRoots.some((root) => isInside(root, resolved));
    if (knownReference) {
      response.src = knownReference;
      response.storage = storage;
    } else if (storage === "linked" && inside) {
      response.src = relativeDeckReference(located.deckPath, resolved);
      response.storage = "linked";
    } else {
      if (storage === "linked") this.ide.message("info", "The selected file is outside the open workspace, so SlidePix embedded a safe copy.");
      response.src = await storeEmbeddedBytes(this.ide.files, located.deckPath, bytes, name, "");
      response.storage = "embedded";
    }
    response.name = name;
    response.base64 = Buffer.from(bytes).toString("base64");
  }

  private async selectBibliography(key: string, message: Extract<WebviewToHostMessage, { type: "selectBibliography" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "bibliographySelected", requestId: message.requestId };
    try {
      const picked = await this.ide.openFile({ filters: { Bibliography: ["bib", "bibtex"] }, defaultPath: this.ide.linkedRoots(key)[0] });
      if (!picked) return void this.ide.post(key, response);
      const located = this.locationOf(key);
      const resolved = path.resolve(picked);
      if (!located.linkedRoots.some((root) => isInside(root, resolved))) throw new Error("The bibliography file must stay inside an open workspace root.");
      response.file = relativeDeckReference(located.deckPath, resolved);
      response.source = new TextDecoder().decode(await this.ide.files.readFile(picked));
    } catch (error) {
      response.error = error instanceof Error ? error.message : "Could not choose the bibliography file.";
    }
    this.ide.post(key, response);
  }

  private refuseManim(key: string): boolean {
    if (this.live?.canUseManim(key) !== false) return false;
    this.ide.message("info", "Manim runs on the host during live collaboration.");
    return true;
  }

  private manimUi(): ManimSetupUi {
    return {
      choose: (title, placeholder, items) => this.ide.quickPick(items, { title, placeholder }),
      confirm: async (message, button) => (await this.ide.confirm(message, undefined, [button])) === button,
      browseExecutable: () => this.ide.openFile({ title: "Select the Manim executable" }),
      saveExecutable: (executable) => this.ide.writeSetting("manim.executable", executable),
      info: (message) => this.ide.message("info", message)
    };
  }

  private async setupManim(key: string): Promise<void> {
    this.ide.showLog();
    if (this.refuseManim(key)) return;
    this.ide.log("info", "opening Manim setup");
    const notify = (status: "progress" | "success" | "error" | "dismiss", text?: string) => this.ide.post(key, { version: 2, type: "notify", notificationId: "manim-setup", status, message: text });
    notify("progress", "Choose how to set up Manim");
    try {
      const launch = await promptManimSetup(this.locationOf(key).deckPath, (text) => this.ide.appendLog(text), this.manimUi());
      this.ide.log("info", launch ? `Manim setup ready: ${launch.command} ${launch.args.join(" ")}` : "Manim setup finished without a saved launcher");
      notify(launch ? "success" : "dismiss", launch ? `Manim is ready: ${launch.command}` : undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not set up Manim.";
      this.ide.log("error", message);
      notify("error", message);
      this.ide.message("error", message);
    }
  }

  private async selectManimScript(key: string, message: Extract<WebviewToHostMessage, { type: "selectManimScript" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "manimScriptSelected", requestId: message.requestId };
    if (this.refuseManim(key)) {
      response.error = "Manim runs on the host during live collaboration.";
      this.ide.post(key, response);
      return;
    }
    try {
      const picked = await this.ide.openFile({ filters: { Python: ["py"] }, defaultPath: this.ide.linkedRoots(key)[0] });
      if (!picked) return void this.ide.post(key, response);
      const located = this.locationOf(key);
      const resolved = path.resolve(picked);
      if (!located.linkedRoots.some((root) => isInside(root, resolved))) throw new Error("Manim scripts must stay inside an open workspace root.");
      response.script = relativeDeckReference(located.deckPath, resolved);
      response.scenes = (await listScenesForScript(located.deckPath, response.script, located.linkedRoots)).scenes;
    } catch (error) {
      response.error = error instanceof Error ? error.message : "Could not choose a Manim script";
    }
    this.ide.post(key, response);
  }

  private async createManimScript(key: string, message: Extract<WebviewToHostMessage, { type: "createManimScript" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "manimScriptCreated", requestId: message.requestId };
    if (this.refuseManim(key)) {
      response.error = "Manim runs on the host during live collaboration.";
      this.ide.post(key, response);
      return;
    }
    let createdPath: string | undefined;
    let linked = false;
    try {
      const located = this.locationOf(key);
      const created = await createStarterScript(located.deckPath);
      createdPath = created.absolutePath;
      response.script = created.reference;
      response.scene = created.scene;
      response.scenes = created.scenes;
      const baseText = await this.ide.readText(key);
      const parsed = parseDeckText(baseText);
      if (!parsed.ok) throw new Error(parsed.message);
      applyManimScript(parsed.deck, message.elementId, created.reference, created.scene);
      if (!await this.ide.applyText(key, serializeDeck(parsed.deck), revisionForText(baseText))) throw new Error("The deck changed before the starter script could be linked.");
      linked = true;
      this.recordHistory(key, baseText, await this.ide.readText(key));
      await this.ide.openPath(created.absolutePath);
    } catch (error) {
      if (createdPath && !linked) await deleteManimScript(createdPath).catch(() => undefined);
      response.error = error instanceof Error ? error.message : "Could not create a Manim script";
    }
    this.ide.post(key, response);
  }

  private async openManimScript(key: string, message: Extract<WebviewToHostMessage, { type: "openManimScript" }>): Promise<void> {
    if (this.refuseManim(key)) return;
    try {
      const located = this.locationOf(key);
      await this.ide.openPath(resolveMediaPath(located.deckPath, message.script, "linked", located.linkedRoots));
    } catch (error) {
      this.ide.message("error", error instanceof Error ? error.message : "Could not open the Manim script.");
    }
  }

  private async listManimScenes(key: string, message: Extract<WebviewToHostMessage, { type: "listManimScenes" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "manimScenesListed", requestId: message.requestId };
    if (this.refuseManim(key)) {
      response.error = "Manim runs on the host during live collaboration.";
      this.ide.post(key, response);
      return;
    }
    try {
      const located = this.locationOf(key);
      const listed = await listScenesForScript(located.deckPath, message.script, located.linkedRoots);
      response.scenes = listed.scenes;
      response.contentFingerprint = listed.contentFingerprint;
    } catch (error) {
      response.error = error instanceof Error ? error.message : "Could not inspect the Manim script";
    }
    this.ide.post(key, response);
  }

  private async renderManim(key: string, message: Extract<WebviewToHostMessage, { type: "renderManim" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "manimRenderResult", requestId: message.requestId, ok: false, elementId: message.elementId };
    if (this.refuseManim(key)) {
      response.error = "Manim runs on the host during live collaboration.";
      this.ide.post(key, response);
      return;
    }
    const notify = (status: "progress" | "success" | "error" | "dismiss", text?: string, progress?: number, elementId?: string, elementProgress?: number) => {
      this.ide.post(key, { version: 2, type: "notify", notificationId: message.requestId, status, message: text, progress, elementId, elementProgress });
    };
    notify("progress", "Rendering Manim…", 0, message.elementId, 0);
    try {
      const rendered = await this.renderManimElements(key, [message.elementId], (update) => {
        notify("progress", `Rendering ${update.label}… ${update.percent}%`, update.overall, update.elementId, update.percent);
      });
      if (rendered.cancelled) throw new ManimCancelled();
      if (rendered.error) throw new Error(rendered.error);
      const one = rendered.results[0];
      if (!one) throw new Error("Manim element not found.");
      response.ok = true;
      response.settingsFingerprint = one.settingsFingerprint;
      notify("success", "Manim render complete.");
    } catch (error) {
      if (error instanceof ManimCancelled) {
        notify("dismiss");
        response.error = error.message;
      } else {
        response.error = error instanceof Error ? error.message : "Manim render failed.";
        notify("error", response.error);
      }
    }
    this.ide.post(key, response);
  }

  private async renderAllManim(key: string, message: Extract<WebviewToHostMessage, { type: "renderAllManim" }>): Promise<void> {
    const response: HostToWebviewMessage = { version: 2, type: "manimRenderAllResult", requestId: message.requestId, ok: false, rendered: 0, skipped: 0 };
    if (this.refuseManim(key)) {
      response.error = "Manim runs on the host during live collaboration.";
      this.ide.post(key, response);
      return;
    }
    const parsed = parseDeckText(await this.ide.readText(key));
    if (!parsed.ok) {
      response.error = parsed.message;
      this.ide.post(key, response);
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
    this.ide.log("info", `render all: ${ready.length} ready, ${skipped} skipped`);
    this.ide.post(key, { version: 2, type: "notify", notificationId: message.requestId, status: "progress", message: ready.length ? `Rendering ${ready.length} Manim scene${ready.length === 1 ? "" : "s"}…` : "No Manim scenes to render", progress: 0 });
    if (!ready.length) {
      response.error = skipped ? "No Manim element has both a script and a scene." : "This deck has no Manim elements.";
      this.ide.post(key, response);
      return;
    }
    try {
      const rendered = await this.renderManimElements(key, ready, (update) => {
        this.ide.post(key, { version: 2, type: "notify", notificationId: message.requestId, status: "progress", message: `Rendering ${update.total} Manim scenes… ${update.overall}%`, progress: update.overall, elementId: update.elementId, elementProgress: update.percent });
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
    this.ide.post(key, response);
  }

  private async renderManimElements(key: string, elementIds: string[], onSceneProgress?: (update: { elementId: string; index: number; total: number; percent: number; overall: number; label: string }) => void): Promise<{ results: { elementId: string; settingsFingerprint: string }[]; cancelled: boolean; error?: string }> {
    if (this.manimRenderInFlight) throw new Error("A Manim render is already running.");
    this.manimRenderInFlight = true;
    try {
      this.ide.showLog();
      const locatedPath = this.locationOf(key);
      const settings = await this.ide.settings();
      const launch = await ensureManimLaunch(locatedPath.deckPath, settings.manimExecutable, (text) => this.ide.appendLog(text), this.manimUi());
      if (!launch) return { results: [], cancelled: false, error: "Manim setup was dismissed." };
      const started = parseDeckText(await this.ide.readText(key));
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
      const sharedKeys = new Set(jobs.map((job) => job.shareKey));
      const basenames = assignManimBasenames(jobs.map((job) => ({
        id: job.elementId,
        deckName: manimDeckStem(locatedPath.deckPath),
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
        await this.ide.withProgress({ title: "Rendering Manim", cancellable: true }, async (progress, signal) => {
          const cores = manimRenderConcurrency(representatives.length);
          progress({ message: representatives.length > 1 ? `${representatives.length} scenes on ${cores} cores` : representatives[0]!.label });
          const settled = await mapWithConcurrency(representatives, cores, async (job, index) => {
            if (signal.aborted) return { cancelled: true as const };
            const outputBasename = basenames.get(job.elementId);
            const group = jobs.filter((item) => item.shareKey === job.shareKey);
            this.ide.appendLog(`\n--- ${job.label} ---\n`);
            try {
              const rendered = await runManimRender({
                deckPath: locatedPath.deckPath,
                element: job.located.element,
                launch,
                allowedLinkedRoots: locatedPath.linkedRoots,
                outputBasename,
                hooks: {
                  signal,
                  onStart: (pid) => this.ide.appendLog(`[${job.label}] process ${pid}\n`),
                  onOutput: (text) => {
                    for (const line of text.split("\n")) if (line) this.ide.appendLog(`[${job.label}] ${line}\n`);
                  },
                  onProgress: (percent) => {
                    percents[index] = percent;
                    const overall = Math.round(percents.reduce((sum, value) => sum + value, 0) / representatives.length);
                    const delta = overall - reportedOverall;
                    if (delta > 0) progress({ increment: delta, message: `${job.label} ${percent}%` });
                    reportedOverall = Math.max(reportedOverall, overall);
                    for (const member of group) onSceneProgress?.({ elementId: member.elementId, index, total: representatives.length, percent, overall, label: member.label });
                  }
                }
              });
              const embeddedReference = await storeNamedAsset(this.ide.files, locatedPath.deckPath, rendered.bytes, rendered.fileName);
              this.ide.appendLog(`[${job.label}] Embedded ${embeddedReference}\n`);
              return { ok: true as const, elementId: job.elementId, shareKey: job.shareKey, embeddedReference, settingsFingerprint: rendered.settingsFingerprint };
            } catch (error) {
              if (error instanceof ManimCancelled || signal.aborted) return { cancelled: true as const };
              const message = error instanceof Error ? error.message : "Manim render failed.";
              this.ide.appendLog(`[${job.label}] ${message}\n`);
              return { ok: false as const, label: job.label, message };
            }
          });
          const succeeded = settled.flatMap((item) => "ok" in item && item.ok ? [item] : []);
          for (const item of settled) {
            if ("cancelled" in item) cancelled = true;
            if ("ok" in item && !item.ok) failures.push(`${item.label}: ${item.message}`);
          }
          if (!succeeded.length) return;
          const latestText = await this.ide.readText(key);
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
          if (!await this.ide.applyText(key, serializeDeck(latest.deck), revisionForText(latestText))) {
            throw new Error("The deck changed while Manim was rendering. Retry after reviewing the latest deck.");
          }
          this.recordHistory(key, latestText, await this.ide.readText(key));
          results.push(...applied);
        });
      } catch (error) {
        if (error instanceof ManimCancelled) cancelled = true;
        else failures.push(error instanceof Error ? error.message : "Manim render failed.");
      }
      return { results, cancelled, error: failures.length ? failures.join("\n") : undefined };
    } finally {
      this.manimRenderInFlight = false;
    }
  }

  async embedBibliography(key: string): Promise<void> {
    const baseText = await this.ide.readText(key);
    const parsed = parseDeckText(baseText);
    if (!parsed.ok) return void this.ide.message("error", parsed.message);
    const bib = parsed.deck.bibliography;
    if (bib.storage === "embedded" && bib.file.trim()) return void this.ide.message("info", "The bibliography is already embedded.");
    if (!bib.file.trim() && !bib.source) return void this.ide.message("info", "Choose a bibliography file first.");
    try {
      const located = this.locationOf(key);
      let text = bib.source;
      if (!text && bib.file.trim()) text = new TextDecoder().decode(await this.ide.files.readFile(resolveMediaPath(located.deckPath, bib.file, bib.storage, located.linkedRoots)));
      const baseName = path.basename(bib.file.trim() || "references.bib");
      const name = /\.bib(?:tex)?$/i.test(baseName) ? baseName : `${baseName}.bib`;
      bib.file = await storeEmbeddedBytes(this.ide.files, located.deckPath, new TextEncoder().encode(text), name, "text/x-bibtex");
      bib.storage = "embedded";
      bib.source = text;
      if (!await this.ide.applyText(key, serializeDeck(parsed.deck), revisionForText(baseText))) {
        return void this.ide.message("warn", "The deck changed while the bibliography was being embedded. No document changes were applied.");
      }
      this.recordHistory(key, baseText, await this.ide.readText(key));
      this.ide.message("info", `Embedded the bibliography in ${path.basename(deckAssetDirectory(located.deckPath))}.`);
    } catch (error) {
      this.ide.message("error", error instanceof Error ? `Could not embed the bibliography: ${error.message}` : "Could not embed the bibliography.");
    }
  }

  async embedMedia(key: string, elementIds?: string[]): Promise<void> {
    const baseText = await this.ide.readText(key);
    const parsed = parseDeckText(baseText);
    if (!parsed.ok) return void this.ide.message("error", parsed.message);
    try {
      const wanted = elementIds?.length ? new Set(elementIds) : undefined;
      const located = this.locationOf(key);
      let count = 0;
      for (const slide of parsed.deck.slides) {
        if (!wanted && slide.backgroundImage?.storage === "linked") {
          const source = resolveMediaPath(located.deckPath, slide.backgroundImage.src, "linked", located.linkedRoots);
          const bytes = await this.ide.files.readFile(source);
          slide.backgroundImage.src = await storeEmbeddedBytes(this.ide.files, located.deckPath, bytes, path.basename(source), "");
          slide.backgroundImage.storage = "embedded";
          count += 1;
        }
        for (const element of slide.elements) {
          if ((element.type !== "image" && element.type !== "video") || element.storage !== "linked" || (wanted && !wanted.has(element.id))) continue;
          const source = resolveMediaPath(located.deckPath, element.src, "linked", located.linkedRoots);
          const bytes = await this.ide.files.readFile(source);
          element.src = await storeEmbeddedBytes(this.ide.files, located.deckPath, bytes, path.basename(source), "");
          element.storage = "embedded";
          count += 1;
        }
      }
      if (!count) return void this.ide.message("info", "No linked media needed embedding.");
      if (!await this.ide.applyText(key, serializeDeck(parsed.deck), revisionForText(baseText))) {
        return void this.ide.message("warn", "The deck changed while media was being embedded. No document changes were applied; retry Embed after reviewing the latest deck.");
      }
      this.recordHistory(key, baseText, await this.ide.readText(key));
      this.ide.message("info", `Embedded ${count} media element${count === 1 ? "" : "s"} in ${path.basename(deckAssetDirectory(located.deckPath))}.`);
    } catch (error) {
      this.ide.message("error", error instanceof Error ? `Could not embed media: ${error.message}` : "Could not embed media.");
    }
  }

  private historyFor(key: string): DocumentHistory {
    return this.histories.get(key) ?? emptyDocumentHistory();
  }

  private historyState(key: string): { canUndo: boolean; canRedo: boolean } {
    return historyFlags(this.historyFor(key));
  }

  private recordHistory(key: string, previousText: string, nextText: string): void {
    this.histories.set(key, recordDocumentEdit(this.historyFor(key), previousText, nextText));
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

function hasGitConflictMarkers(text: string): boolean {
  return /^(?:<{7}|={7}|>{7})(?: |$)/m.test(text);
}

function editResult(
  requestId: string,
  accepted: boolean,
  text: string,
  reason?: "stale" | "invalid" | "applyFailed",
  message?: string,
  flags?: { canUndo: boolean; canRedo: boolean }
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
