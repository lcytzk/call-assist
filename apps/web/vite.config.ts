import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
      "@api": resolve(import.meta.dirname, "../api/src"),
    },
  },
  server: {
    proxy: {
      "/api": { target: `http://127.0.0.1:${process.env.API_PORT ?? 8000}`, ws: true },
    },
  },
})
