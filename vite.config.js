import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        customer: resolve(import.meta.dirname, "index.html"),
        administrator: resolve(import.meta.dirname, "admin.html")
      }
    }
  }
});
