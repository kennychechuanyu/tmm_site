// @ts-check
import { defineConfig } from "astro/config";
import tailwind from "tailwindcss";
import autoprefixer from "autoprefixer";
import sitemap from "@astrojs/sitemap";
import { privatePages } from "./scripts/members/pages.mjs";

export default defineConfig({
  site: "https://tmmpsych.vercel.app",
  vite: { css: { postcss: { plugins: [tailwind(), autoprefixer()] } } },
  integrations: [privatePages(), sitemap({ filter: (page) => !page.includes("/thanks") && !page.includes("/my-tmm") })],
  redirects: {
    "/news/2025-10-14-founding-discussion": "/news/2025-11-14-founding-discussion",
  },
});
