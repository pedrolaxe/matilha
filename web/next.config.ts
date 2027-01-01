import { join } from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // App do Windows (desktop/scripts/build-server.mjs): servidor com só o que ele usa.
  output: process.env.MATILHA_DESKTOP ? "standalone" : undefined,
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
