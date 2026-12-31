import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { generateSocialPreviews, renderCard } from './generate-social-previews.mjs';
import { SITE_URL } from './seo-policy.mjs';

test('build creates unique, correctly sized article and Daily Brief previews with one set of tags', async (t) => {
  const dist = await fs.mkdtemp(path.join(os.tmpdir(), 'stayjustin-social-'));
  t.after(() => fs.rm(dist, { recursive: true, force: true }));
  const hero = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#446c91' } }).jpeg().toBuffer();
  async function write(relative, data) {
    const file = path.join(dist, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, data);
    return file;
  }
  await write('images/wc-cityviewgbshot.jpg', hero);
  await write('home/city-hall.jpg', hero);
  await write('images/hero.jpg', hero);
  const page = (heading, image = '', extra = '') => `<!doctype html><html><head><title>Old title</title><meta name="description" content="Updates &amp; records.">${extra}</head><body><main><h1>${heading}</h1><p>Unchanged article content.</p>${image}</main></body></html>`;
  const article = await write('city-hall/test/index.html', page('Council &amp; City Hall', '<img src="/images/hero.jpg">', '<meta property="og:image" content="https://www.stayjustin.com/images/hero.jpg"><meta property="og:title" content="Old"><meta name="twitter:card" content="summary">'));
  const other = await write('west-covina-news/test/index.html', page('Another article'));
  const daily = await write('daily-brief/index.html', page('West Covina Daily Brief'));
  const fire = await write('west-covina-news/moreno-valley-brush-fire-evacuations/index.html', page('A regional fire update'));
  const hub = await write('city-hall/index.html', page('City Hall hub'));
  const excluded = await write('city-hall/west-covina-city-hall-timeline/index.html', page('Excluded placeholder'));
  const redirect = await write('development/del-norte-housing-project-west-covina/index.html', '<html><head><meta http-equiv="refresh" content="0;url=/development/del-norte-project-west-covina/"></head></html>');
  const results = await generateSocialPreviews(dist);
  assert.equal(results.length, 4);
  assert.equal(new Set(results.map((result) => result.image)).size, 4);
  assert.equal(results.find((r) => r.route.includes('moreno-valley')).photo, 'No verified relevant photograph');
  for (const result of results) {
    assert.ok(result.image.startsWith(SITE_URL + '/social-preview/'));
    const metadata = await sharp(path.join(dist, new URL(result.image).pathname.slice(1))).metadata();
    assert.equal(metadata.format, 'jpeg');
    assert.equal(metadata.width, 1200);
    assert.equal(metadata.height, 630);
  }
  for (const file of [article, other, daily, fire]) {
    const html = await fs.readFile(file, 'utf8');
    assert.equal((html.match(/property="og:image"/g) ?? []).length, 1);
    assert.equal((html.match(/name="twitter:card"/g) ?? []).length, 1);
    const image = html.match(/property="og:image" content="([^"]+)"/)?.[1];
    assert.ok(image);
    assert.ok(html.includes(`name="twitter:image" content="${image}"`));
    assert.ok(html.includes('property="og:image:width" content="1200"'));
    assert.ok(html.includes('property="og:image:height" content="630"'));
    assert.ok(html.includes('Unchanged article content.'));
  }
  const articleHtml = await fs.readFile(article, 'utf8');
  assert.ok(articleHtml.includes('property="og:title" content="Council &amp; City Hall"'));
  assert.ok((await fs.readFile(daily, 'utf8')).includes('property="og:type" content="website"'));
  for (const file of [hub, excluded, redirect]) assert.ok(!(await fs.readFile(file, 'utf8')).includes('social-preview/'));
});

test('headline-only and long, punctuation-rich photos render without clipping errors', async () => {
  const headline = 'West Covina Cleans House? City Attorney Terminated, Forensic Audit Requested, and a Farmers’ Market With Expired Paperwork';
  const image = await renderCard({ headline, category: 'City Hall', photo: null });
  const metadata = await sharp(image).metadata();
  assert.equal(metadata.width, 1200);
  assert.equal(metadata.height, 630);
});
