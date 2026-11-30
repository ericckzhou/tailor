/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The API refuses any Host but its own, so the dev proxy rewrites it
// (changeOrigin). It accepts the dev server's Origin only when started
// with TAILOR_DEV=1.
const API = `http://127.0.0.1:${process.env.TAILOR_PORT ?? "8765"}`;

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: { "/api": { target: API, changeOrigin: true } },
  },
  build: { outDir: "dist", sourcemap: false },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    restoreMocks: true,
    coverage: { include: ["src/**/*.{ts,tsx}"], exclude: ["src/main.tsx", "src/test/**", "src/**/*.test.{ts,tsx}"] },
  },
});
