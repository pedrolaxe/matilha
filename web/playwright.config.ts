import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// Smoke do front: usa a API e o banco de dev (pnpm dev na raiz) e o Chrome
// instalado na máquina (sem baixar navegador). Credenciais do seed em api/.env.
process.loadEnvFile?.("../api/.env");

export default defineConfig({
  testDir: "./e2e",
  // Fora do projeto: o next dev vê arquivos novos em web/ e recarrega a página no meio do teste.
  outputDir: join(tmpdir(), "agent-central-playwright"),
  timeout: 60_000,
  fullyParallel: false,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://localhost:3100",
    channel: process.env.PW_CHANNEL ?? "chrome",
    headless: true,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "pnpm --dir .. dev",
    url: "http://localhost:3100",
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
