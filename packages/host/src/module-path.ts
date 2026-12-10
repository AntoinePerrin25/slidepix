import { createRequire } from "node:module";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

/** Directory of the running module. The esbuild CJS bundles define `__dirname`; ESM tests use `import.meta.url`. */
export function moduleDirectory(): string {
  if (typeof __dirname === "string") return __dirname;
  return path.dirname(fileURLToPath(import.meta.url));
}

export function moduleRequire(): NodeRequire {
  const from = typeof __filename === "string" ? __filename : import.meta.url;
  return createRequire(from);
}
