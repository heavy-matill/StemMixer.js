import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  build: {
    outDir: "lib",
    lib: {
      entry: fileURLToPath(new URL("./src/library.ts", import.meta.url)),
      formats: ["es"],
      fileName: "index",
      cssFileName: "styled-controls",
    },
  },
});
