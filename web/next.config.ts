import { join } from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Docker: servidor enxuto em .next/standalone (web/Dockerfile).
  output: "standalone",
  // Monorepo pnpm: rastreia dependências a partir da raiz.
  outputFileTracingRoot: join(import.meta.dirname, ".."),
  cacheComponents: true,
  // O botão do Next fica fora do menu do usuário, no canto de baixo à esquerda.
  devIndicators: { position: "bottom-right" },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
