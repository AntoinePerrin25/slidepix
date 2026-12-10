import { chmod, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import * as path from "node:path";

const ATTRIBUTES_START = "# BEGIN SlidePix";
const ATTRIBUTES_END = "# END SlidePix";
export const MANAGED_ATTRIBUTES = `${ATTRIBUTES_START}\n*.slidepix.json text eol=lf merge=slidepix\n${ATTRIBUTES_END}`;
export const MANAGED_MARKER = "slidepix.gitcollaboration";
export const DRIVER_NAME = "SlidePix semantic deck merge";

const LAUNCHER = `#!/bin/sh
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if [ -x "$HOME/.slidepix/runtime/bin/node" ]; then
  exec "$HOME/.slidepix/runtime/bin/node" "$DIR/slidepix-merge-driver.cjs" "$@"
fi
if [ -f "$DIR/node-path" ]; then
  NODE=$(cat "$DIR/node-path")
  if [ -n "$NODE" ]; then
    ELECTRON_RUN_AS_NODE=1 exec "$NODE" "$DIR/slidepix-merge-driver.cjs" "$@"
  fi
fi
exec node "$DIR/slidepix-merge-driver.cjs" "$@"
`;

export function sharedGitDirectory(home = homedir()): string {
  return path.join(home, ".slidepix", "git");
}

export function sharedMergeLauncher(home = homedir()): string {
  return path.join(sharedGitDirectory(home), "slidepix-merge");
}

/** Git config line shared by every editor on this machine. The Node binary stays in the launcher, not in the repository. */
export function sharedMergeDriverCommand(home = homedir()): string {
  return `sh ${shellQuote(sharedMergeLauncher(home).replaceAll("\\", "/"))} \"%O\" \"%A\" \"%B\"`;
}

export function addManagedAttributes(text: string): string {
  const start = text.indexOf(ATTRIBUTES_START);
  const end = text.indexOf(ATTRIBUTES_END);
  if ((start < 0) !== (end < 0) || (start >= 0 && end < start)) throw new Error("The existing .gitattributes contains an incomplete SlidePix managed block.");
  if (start >= 0) return `${text.slice(0, start)}${MANAGED_ATTRIBUTES}${text.slice(end + ATTRIBUTES_END.length)}`;
  const prefix = text.length && !text.endsWith("\n") ? `${text}\n` : text;
  return `${prefix}${prefix.length ? "\n" : ""}${MANAGED_ATTRIBUTES}\n`;
}

export function removeManagedAttributes(text: string): string {
  const start = text.indexOf(MANAGED_ATTRIBUTES);
  if (start < 0) return text;
  let before = text.slice(0, start);
  let after = text.slice(start + MANAGED_ATTRIBUTES.length);
  if (before.endsWith("\n\n")) before = before.slice(0, -1);
  if (after.startsWith("\n")) after = after.slice(1);
  return before + after;
}

export function hasManagedMarkers(text: string): boolean {
  return text.includes(ATTRIBUTES_START) || text.includes(ATTRIBUTES_END);
}

export function attributesPatch(current: string): string {
  const start = current.indexOf(ATTRIBUTES_START);
  const end = current.indexOf(ATTRIBUTES_END, Math.max(0, start));
  const previous = start >= 0 && end >= start ? current.slice(start, end + ATTRIBUTES_END.length) : "";
  const removed = previous ? previous.split("\n").map((line) => `-${line}`).join("\n") : "";
  const added = MANAGED_ATTRIBUTES.split("\n").map((line) => `+${line}`).join("\n");
  return ["--- .gitattributes", "+++ .gitattributes", "@@ SlidePix managed block @@", removed, added].filter(Boolean).join("\n");
}

export function ownsGitConfiguration(marker: string | undefined, configuredName: string | undefined, configuredDriver: string | undefined, expectedDriver: string): boolean {
  return marker === "true" && configuredName === DRIVER_NAME && configuredDriver === expectedDriver;
}

export async function installSharedMergeDriver(sourceScript: string, electronNodePath?: string, home = homedir()): Promise<string> {
  const directory = sharedGitDirectory(home);
  await mkdir(directory, { recursive: true });
  const script = path.join(directory, "slidepix-merge-driver.cjs");
  await copyFile(sourceScript, script);
  const launcher = sharedMergeLauncher(home);
  await writeFile(launcher, LAUNCHER, "utf8");
  await chmod(launcher, 0o755);
  if (electronNodePath) await writeFile(path.join(directory, "node-path"), electronNodePath, "utf8");
  return sharedMergeDriverCommand(home);
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

export async function readOptionalText(filePath: string): Promise<string> {
  try { return await readFile(filePath, "utf8"); } catch { return ""; }
}
