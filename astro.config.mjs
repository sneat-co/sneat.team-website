// @ts-check
import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";

// https://astro.build/config
export default defineConfig({
  // sneat.team zone exists on Cloudflare; NS flip pending (see wrangler.jsonc).
  site: "https://sneat.team",
  output: "static",
  outDir: "./dist",
  integrations: [sitemap()],
});
