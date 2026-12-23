import { defineConfig } from "@playwright/test";

const PORT = 4317; // the production build on a plain static server
const DEV_PORT = 4318; // the dev server, to compare the live audit with the static one

export default defineConfig({
  testDir: "e2e",
  // Uses the installed Google Chrome, so no browser download is needed.
  use: { channel: "chrome", baseURL: `http://127.0.0.1:${PORT}` },
  webServer: [
    {
      command: `npx vite build && node e2e/static-server.mjs ${PORT}`,
      url: `http://127.0.0.1:${PORT}/explore/`,
      reuseExistingServer: false,
    },
    {
      command: `npx vite --host 127.0.0.1 --port ${DEV_PORT} --strictPort`,
      url: `http://127.0.0.1:${DEV_PORT}/`,
      reuseExistingServer: false,
    },
  ],
});
