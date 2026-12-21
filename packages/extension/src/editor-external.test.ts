import { describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({}));

const { deckChangeIsExternal, diskWriteIsExternal } = await import("./editor");

describe("deckChangeIsExternal", () => {
  it("ignores the editor's own write and a live session", () => {
    expect(deckChangeIsExternal(true, false, "saved", "saved", "old")).toBe(false);
    expect(deckChangeIsExternal(false, true, "saved", "saved", "old")).toBe(false);
  });

  it("does not treat a user buffer edit or the user's own save as external", () => {
    expect(deckChangeIsExternal(false, false, "user edit", "saved on disk", "saved on disk", "saved on disk")).toBe(false);
    expect(deckChangeIsExternal(false, false, "saved on disk", "saved on disk", "saved on disk", "saved on disk")).toBe(false);
    expect(deckChangeIsExternal(false, false, "user edit", "user edit", "saved on disk", "user edit")).toBe(false);
    expect(deckChangeIsExternal(false, false, "user edit", "user edit", "saved on disk")).toBe(false);
  });

  it("marks a buffer that now matches a new outside disk write", () => {
    expect(deckChangeIsExternal(false, false, "from disk\n", "from disk\r\n", "previous", "previous")).toBe(true);
  });
});

describe("diskWriteIsExternal", () => {
  it("ignores the user's own save and a stale read of the last known file", () => {
    expect(diskWriteIsExternal("saved", "saved", "saved")).toBe(false);
    expect(diskWriteIsExternal("newer edit", "saved", "saved")).toBe(false);
  });

  it("marks a disk write that the open buffer does not have", () => {
    expect(diskWriteIsExternal("user edit", "from ai", "saved")).toBe(true);
  });
});
