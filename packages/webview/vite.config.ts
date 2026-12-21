import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

function katexWoff2Only() {
  return {
    name: "katex-woff2-only",
    enforce: "pre" as const,
    transform(code: string, id: string) {
      const file = id.replaceAll("\\", "/");
      if (!file.includes("/katex/") || !file.includes(".css")) return;
      return code.replace(/,url\([^)]+\.woff\) format\("woff"\),url\([^)]+\.ttf\) format\("truetype"\)/g, "");
    }
  };
}

export default defineConfig({
  base: "./",
  plugins: [react(), katexWoff2Only()],
  build: {
    outDir: resolve(__dirname, "../extension/media"),
    emptyOutDir: true,
    cssCodeSplit: false,
    // Pele's minified diagram bundle stays above Vite's default 500 kB warning.
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      input: resolve(__dirname, "src/main.tsx"),
      output: {
        entryFileNames: "webview.js",
        chunkFileNames: "chunks/[name]-[hash].js",
        assetFileNames: (asset) => asset.name?.endsWith(".css") ? "webview.css" : "assets/[name]-[hash][extname]",
        manualChunks(id) {
          if (!id.includes("node_modules")) return;
          if (id.includes("/pele/") || id.includes("/mermaid/")) return "diagrams";
          if (id.includes("/katex/") || id.includes("markdown-it")) return "markup";
          if (id.includes("highlight.js")) return "highlight";
          if (id.includes("jspdf")) return "pdf";
          if (id.includes("html-to-image") || id.includes("html2canvas") || id.includes("dompurify")) return "raster";
          if (id.includes("react-moveable") || id.includes("/react-dom/") || id.includes("/react/") || id.includes("/scheduler/")) return "react";
        }
      }
    }
  }
});
