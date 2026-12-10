import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const core = fileURLToPath(new URL("../core/src/", import.meta.url));
const host = fileURLToPath(new URL("../host/src/index.ts", import.meta.url));

export default defineConfig({
  test: {
    exclude: ["**/node_modules/**", "**/dist/**"]
  },
  resolve: {
    alias: [
      { find: /^@slidepix\/core\/assets$/, replacement: `${core}assets.ts` },
      { find: /^@slidepix\/core\/manim$/, replacement: `${core}manim.ts` },
      { find: /^@slidepix\/core$/, replacement: `${core}index.ts` },
      { find: /^@slidepix\/host$/, replacement: host }
    ]
  }
});
