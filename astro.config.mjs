import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { SITE_URL, includeInSitemap } from './scripts/seo-policy.mjs';

export default defineConfig({
  site: SITE_URL,
  integrations: [sitemap({ filter: includeInSitemap })],
  vite: { server: { allowedHosts: ['terminal.local'] } },
});
