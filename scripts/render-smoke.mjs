import { spawn } from "node:child_process";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDeckText, renderDeckDocument, slideSize } from "../packages/core/dist/index.js";
import { resolveMediaPath } from "../packages/core/dist/assets.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const input = resolve(process.argv[2] ?? resolve(root, "examples/slidepix-demo.slidepix.json"));
const output = resolve(process.argv[3] ?? "/private/tmp/slidepix-render-smoke");
const parsed = parseDeckText(await readFile(input, "utf8"));
if (!parsed.ok) throw new Error(parsed.message);
await mkdir(output, { recursive: true });
await mkdir(resolve(output, "slides"), { recursive: true });
const assets = new Map();
for (const slide of parsed.deck.slides) for (const element of slide.elements) {
  if (element.type === "image" || element.type === "video" || element.type === "audio") {
    await loadAsset(element.src, element.storage);
    if (element.type === "video" && element.poster) await loadAsset(element.poster, "embedded");
  } else if (element.type === "manim" && element.outputMedia) {
    await loadAsset(element.outputMedia.src, element.outputMedia.storage);
  }
}
const asset = (reference, storage) => assets.get(`${storage}:${reference}`) ?? reference;
const browser = browserExecutable();
const profile = resolve(tmpdir(), `slidepix-smoke-${process.pid}`);

await renderHtml(browser, renderDeckDocument(parsed.deck, asset, { mode: "print" }), {
  pdf: resolve(output, "deck.pdf")
});
const visibleSlides = parsed.deck.slides.filter((slide) => !slide.hidden);
const pageOf = (slide) => slideSize(parsed.deck.size, slide.orientation ?? "landscape");
const contactColumns = 2;
const contactRows = Math.max(1, Math.ceil(visibleSlides.length / contactColumns));
const contactGap = 32;
const contactPad = 32;
let contactHeight = contactPad * 2 + contactGap * Math.max(0, contactRows - 1);
for (let row = 0; row < contactRows; row += 1) {
  const rowSlides = visibleSlides.slice(row * contactColumns, (row + 1) * contactColumns);
  contactHeight += rowSlides.length ? Math.max(...rowSlides.map((slide) => pageOf(slide).height)) : parsed.deck.size.height;
}
await renderHtml(browser, renderDeckDocument(parsed.deck, asset, { mode: "contact", columns: contactColumns }), {
  screenshot: resolve(output, "contact.png"),
  width: parsed.deck.size.width * contactColumns + contactGap * (contactColumns - 1) + contactPad * 2,
  height: contactHeight
});
for (const [index, slide] of visibleSlides.entries()) {
  const slidePath = resolve(output, "slides", `slide-${String(index + 1).padStart(2, "0")}.png`);
  const page = pageOf(slide);
  await renderHtml(browser, renderDeckDocument(parsed.deck, asset, { mode: "frame", selectedSlideIds: [slide.id] }), {
    screenshot: slidePath,
    width: page.width,
    height: page.height
  });
  if (index === Math.min(1, visibleSlides.length - 1)) {
    await renderHtml(browser, renderDeckDocument(parsed.deck, asset, { mode: "frame", selectedSlideIds: [slide.id] }), {
      screenshot: resolve(output, "single-slide.png"),
      width: page.width,
      height: page.height
    });
  }
}

const pdf = await stat(resolve(output, "deck.pdf"));
const png = await stat(resolve(output, "contact.png"));
const singlePng = await stat(resolve(output, "single-slide.png"));
console.log(JSON.stringify({ pdfBytes: pdf.size, pngBytes: png.size, singlePngBytes: singlePng.size, slidePngs: visibleSlides.length, output }));

async function renderHtml(executable, html, target) {
  const htmlPath = resolve(profile, `${Math.random().toString(16).slice(2)}.html`);
  await mkdir(profile, { recursive: true });
  await writeFile(htmlPath, html);
  const args = [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--hide-scrollbars",
    "--allow-file-access-from-files",
    `--user-data-dir=${profile}`,
    "--virtual-time-budget=10000"
  ];
  if (target.pdf) args.push("--no-pdf-header-footer", `--print-to-pdf=${target.pdf}`);
  if (target.screenshot) args.push(`--window-size=${target.width},${target.height}`, `--screenshot=${target.screenshot}`);
  args.push(htmlPath);
  await run(executable, args);
  const produced = target.pdf ?? target.screenshot;
  if (!existsSync(produced)) throw new Error(`Browser did not write ${produced}`);
}

function run(executable, args) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(executable, args, { stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => code === 0 ? resolvePromise() : reject(new Error(`${executable} exited ${code}`)));
  });
}

function browserExecutable() {
  const candidates = process.platform === "darwin"
    ? [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        "/Applications/Chromium.app/Contents/MacOS/Chromium"
      ]
    : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge"];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error("Google Chrome or Microsoft Edge must be installed to render the smoke PDF.");
  return found;
}

async function loadAsset(reference, storage) {
  const key = `${storage}:${reference}`;
  if (assets.has(key)) return;
  const filePath = resolveMediaPath(input, reference, storage, [root, dirname(input)]);
  const bytes = await readFile(filePath);
  assets.set(key, `data:${mimeType(extname(filePath))};base64,${bytes.toString("base64")}`);
}

function mimeType(extension) {
  return ({
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml",
    ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
    ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".flac": "audio/flac"
  })[extension.toLowerCase()] ?? "application/octet-stream";
}
