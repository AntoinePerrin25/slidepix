import { execFile as execFileCallback } from "node:child_process";
import * as path from "node:path";
import { promisify } from "node:util";

const execFile = promisify(execFileCallback);

export type CommittedFile =
  | { status: "ok"; text: string }
  | { status: "untracked" }
  | { status: "unavailable"; message: string };

export function repositoryRelative(root: string, filePath: string): string | undefined {
  const relative = path.relative(root, path.resolve(filePath));
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return undefined;
  return relative.split(path.sep).join("/");
}

/** Text of `filePath` at HEAD. Does not read the working tree. */
export async function readCommittedFile(filePath: string): Promise<CommittedFile> {
  let root = "";
  try {
    const { stdout } = await execFile("git", ["-C", path.dirname(filePath), "rev-parse", "--show-toplevel"], { encoding: "utf8" });
    root = stdout.trim();
  } catch {
    return { status: "unavailable", message: "This file is not inside a Git repository, or Git is unavailable." };
  }
  if (!root) return { status: "unavailable", message: "Git did not report a repository." };
  const relative = repositoryRelative(root, filePath);
  if (!relative) return { status: "unavailable", message: "The file path is outside its Git repository." };
  try {
    const { stdout } = await execFile("git", ["-C", root, "show", `HEAD:${relative}`], { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
    return { status: "ok", text: stdout };
  } catch (error) {
    const detail = `${error instanceof Error ? error.message : ""} ${stderrOf(error)}`;
    if (/exists on disk|does not exist|not in 'HEAD'|bad revision/i.test(detail)) return { status: "untracked" };
    return { status: "unavailable", message: "Git could not read the committed version of this file." };
  }
}

function stderrOf(error: unknown): string {
  if (!error || typeof error !== "object" || !("stderr" in error)) return "";
  const stderr = error.stderr;
  return typeof stderr === "string" ? stderr : "";
}
