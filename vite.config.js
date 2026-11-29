import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

export default defineConfig({
  base: "./",
  plugins: [tailwindcss()],
  build: {
    license: { fileName: "THIRD_PARTY_NOTICES.md" },
    rollupOptions: {
      input: fileURLToPath(new URL("panel.html", import.meta.url)),
    },
  },
});
