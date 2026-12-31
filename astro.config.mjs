import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { fileURLToPath } from 'node:url';
import { SITE_URL, includeInSitemap } from './scripts/seo-policy.mjs';
import { generateSocialPreviews } from './scripts/generate-social-previews.mjs';

const socialPreviews = {
  name: 'stayjustin-social-previews',
  hooks: {
    'astro:build:done': async ({ dir }) => {
      await generateSocialPreviews(fileURLToPath(dir));
    },
  },
};

export default defineConfig({
  site: SITE_URL,
  integrations: [sitemap({ filter: includeInSitemap }), socialPreviews],
  vite: { server: { allowedHosts: ['terminal.local'] } },
});
