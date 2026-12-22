import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  // The app's CSP allows fonts from itself only, so none may be inlined as data.
  build: { assetsInlineLimit: 0 },
  server: { port: 1420, strictPort: true },
});
