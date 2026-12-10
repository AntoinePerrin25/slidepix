import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDeck, parseDeckText, serializeDeck } from "@slidepix/core";
import { revisionForText } from "./document-revision.js";
import { EditorServer } from "./editor-server.js";
import { sharedMergeDriverCommand } from "./git-driver.js";
import type { IdePort } from "./ide.js";
import { buildProjectArchive, readStoredZip } from "./project-export.js";
import { DeckSession } from "./session.js";

const directories: string[] = [];

afterEach(async () => {
  const { rm } = await import("node:fs/promises");
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("editor-invariant project export", () => {
  it("writes the same canonical deck and archive entries for a fixed project", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "slidepix-invariant-"));
    directories.push(directory);
    const deck = createDeck("Invariant");
    deck.metadata.author = "SlidePix";
    const deckPath = path.join(directory, "talk.slidepix.json");
    await writeFile(deckPath, serializeDeck(deck));
    const first = await buildProjectArchive(deck, deckPath, [directory]);
    const second = await buildProjectArchive(structuredClone(deck), deckPath, [directory]);
    const firstEntries = [...readStoredZip(first.bytes).keys()].sort();
    const secondEntries = [...readStoredZip(second.bytes).keys()].sort();
    expect(firstEntries).toEqual(["talk.slidepix.json"]);
    expect(secondEntries).toEqual(firstEntries);
    const archived = new TextDecoder().decode(readStoredZip(first.bytes).get("talk.slidepix.json"));
    expect(archived).toBe(serializeDeck(deck));
    expect(parseDeckText(archived).ok).toBe(true);
  });
});

describe("shared git merge driver", () => {
  it("uses one launcher path and does not embed an editor runtime", () => {
    const command = sharedMergeDriverCommand("/home/pix");
    expect(command).toBe("sh '/home/pix/.slidepix/git/slidepix-merge' \"%O\" \"%A\" \"%B\"");
    expect(sharedMergeDriverCommand("/home/pix")).toBe(command);
    expect(command).not.toContain("ELECTRON");
    expect(command).not.toContain("Code");
  });
});

describe("deck session document replacement", () => {
  it("applies the exact text and refuses a stale revision", async () => {
    const deck = createDeck("Edit");
    let text = serializeDeck(deck);
    const applied: string[] = [];
    const messages: { type: string; accepted?: boolean; reason?: string }[] = [];
    const ide = fakeIde(() => text, async (next) => {
      applied.push(next);
      text = next;
      return true;
    });
    const session = new DeckSession(ide);
    const current = revisionForText(text);
    await session.handle("deck", { version: 2, type: "replaceDocument", requestId: "ok", baseRevision: current, text: text.replace("Edit", "Saved") });
    expect(applied).toEqual([text]);
    expect(text).toContain("Saved");
    await session.handle("deck", { version: 2, type: "replaceDocument", requestId: "stale", baseRevision: "not-the-current-revision", text: text.replace("Saved", "Lost") });
    expect(text).toContain("Saved");
    expect(text).not.toContain("Lost");
    expect(messages.at(-1)).toMatchObject({ type: "documentEditResult", accepted: false, reason: "stale" });

    function fakeIde(read: () => string, apply: (next: string) => Promise<boolean>): IdePort {
      return {
        settings: async () => ({ selectionHighlight: "dim-and-blink", manimExecutable: "", liveDisplayName: "", liveRelayMode: "default", liveRelayUrls: [], liveRequireApproval: true }),
        writeSetting: async () => undefined,
        log: () => undefined,
        appendLog: () => undefined,
        showLog: () => undefined,
        message: () => undefined,
        confirm: async () => undefined,
        input: async () => undefined,
        quickPick: async () => undefined,
        openFile: async () => undefined,
        saveFile: async () => undefined,
        pickFolder: async () => undefined,
        withProgress: (_options, run) => run(() => undefined, new AbortController().signal),
        clipboardWrite: async () => undefined,
        clipboardRead: async () => "",
        openExternal: async () => undefined,
        openPath: async () => undefined,
        readText: async () => read(),
        applyText: async (_key, next) => apply(next),
        saveDocument: async () => true,
        isDirty: () => false,
        linkedRoots: () => [],
        deckPath: () => "/tmp/talk.slidepix.json",
        post: (_key, message) => messages.push(message),
        assetUris: () => ({ uri: "http://127.0.0.1/embedded/", linkedUri: "http://127.0.0.1/linked/" }),
        openPresenter: () => undefined,
        postPresenter: () => undefined,
        files: { readFile: async () => new Uint8Array(), writeFile: async () => undefined, deleteFile: async () => undefined, stat: async () => undefined, readDirectory: async () => [], createDirectory: async () => undefined },
        watchFile: () => ({ dispose() {} })
      };
    }
  });
});

describe("jetbrains editor bridge", () => {
  it("serves the webview only with the session token and injects acquireVsCodeApi", async () => {
    const server = new EditorServer(path.join(tmpdir(), "slidepix-media"), () => undefined);
    await server.start();
    try {
      const page = server.open("deck", "/tmp/talk.slidepix.json", ["/tmp"]);
      const response = await fetch(server.editorUrl(page));
      const html = await response.text();
      expect(response.status).toBe(200);
      expect(html).toContain("acquireVsCodeApi");
      expect(html).toContain("127.0.0.1");
      const origin = new URL(server.editorUrl(page)).origin;
      expect((await fetch(`${origin}/editor`)).status).toBe(401);
      expect((await fetch(server.editorUrl(page).replace(`/s/${page.token}/`, "/s/wrong-token/"))).status).toBe(401);
    } finally {
      server.dispose();
    }
  });
});
