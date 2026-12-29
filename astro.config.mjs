// @ts-check
import { defineConfig } from "astro/config";
import tailwind from "tailwindcss";
import autoprefixer from "autoprefixer";
import sitemap from "@astrojs/sitemap";
import { privatePages } from "./scripts/members/pages.mjs";
import { networkOrigin } from "./members/domains.mjs";

export default defineConfig({
  // Public pages on the original host always redirect here, even on builds
  // without the membership service or its TMM_ORIGIN setting.
  site: networkOrigin,
  vite: { css: { postcss: { plugins: [tailwind(), autoprefixer()] } } },
  integrations: [privatePages(), sitemap({ filter: (page) => !/\/(thanks|my-tmm|verify)\/?$/.test(page) })],
  redirects: {
    "/news/2025-10-14-founding-discussion": "/news/2025-11-14-founding-discussion/",
  },
});
