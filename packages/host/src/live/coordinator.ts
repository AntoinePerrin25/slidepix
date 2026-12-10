import { randomBytes, randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { mkdir, readFile as readText, writeFile } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import * as path from "node:path";
import { parseDeckText, type HostToWebviewMessage, type LivePeer } from "@slidepix/core";
import { resolveMediaPath } from "@slidepix/core/assets";
import { nodeFiles, storeEmbeddedBytes } from "../files.js";
import { revisionForText } from "../document-revision.js";
import {
  containedDeckPath,
  copyDeckSnapshot,
  deckRelativePath,
  mirrorPaths,
  missingMedia,
  referencedMedia,
  relocateMirror,
  selectGuestPlace,
  writeMirroredBytes,
  type GuestPlace
} from "./asset-mirror.js";
import { colorForId } from "./color.js";
import { GuestSession } from "./guest-session.js";
import { HostSession } from "./host-session.js";
import { decodeInvite, encodeInvite, fingerprint } from "./invite.js";
import { LIVE_LIMITS } from "./limits.js";
import type { SessionLive } from "./session-live.js";
import { openLiveEndpoint, type LiveEndpoint, type RelayConfig } from "./transport.js";

export interface LiveUi {
  storageDir: string;
  displayName(): string;
  relay(): RelayConfig;
  requireApproval(): boolean;
  text(key: string): string;
  applyText(key: string, text: string, baseRevision: string): Promise<boolean>;
  save(key: string): Promise<boolean>;
  post(key: string, message: HostToWebviewMessage): void;
  linkedRoots(key: string): string[];
  deckPath(key: string): string;
  isFile(key: string): boolean;
  log(message: string): void;
  message(level: "info" | "warn" | "error", text: string): void;
  confirm(message: string, buttons: string[]): Promise<string | undefined>;
  input(options: { title: string; prompt: string; value?: string }): Promise<string | undefined>;
  pickFolder(options: { title: string; openLabel: string }): Promise<string | undefined>;
  clipboardWrite(text: string): Promise<void>;
  clipboardRead(): Promise<string>;
  withProgress<T>(title: string, run: () => Promise<T>): Promise<T>;
  openGuest(sessionId: string, relativePath: string, workspace: string, text: string): Promise<string>;
  mountGuest(sessionId: string, workspace: string): void;
  unmountGuest(sessionId: string): void;
  hasOtherEditors(key: string): Promise<boolean>;
  status(text: string | undefined): void;
  embedMedia(key: string, elementIds?: string[]): Promise<void>;
  embedBibliography(key: string): Promise<void>;
}

type HostBinding = {
  key: string;
  endpoint: LiveEndpoint;
  invite: string;
  peers: LivePeer[];
  session: HostSession;
};

type GuestBinding = {
  key?: string;
  sessionId: string;
  session: GuestSession;
  endpoint: LiveEndpoint;
  ticket: string;
  secret: Buffer;
  peers: LivePeer[];
  self?: LivePeer;
  hostName: string;
  status: "joined" | "reconnecting" | "ended";
  canEdit: boolean;
  linkedRoots: string[];
  stopping: boolean;
  reconnecting: boolean;
  temporary: boolean;
  deckPath?: string;
  relativePath?: string;
  deckId?: string;
  workspace?: string;
};

export class LiveCoordinator implements SessionLive {
  private readonly hosts = new Map<string, HostBinding>();
  private readonly guests = new Map<string, GuestBinding>();
  private warnedEmbed = false;

  constructor(private readonly ui: LiveUi) {}

  locate(key: string): { deckPath: string; linkedRoots: string[] } | undefined {
    const guest = this.guestByKey(key);
    if (guest?.deckPath) return { deckPath: guest.deckPath, linkedRoots: guest.linkedRoots };
    return undefined;
  }

  isGuest(key: string): boolean {
    return Boolean(this.guestByKey(key));
  }

  canUseManim(key: string): boolean {
    return !this.isGuest(key);
  }

  async start(key: string): Promise<void> {
    if (!this.ui.isFile(key)) {
      this.ui.message("warn", "Save the deck as a file before sharing it.");
      return;
    }
    if (this.hosts.has(key)) return this.copyInvite(key);
    let endpoint: LiveEndpoint;
    try {
      endpoint = await this.ui.withProgress("Connecting to the SlidePix network…", () => openLiveEndpoint(this.ui.relay()));
    } catch (error) {
      this.ui.message("error", error instanceof Error ? error.message : "Live collaboration is not available on this platform.");
      return;
    }
    if (!endpoint.online) this.ui.message("warn", "SlidePix is not connected to a relay. Only people on this network may be able to join.");
    const secret = randomBytes(32);
    const invite = encodeInvite(endpoint.ticket, secret);
    const roots = this.ui.linkedRoots(key);
    const deckPath = this.ui.deckPath(key);
    const binding: HostBinding = { key, endpoint, invite, peers: [], session: undefined as unknown as HostSession };
    binding.session = new HostSession({
      displayName: this.displayName(),
      deckName: path.basename(deckPath),
      relativePath: deckRelativePath(deckPath, roots),
      secret,
      requireApproval: this.ui.requireApproval(),
      endpointId: endpoint.id,
      getText: () => this.ui.text(key),
      applyText: (text, base) => this.ui.applyText(key, text, base),
      approve: (name, id) => this.approve(name, id, path.basename(deckPath)),
      storeAsset: (bytes, name, mime) => storeEmbeddedBytes(nodeFiles(), deckPath, bytes, name, mime),
      readAsset: (reference, storage) => this.readHostAsset(deckPath, roots, reference, storage),
      allowAsset: (reference, storage) => this.assetIsReferenced(binding, reference, storage),
      embedMedia: (elementIds) => this.ui.embedMedia(key, elementIds),
      embedBibliography: () => this.ui.embedBibliography(key),
      save: async () => { await this.ui.save(key); },
      revisionOf: revisionForText,
      onPeers: (peers) => { binding.peers = peers; this.announce(key); this.refreshStatus(); },
      onStatus: (message) => this.ui.log(message)
    });
    binding.session.listen(endpoint);
    this.hosts.set(key, binding);
    await this.ui.clipboardWrite(invite);
    this.announce(key);
    this.refreshStatus();
    const action = await this.ui.confirm(`Invitation copied. Fingerprint ${fingerprint(endpoint.id)}.`, ["Copy again", "Stop"]);
    if (action === "Copy again") await this.copyInvite(key);
    if (action === "Stop") await this.stop(key);
  }

  async join(inviteText?: string): Promise<void> {
    let clipboard = "";
    try { clipboard = await this.ui.clipboardRead(); } catch { clipboard = ""; }
    const seeded = inviteText ?? (decodeInvite(clipboard) ? clipboard.trim() : "");
    const entered = inviteText ? seeded : await this.ui.input({ title: "Join SlidePix live collaboration", prompt: "Paste a SlidePix live invitation", value: seeded });
    if (!entered) return;
    const invite = decodeInvite(entered);
    if (!invite) {
      this.ui.message("error", "That SlidePix invitation is not valid.");
      return;
    }
    let endpoint: LiveEndpoint;
    try {
      endpoint = await this.ui.withProgress("Joining the SlidePix session…", () => openLiveEndpoint(this.ui.relay()));
    } catch (error) {
      this.ui.message("error", error instanceof Error ? error.message : "Live collaboration is not available on this platform.");
      return;
    }
    const sessionId = randomUUID();
    const binding: GuestBinding = {
      sessionId,
      session: undefined as unknown as GuestSession,
      endpoint,
      ticket: invite.ticket,
      secret: invite.secret,
      peers: [],
      hostName: "Host",
      status: "joined",
      canEdit: true,
      linkedRoots: [],
      stopping: false,
      reconnecting: false,
      temporary: true
    };
    binding.session = new GuestSession({
      displayName: this.displayName(),
      secret: invite.secret,
      revisionOf: revisionForText,
      requestId: () => randomUUID(),
      getText: () => binding.key ? this.ui.text(binding.key) : "",
      applyText: async (text, base) => {
        if (!binding.key) return false;
        const applied = await this.ui.applyText(binding.key, text, base);
        if (applied) await this.ui.save(binding.key);
        return applied;
      },
      prepareMirror: (relativePath, text) => this.prepareMirror(binding, relativePath, text),
      writeAsset: async (reference, storage, bytes, hash) => {
        if (!binding.deckPath) throw new Error("The shared deck is not ready.");
        await writeMirroredBytes(binding.deckPath, { reference, storage }, bytes, binding.linkedRoots, hash);
      },
      onPeers: (peers, self, hostName) => {
        binding.peers = peers;
        binding.self = self;
        binding.hostName = hostName;
        if (binding.key) this.announce(binding.key);
        this.refreshStatus();
      },
      onAssets: (references) => {
        if (binding.key) this.ui.post(binding.key, { version: 2, type: "assetsUpdated", references });
      },
      onError: (message) => this.ui.message("error", `SlidePix live: ${message}`),
      onDisconnected: () => { void this.reconnect(binding); },
      onEnded: (message) => {
        binding.status = "ended";
        binding.canEdit = false;
        if (binding.key) this.announce(binding.key);
        void this.ui.confirm(`${message} You can save a copy of the deck.`, ["Save a copy"]).then((choice) => {
          if (choice && binding.key) void this.saveCopy(binding.key);
        });
      },
      canEdit: (value) => { binding.canEdit = value; }
    });
    this.guests.set(sessionId, binding);
    try {
      const link = await endpoint.connect(invite.ticket);
      binding.session.attach(link, endpoint.id);
    } catch (error) {
      this.ui.message("error", error instanceof Error ? error.message : "Could not join the live session.");
      await endpoint.close().catch(() => undefined);
      this.guests.delete(sessionId);
    }
  }

  async copyInvite(key: string): Promise<void> {
    const host = this.hosts.get(key);
    const guest = this.guestByKey(key);
    if (!host?.invite) {
      this.ui.message("info", guest ? "Ask the host to copy the invitation." : "Start a live session before copying an invitation.");
      return;
    }
    await this.ui.clipboardWrite(host.invite);
    this.ui.message("info", "SlidePix invitation copied.");
  }

  async stop(key?: string): Promise<void> {
    if (!key) {
      await Promise.all([...this.hosts.keys()].map((item) => this.stopHost(item)));
      await Promise.all([...this.guests.values()].map((guest) => this.stopGuest(guest)));
      return;
    }
    if (this.hosts.has(key)) await this.stopHost(key);
    const guest = this.guestByKey(key);
    if (guest) await this.stopGuest(guest);
  }

  async saveCopy(key: string): Promise<void> {
    const guest = this.guestByKey(key);
    if (!guest?.deckPath || !guest.relativePath) return;
    const folder = await this.ui.pickFolder({ title: guest.temporary ? "Folder for this deck and its media" : "Folder for a copy of this deck", openLabel: guest.temporary ? "Save locally" : "Save a copy" });
    if (!folder) return;
    try {
      if (guest.temporary) await this.adoptFolder(guest, folder);
      else await copyDeckSnapshot(guest.deckPath, folder, guest.linkedRoots);
    } catch (error) {
      this.ui.message("error", error instanceof Error ? error.message : "Could not save the deck locally.");
      return;
    }
    this.ui.message("info", guest.temporary ? `This deck is now stored in ${folder}.` : `Saved a copy in ${folder}.`);
  }

  async saveOnHost(key: string): Promise<void> {
    const guest = this.guestByKey(key);
    if (!guest) return void this.ui.save(key);
    await guest.session.saveHost();
    await this.ui.save(key);
  }

  async importAsset(key: string, bytes: Uint8Array, name: string, mime: string): Promise<{ reference: string; storage: "embedded" } | { error: string }> {
    const guest = this.guestByKey(key);
    if (!guest?.deckPath) return { error: "The shared deck is not ready." };
    try {
      if (!this.warnedEmbed) {
        this.warnedEmbed = true;
        this.ui.message("info", "During a live session, media is embedded in the host deck.");
      }
      const reference = await guest.session.uploadAsset(bytes, name, mime);
      await writeMirroredBytes(guest.deckPath, { reference, storage: "embedded" }, bytes, guest.linkedRoots);
      this.ui.post(key, { version: 2, type: "assetsUpdated", references: [reference] });
      return { reference, storage: "embedded" };
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Could not upload media." };
    }
  }

  async embedOnHost(key: string, elementIds?: string[]): Promise<boolean> {
    const guest = this.guestByKey(key);
    if (!guest) return false;
    await guest.session.embedMedia(elementIds);
    return true;
  }

  async embedBibliographyOnHost(key: string): Promise<boolean> {
    const guest = this.guestByKey(key);
    if (!guest) return false;
    await guest.session.embedBibliography();
    return true;
  }

  presence(key: string, presence: { slideId?: string; elementIds: string[]; editingElementId?: string; preview?: { slideId: string; poses: { id: string; x: number; y: number; width: number; height: number; rotation: number }[] } }): void {
    const frame = { type: "presence" as const, slideId: presence.slideId, elementIds: presence.elementIds, editingElementId: presence.editingElementId, preview: presence.preview, name: this.displayName() };
    this.hosts.get(key)?.session.setLocalPresence(frame);
    this.guestByKey(key)?.session.setPresence(frame);
  }

  async ensureAssets(key: string): Promise<void> {
    const guest = this.guestByKey(key);
    if (!guest?.deckPath) return;
    const parsed = parseDeckText(this.ui.text(key));
    if (!parsed.ok) return;
    const missing = await missingMedia(guest.deckPath, parsed.deck, guest.linkedRoots);
    if (missing.length) await guest.session.ensureAssets(missing);
  }

  announce(key: string): void {
    this.ui.post(key, this.collaborationMessage(key));
  }

  documentChanged(key: string): void {
    const host = this.hosts.get(key);
    if (host && !host.session.applying) host.session.onDocument(this.ui.text(key));
    const guest = this.guestByKey(key);
    if (guest && !guest.session.applying) guest.session.onDocument(this.ui.text(key));
  }

  async panelClosed(key: string): Promise<void> {
    const guest = this.guestByKey(key);
    if (guest) await guest.session.flush(LIVE_LIMITS.guestFlushMs);
    if (!this.hosts.has(key)) return;
    if (await this.ui.hasOtherEditors(key)) return;
    const stop = await this.ui.confirm(`Close the live session for ${path.basename(this.ui.deckPath(key))}? Guests will be disconnected.`, ["Stop session", "Keep sharing"]);
    if (stop === "Stop session") await this.stop(key);
  }

  private async prepareMirror(binding: GuestBinding, relativePath: string, text: string): Promise<{ deckPath: string; linkedRoots: string[] }> {
    if (binding.deckPath && binding.linkedRoots.length) return { deckPath: binding.deckPath, linkedRoots: binding.linkedRoots };
    const parsed = parseDeckText(text);
    const deckId = parsed.ok ? parsed.deck.id : relativePath;
    const deckName = parsed.ok ? parsed.deck.metadata.title || path.basename(relativePath) : path.basename(relativePath);
    const place = await this.placeFor(deckId, deckName);
    const temporary = place.mode === "temporary";
    const paths = temporary
      ? mirrorPaths(path.join(this.ui.storageDir, "live", binding.sessionId), relativePath)
      : { workspace: place.folder, deckPath: containedDeckPath(place.folder, relativePath) };
    await mkdir(path.dirname(paths.deckPath), { recursive: true });
    await writeFile(paths.deckPath, text, "utf8");
    this.ui.mountGuest(binding.sessionId, paths.workspace);
    binding.deckPath = paths.deckPath;
    binding.linkedRoots = [paths.workspace];
    binding.temporary = temporary;
    binding.deckId = deckId;
    binding.relativePath = relativePath;
    binding.workspace = paths.workspace;
    binding.session.deckPath = paths.deckPath;
    binding.session.linkedRoots = binding.linkedRoots;
    binding.key = await this.ui.openGuest(binding.sessionId, relativePath, paths.workspace, text);
    this.refreshStatus();
    return { deckPath: paths.deckPath, linkedRoots: binding.linkedRoots };
  }

  private async placeFor(deckId: string, deckName: string): Promise<GuestPlace> {
    const places = await readPlaces();
    const remembered = places[deckId];
    const folderExists = remembered?.mode === "folder" ? await directoryExists(remembered.folder) : false;
    const selected = selectGuestPlace(remembered, folderExists);
    if (selected?.mode === "folder") this.ui.message("info", `Opening “${deckName}” from ${selected.folder}.`);
    if (selected) return selected;
    const choice = await this.ui.confirm(`Where should “${deckName}” be stored on this computer?`, ["Choose a folder", "Temporary folder"]);
    let place: GuestPlace = { mode: "temporary" };
    if (choice === "Choose a folder") {
      const picked = await this.ui.pickFolder({ title: "Folder for this deck and its media", openLabel: "Store the deck here" });
      if (picked) place = { mode: "folder", folder: picked };
    }
    places[deckId] = place;
    await writePlaces(places);
    return place;
  }

  private async adoptFolder(guest: GuestBinding, folder: string): Promise<void> {
    if (!guest.deckPath || !guest.relativePath || !guest.deckId || !guest.workspace) throw new Error("The shared deck is not ready.");
    const previousWorkspace = guest.workspace;
    const deckPath = await relocateMirror(guest.deckPath, folder, guest.relativePath, guest.linkedRoots);
    this.ui.mountGuest(guest.sessionId, folder);
    guest.deckPath = deckPath;
    guest.workspace = folder;
    guest.linkedRoots = [folder];
    guest.session.deckPath = deckPath;
    guest.session.linkedRoots = [folder];
    guest.temporary = false;
    const places = await readPlaces();
    places[guest.deckId] = { mode: "folder", folder };
    await writePlaces(places);
    if (guest.key) this.announce(guest.key);
    const tempRoot = path.join(this.ui.storageDir, "live", guest.sessionId);
    const previous = path.resolve(previousWorkspace);
    const next = path.resolve(folder);
    if (previous !== next && previous.startsWith(`${path.resolve(tempRoot)}${path.sep}`)) {
      await rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async reconnect(binding: GuestBinding): Promise<void> {
    if (binding.stopping || binding.status === "ended" || binding.reconnecting) return;
    binding.reconnecting = true;
    binding.status = "reconnecting";
    if (binding.key) this.announce(binding.key);
    const started = Date.now();
    let delay = 1000;
    while (!binding.stopping && binding.status === "reconnecting" && Date.now() - started < LIVE_LIMITS.reconnectMaxMs) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        const link = await binding.endpoint.connect(binding.ticket);
        binding.status = "joined";
        binding.reconnecting = false;
        binding.session.attach(link, binding.endpoint.id);
        return;
      } catch {
        delay = Math.min(30_000, delay * 2);
      }
    }
    binding.reconnecting = false;
    if (!binding.stopping && binding.status === "reconnecting") {
      binding.status = "ended";
      binding.canEdit = false;
      if (binding.key) this.announce(binding.key);
    }
  }

  private collaborationMessage(key: string): HostToWebviewMessage {
    const host = this.hosts.get(key);
    if (host) {
      return {
        version: 2,
        type: "collaboration",
        status: "hosting",
        role: "host",
        canEdit: true,
        hostName: this.displayName(),
        self: { id: host.endpoint.id, name: this.displayName(), color: colorForId(host.endpoint.id), elementIds: [] },
        peers: host.peers
      };
    }
    const guest = this.guestByKey(key);
    if (guest) {
      return {
        version: 2,
        type: "collaboration",
        status: guest.status,
        role: "guest",
        canEdit: guest.canEdit,
        hostName: guest.hostName,
        self: guest.self,
        peers: guest.peers,
        temporaryMirror: guest.temporary
      };
    }
    return { version: 2, type: "collaboration", status: "off", role: "none", canEdit: true, peers: [] };
  }

  private async stopHost(key: string): Promise<void> {
    const host = this.hosts.get(key);
    if (!host) return;
    this.hosts.delete(key);
    await host.session.stop();
    await host.endpoint.close().catch(() => undefined);
    this.announce(key);
    this.refreshStatus();
  }

  private async stopGuest(guest: GuestBinding): Promise<void> {
    guest.stopping = true;
    guest.status = "ended";
    guest.canEdit = false;
    await guest.session.flush(LIVE_LIMITS.guestFlushMs);
    guest.session.close();
    await guest.endpoint.close().catch(() => undefined);
    this.guests.delete(guest.sessionId);
    this.ui.unmountGuest(guest.sessionId);
    if (guest.key) this.announce(guest.key);
    this.refreshStatus();
  }

  private guestByKey(key: string): GuestBinding | undefined {
    for (const guest of this.guests.values()) if (guest.key === key) return guest;
    return undefined;
  }

  private async approve(name: string, id: string, deckName: string): Promise<boolean> {
    const choice = await Promise.race([
      this.ui.confirm(`${name} wants to join “${deckName}” (${id}).`, ["Allow", "Deny"]),
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), LIVE_LIMITS.approvalTimeoutMs))
    ]);
    return choice === "Allow";
  }

  private assetIsReferenced(binding: HostBinding, reference: string, storage: "embedded" | "linked"): boolean {
    return binding.session.sequencer.knownTexts().some((text) => {
      const parsed = parseDeckText(text);
      return parsed.ok && referencedMedia(parsed.deck).some((item) => item.reference === reference && item.storage === storage);
    });
  }

  private async readHostAsset(deckPath: string, roots: string[], reference: string, storage: "embedded" | "linked"): Promise<Uint8Array | undefined> {
    try { return await readFile(resolveMediaPath(deckPath, reference, storage, roots)); }
    catch { return undefined; }
  }

  private displayName(): string {
    const configured = this.ui.displayName().trim();
    const fallback = userInfo().username || "Guest";
    return (configured || fallback).slice(0, 80);
  }

  private refreshStatus(): void {
    const hostCount = [...this.hosts.values()].reduce((sum, host) => sum + host.peers.length, 0);
    const guestCount = this.guests.size;
    const total = hostCount + guestCount;
    if (!this.hosts.size && !guestCount) {
      this.ui.status(undefined);
      return;
    }
    this.ui.status(`SlidePix Live · ${Math.max(total, this.hosts.size ? hostCount : 1)}`);
  }
}

function placesPath(): string {
  return path.join(homedir(), ".slidepix", "guest-places.json");
}

async function readPlaces(): Promise<Record<string, GuestPlace>> {
  try {
    const parsed = JSON.parse(await readText(placesPath(), "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, GuestPlace>;
  } catch {
    return {};
  }
}

async function writePlaces(places: Record<string, GuestPlace>): Promise<void> {
  await mkdir(path.dirname(placesPath()), { recursive: true });
  await writeFile(placesPath(), `${JSON.stringify(places, null, 2)}\n`, "utf8");
}

async function directoryExists(folder: string): Promise<boolean> {
  try {
    const { stat } = await import("node:fs/promises");
    return (await stat(folder)).isDirectory();
  } catch {
    return false;
  }
}
