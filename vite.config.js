import { defineConfig } from "vite";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

// Stamps a unique build id into dist/sw.js so every deploy invalidates the previous cache.
function stampServiceWorker() {
  let outDir = "dist";
  return {
    name: "mapspot-stamp-sw",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const file = resolve(outDir, "sw.js");
      if (!existsSync(file)) return;
      const id = Date.now().toString(36);
      writeFileSync(file, readFileSync(file, "utf8").replaceAll("__BUILD_ID__", id));
    },
  };
}

export default defineConfig({
  plugins: [stampServiceWorker()],
  build: {
    // Firebase Auth + Firestore (with offline persistence) is ~600 kB minified on its own.
    chunkSizeWarningLimit: 900,
  },
});
