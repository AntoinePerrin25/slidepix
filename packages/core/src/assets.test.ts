import { mkdir, mkdtemp, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { deckAssetDirectory, deckMediaReferences, normalizeAssetReference, resolveAssetPath, resolveMediaPath } from "./assets.js";
import { createDeck, elementSchema, type Deck } from "./schema.js";

function image(id: string, src: string, hidden = false): Deck["slides"][number]["elements"][number] {
  return {
    id,
    morphKey: id,
    type: "image",
    name: id,
    src,
    storage: "embedded",
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    opacity: 1,
    z: 1,
    locked: false,
    hidden,
    crop: { x: 0, y: 0, width: 1, height: 1 },
    borderRadius: 0,
    edgeFade: 0,
    border: { width: 0, color: "transparent" },
    lockAspectRatio: true
  };
}

describe("deckMediaReferences", () => {
  it("skips hidden slides and elements unless asked", () => {
    const deck = createDeck("Assets");
    deck.slides[0]!.elements = [image("visible", "shown.png"), image("hidden-element", "hidden.png", true)];
    deck.slides.push({ ...deck.slides[0]!, id: "hidden-slide", hidden: true, elements: [image("on-hidden", "slide.png")] });
    expect([...deckMediaReferences(deck).values()].map((item) => item.reference)).toEqual(["shown.png"]);
    expect([...deckMediaReferences(deck, { includeHidden: true }).values()].map((item) => item.reference).sort()).toEqual(["hidden.png", "shown.png", "slide.png"]);
    deck.bibliography = { ...deck.bibliography, file: "refs.bib", storage: "embedded" };
    expect([...deckMediaReferences(deck).values()].map((item) => `${item.storage}:${item.reference}`)).toContain("embedded:refs.bib");
  });

  it("collects layout, component, chart, manim, poster, and slot media, and skips placeholders", () => {
    const deck = createDeck("Media");
    const picture = image("photo", "photo.png");
    deck.layouts.stage = {
      name: "Stage",
      backgroundImage: { src: "layout.png", storage: "linked" },
      elements: [picture, image("slot-image", "placeholder")]
    };
    deck.layouts.stage.elements[1] = { ...image("slot-image", "placeholder"), placeholder: { role: "image", prompt: "Drop" } };
    deck.components.logo = { name: "Logo", width: 100, height: 100, elements: [image("logo", "logo.png")] };
    deck.slides[0]!.layout = "stage";
    deck.slides[0]!.slots = { "slot-image": { src: "replaced.png", storage: "linked" } };
    deck.slides[0]!.elements = [
      image("plain", "   "),
      { ...image("prompt", "placeholder"), placeholder: { role: "image", prompt: "Drop" } },
      elementSchema.parse({ id: "clip", morphKey: "clip", type: "video", x: 0, y: 0, width: 10, height: 10, src: "clip.mp4", poster: "poster.jpg", posterStorage: "linked" }),
      elementSchema.parse({ id: "sound", morphKey: "sound", type: "audio", x: 0, y: 20, width: 10, height: 10, src: "clip.mp3", storage: "linked" }),
      elementSchema.parse({ id: "scene", morphKey: "scene", type: "manim", x: 0, y: 0, width: 16, height: 9, script: "scene.py", outputMedia: { src: "scene.mp4", storage: "embedded" } }),
      elementSchema.parse({
        id: "chart", morphKey: "chart", type: "chart", chart: "bar", x: 0, y: 0, width: 10, height: 10,
        sheet: { headers: ["A"], roles: ["category"], rows: [["A"]], source: { src: "sheet.xlsx", storage: "embedded" } }
      })
    ];
    const hidden = { ...deck.slides[0]!, id: "hidden", hidden: true, backgroundImage: { src: "hidden-bg.png", storage: "embedded" as const }, elements: [] };
    deck.slides.push(hidden);

    const visible = [...deckMediaReferences(deck).values()].map((item) => `${item.storage}:${item.reference}`).sort();
    expect(visible).toEqual([
      "embedded:clip.mp4",
      "embedded:logo.png",
      "embedded:photo.png",
      "embedded:scene.mp4",
      "embedded:sheet.xlsx",
      "linked:clip.mp3",
      "linked:layout.png",
      "linked:poster.jpg",
      "linked:replaced.png"
    ]);
    expect([...deckMediaReferences(deck, { includeHidden: true }).values()].map((item) => item.reference)).toContain("hidden-bg.png");

    const poster = elementSchema.parse({
      id: "poster-default", morphKey: "poster-default", type: "video", x: 0, y: 0, width: 10, height: 10, src: "clip.mp4", poster: "plain-poster.jpg"
    });
    if (poster.type !== "video") throw new Error("expected a video");
    delete (poster as { posterStorage?: string }).posterStorage;
    deck.slides[0]!.elements.push(poster);
    deck.slides[0]!.slots["inherited"] = { src: "inherited.png" };
    deck.layouts.stage.elements.push(image("inherited", "carrier.png"));
    deck.slides[0]!.slots["inherited-video"] = { src: "slot.mp4" };
    deck.layouts.stage.elements.push(elementSchema.parse({
      id: "inherited-video", morphKey: "inherited-video", type: "video", x: 0, y: 0, width: 10, height: 10, src: "carrier.mp4", storage: "linked"
    }));
    const withDefaults = [...deckMediaReferences(deck).values()];
    expect(withDefaults).toContainEqual({ reference: "plain-poster.jpg", storage: "embedded" });
    expect(withDefaults).toContainEqual({ reference: "inherited.png", storage: "embedded" });
    expect(withDefaults).toContainEqual({ reference: "slot.mp4", storage: "linked" });
    deck.slides[0]!.slots["title"] = { src: "ignored.png" };
    expect([...deckMediaReferences(deck).values()].map((item) => item.reference)).not.toContain("ignored.png");
  });
});

describe("asset path containment", () => {
  it("names the sibling asset directory and normalizes separators", () => {
    expect(deckAssetDirectory("/talks/demo.slidepix.json")).toBe("/talks/demo.assets");
    expect(deckAssetDirectory("/talks/notes.json")).toBe("/talks/notes.json.assets");
    expect(normalizeAssetReference(".\\photos\\hero.png")).toBe("photos/hero.png");
    expect(normalizeAssetReference("./hero.png")).toBe("hero.png");
  });

  it("resolves an embedded file inside the asset directory and rejects absolute, empty, NUL, and escaping paths", () => {
    const deckPath = path.join("/tmp", "decks", "talk.slidepix.json");
    expect(resolveAssetPath(deckPath, "./photos/hero.png")).toBe(path.resolve("/tmp/decks/talk.assets/photos/hero.png"));
    expect(resolveMediaPath(deckPath, "hero.png", "embedded", ["/elsewhere"])).toBe(path.resolve("/tmp/decks/talk.assets/hero.png"));
    expect(resolveMediaPath(deckPath, "hero.png")).toBe(path.resolve("/tmp/decks/talk.assets/hero.png"));
    for (const reference of ["", "../secret", "/etc/passwd", "photos/\0secret"]) {
      expect(() => resolveAssetPath(deckPath, reference)).toThrow(/relative|escapes/);
    }
  });

  it("keeps linked media inside an allowed root and rejects a prefix lookalike or a drive path", async () => {
    const parent = await mkdtemp(path.join(tmpdir(), "slidepix-linked-"));
    const workspace = path.join(parent, "workspace");
    const lookalike = path.join(parent, "workspace-evil");
    await mkdir(path.join(workspace, "decks"), { recursive: true });
    await mkdir(lookalike);
    const deckPath = path.join(workspace, "decks", "talk.slidepix.json");
    const realWorkspace = await realpath(workspace);
    expect(resolveMediaPath(deckPath, "../chart.png", "linked", [workspace])).toBe(path.join(realWorkspace, "chart.png"));
    expect(() => resolveMediaPath(deckPath, "../../workspace-evil/secret", "linked", [workspace])).toThrow(/workspace roots/);
    expect(() => resolveMediaPath(deckPath, "C:/secret", "linked", [workspace])).toThrow(/relative/);
    expect(() => resolveMediaPath(deckPath, "/etc/passwd", "linked", [workspace])).toThrow(/relative/);
  });

  it("follows a symlink only when the real file stays inside the asset directory", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "slidepix-assets-"));
    const deckPath = path.join(root, "talk.slidepix.json");
    const assets = deckAssetDirectory(deckPath);
    await mkdir(path.join(assets, "nested"), { recursive: true });
    await writeFile(path.join(assets, "nested", "picture.png"), "pixels");
    await symlink(path.join(assets, "nested", "picture.png"), path.join(assets, "alias.png"));
    await expect(realpath(resolveAssetPath(deckPath, "alias.png"))).resolves.toBe(await realpath(path.join(assets, "nested", "picture.png")));

    const secret = path.join(root, "secret.txt");
    await writeFile(secret, "secret");
    await symlink(secret, path.join(assets, "escape.png"));
    expect(() => resolveAssetPath(deckPath, "escape.png")).toThrow(/escapes/);
  });
});
