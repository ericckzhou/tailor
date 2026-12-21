/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";

// The repo-root .env (shared with the backend) sets TAILOR_PORT; the shell wins over it.
const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, REPO_ROOT, "TAILOR_"), ...process.env };
  // The API refuses any Host but its own, so the dev proxy rewrites it
  // (changeOrigin). It accepts the dev server's Origin only when started
  // with TAILOR_DEV=1.
  const api = `http://127.0.0.1:${env.TAILOR_PORT || "8417"}`;
  return {
    plugins: [react()],
    server: {
      host: "127.0.0.1",
      port: 5417,
      strictPort: true,
      proxy: { "/api": { target: api, changeOrigin: true } },
    },
    build: {
      outDir: "dist",
      sourcemap: false,
      license: { fileName: ".vite/bundled-licenses.json" },
    },
    test: {
      environment: "jsdom",
      setupFiles: ["./src/test/setup.ts"],
      restoreMocks: true,
      coverage: { include: ["src/**/*.{ts,tsx}"], exclude: ["src/main.tsx", "src/test/**", "src/**/*.test.{ts,tsx}"] },
    },
  };
});
