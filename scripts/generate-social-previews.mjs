import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { parse } from 'parse5';
import sharp from 'sharp';
import { SITE_URL, includeInSitemap } from './seo-policy.mjs';

const WIDTH = 1200;
const HEIGHT = 630;
const NAVY = '#0f2a44';
const GOLD = '#f59e0b';
const WHITE = '#ffffff';
const MUTED = '#d1dfec';
const FONT = 'DejaVu Sans';

const sections = {
  'west-covina-news': 'West Covina News',
  'city-hall': 'City Hall',
  development: 'Development',
  accountability: 'Accountability',
  'neighborhood-impact': 'Neighborhood Impact',
  'community-pets': 'Community & Pets',
  events: 'Community Events',
  regional: 'Regional News',
  'daily-brief': 'Daily Brief',
};

const cityHall = { src: '/home/city-hall.jpg', label: 'West Covina City Hall · File photo' };
const cityView = { src: '/images/wc-cityviewgbshot.jpg', label: 'West Covina · File photo' };
const downtown = { src: '/images/wc-downtown.jpg', label: 'West Covina · File photo' };
const park = { src: '/home/galster.webp', label: 'West Covina park · File photo' };
const sectionPhotos = {
  'city-hall': cityHall,
  accountability: cityHall,
  development: cityView,
  'neighborhood-impact': downtown,
  'community-pets': park,
  events: downtown,
  regional: { ...cityView, label: 'West Covina · Local context photo' },
  'daily-brief': cityView,
  'west-covina-news': cityView,
};

// Prefer existing photographs from the site. A context/file photograph is not
// evidence of the event. In particular, do not illustrate an out-of-area fire
// with a misleading local scene. Add a local, cleared socialImage to the article
// when an authentic photograph becomes available.
const routePhotos = {
  '/west-covina-news/nogales-nobles-cif-championship-2026/': {
    src: '/home/nogales.jpg', label: 'Nogales High School · File photo',
  },
  '/west-covina-news/april-7-city-council-meeting/': cityHall,
  '/west-covina-news/moreno-valley-brush-fire-evacuations/': null,
  '/city-hall/december-15-2026-council-recap/': cityHall,
};

const attr = (node, name) => node?.attrs?.find((a) => a.name === name)?.value;
function* descendants(node) {
  if (!node) return;
  yield node;
  for (const child of node.childNodes ?? []) yield* descendants(child);
}
const find = (node, predicate) => [...descendants(node)].find(predicate);
const findAll = (node, predicate) => [...descendants(node)].filter(predicate);
const tag = (name) => (node) => node.tagName === name;
const normalize = (value) => (value ?? '').replace(/\s+/g, ' ').trim();
const textContent = (node) => normalize(findAll(node, (n) => n.nodeName === '#text').map((n) => n.value).join(''));
const sectionOf = (route) => route.split('/').filter(Boolean)[0];

export function previewType(route, main) {
  if (route === '/daily-brief/') return 'website';
  const segments = route.split('/').filter(Boolean);
  if (segments.length < 2) return null;
  if (segments[0] === 'press') return null;
  if (sections[segments[0]]) return 'article';
  // New sections can opt in simply by using the existing article markup.
  const article = find(main, (node) => node.tagName === 'article' ||
    /(?:^|\s)article-page(?:\s|$)/.test(attr(node, 'class') ?? ''));
  return find(article, tag('h1')) ? 'article' : null;
}

const escape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// Only read actual local raster assets. Never fetch arbitrary external images
// during a build, and reject path traversal, tiny icons, and non-photo formats.
async function resolvePhoto(dist, src) {
  try {
    const url = new URL(src, SITE_URL);
    if (url.origin !== SITE_URL) return null;
    const pathname = decodeURIComponent(url.pathname);
    if (!/^\/(?:images|home|_astro)\//.test(pathname) || !/\.(?:jpe?g|png|webp|avif)$/i.test(pathname)) return null;
    const local = path.resolve(dist, '.' + pathname);
    if (!local.startsWith(dist + path.sep)) return null;
    const metadata = await sharp(local).metadata();
    return metadata.width >= 400 && metadata.height >= 250 ? local : null;
  } catch { return null; }
}

async function choosePhoto(dist, route, main, explicit) {
  if (explicit) {
    const file = await resolvePhoto(dist, explicit);
    if (file) return { file, label: 'Article photo' };
  }
  if (Object.hasOwn(routePhotos, route)) {
    const fixed = routePhotos[route];
    if (!fixed) return null;
    const file = await resolvePhoto(dist, fixed.src);
    if (file) return { file, label: fixed.label };
  }
  for (const node of findAll(main, tag('img'))) {
    const file = await resolvePhoto(dist, attr(node, 'src'));
    if (!file) continue;
    const figure = node.parentNode?.tagName === 'figure' ? node.parentNode : node.parentNode?.parentNode;
    const caption = textContent(find(figure, tag('figcaption')));
    return { file, label: /file photo/i.test(caption) ? 'Article file photo' : 'Article photo' };
  }
  const fallback = sectionPhotos[sectionOf(route)] ?? cityView;
  const file = await resolvePhoto(dist, fallback.src);
  if (!file) throw new Error(`Missing preview fallback photo for ${route}: ${fallback.src}`);
  return { file, label: fallback.label };
}

async function textImage(markup, { size, width, weight = 'Bold', spacing = 4 } = {}) {
  return sharp({ text: { text: markup, font: `${FONT} ${weight} ${size}`, width, rgba: true, spacing } })
    .png().toBuffer({ resolveWithObject: true });
}

async function fitText(markup, width, height, maxSize, minSize = 24) {
  for (let size = maxSize; size >= minSize; size -= 2) {
    const result = await textImage(markup, { size, width });
    if (result.info.width <= width && result.info.height <= height) return result;
  }
  throw new Error('Headline cannot fit the social card without clipping: ' + markup);
}

async function rectangle(width, height, background) {
  return sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
}

export async function renderCard({ headline, category, photo }) {
  const layer = [];
  const put = (input, left, top) => layer.push({ input, left, top });
  const brand = await textImage(`<span foreground="${WHITE}">Stay</span><span foreground="${GOLD}">JustIn</span>`, { size: 44, width: 550 });
  const kicker = await textImage(`<span foreground="${GOLD}">${escape(category.toUpperCase())}</span>`, { size: 21, width: 570 });
  const titleWidth = photo ? 555 : 1068;
  const title = await fitText(`<span foreground="${WHITE}">${escape(headline)}</span>`, titleWidth, 338, photo ? 56 : 72);
  const footer = await textImage(`<span foreground="${WHITE}">stayjustin.com</span>`, { size: 23, width: 500, weight: 'Regular' });
  put(await rectangle(WIDTH, 7, GOLD), 0, 0);
  put(brand.data, 56, 43);
  put(await rectangle(WIDTH - 112, 2, '#37516c'), 56, 107);
  put(kicker.data, 56, 140);
  put(title.data, 56, 181 + Math.max(0, Math.floor((338 - title.info.height) / 2)));
  put(await rectangle(WIDTH - 112, 2, '#37516c'), 56, 553);
  put(footer.data, 56, 579);
  if (photo) {
    const photoWidth = 502, photoHeight = 376, left = 642, top = 132;
    // The 4:3 window preserves the composition of common editorial photos.
    const pixels = await sharp(photo.file).rotate().resize(photoWidth, photoHeight, { fit: 'cover', position: 'centre' }).jpeg({ quality: 86 }).toBuffer();
    put(await rectangle(photoWidth + 4, photoHeight + 4, GOLD), left - 2, top - 2);
    put(pixels, left, top);
    const caption = await fitText(`<span foreground="${MUTED}">${escape(photo.label)}</span>`, photoWidth, 30, 17, 11);
    put(caption.data, left, top + photoHeight + 12);
  }
  return sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background: NAVY } })
    .composite(layer).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
}

const socialNames = new Set([
  'og:type', 'og:site_name', 'og:locale', 'og:title', 'og:description', 'og:url',
  'og:image', 'og:image:url', 'og:image:secure_url', 'og:image:width', 'og:image:height', 'og:image:type', 'og:image:alt',
  'twitter:card', 'twitter:title', 'twitter:description', 'twitter:image', 'twitter:image:src', 'twitter:image:alt',
]);

function metaBlock({ type, headline, description, canonical, image, alt }) {
  const og = {
    'og:type': type, 'og:site_name': 'StayJustIn', 'og:locale': 'en_US',
    'og:title': headline, 'og:description': description, 'og:url': canonical,
    'og:image': image, 'og:image:secure_url': image, 'og:image:type': 'image/jpeg',
    'og:image:width': WIDTH, 'og:image:height': HEIGHT, 'og:image:alt': alt,
  };
  const twitter = { 'twitter:card': 'summary_large_image', 'twitter:title': headline,
    'twitter:description': description, 'twitter:image': image, 'twitter:image:alt': alt };
  return '\n' + [...Object.entries(og).map(([key, value]) => `<meta property="${key}" content="${escape(value)}">`),
    ...Object.entries(twitter).map(([key, value]) => `<meta name="${key}" content="${escape(value)}">`)].join('\n') + '\n';
}

async function* walk(dir) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(file);
    else if (entry.name === 'index.html') yield file;
  }
}

export async function generateSocialPreviews(outputDir) {
  const dist = path.resolve(outputDir);
  const results = [];
  for await (const file of walk(dist)) {
    const route = '/' + path.relative(dist, file).split(path.sep).join('/').replace(/index\.html$/, '');
    const canonical = new URL(route, SITE_URL).href;
    if (!includeInSitemap(canonical)) continue;
    const html = await fs.readFile(file, 'utf8');
    const doc = parse(html, { sourceCodeLocationInfo: true });
    const head = find(doc, tag('head'));
    const main = find(doc, tag('main'));
    const type = previewType(route, main);
    if (!type) continue;
    const metas = findAll(head, tag('meta'));
    const metaValue = (name) => attr(metas.find((node) => attr(node, 'property') === name || attr(node, 'name') === name), 'content');
    if (/\bnoindex\b/i.test(metaValue('robots') ?? '')) continue;
    const headline = textContent(find(main, tag('h1')) ?? find(doc, tag('h1')));
    const description = normalize(metaValue('description'));
    if (!headline || !description || !head?.sourceCodeLocation?.endTag) throw new Error(`Cannot generate social preview for ${route}: missing headline, description, or head`);
    const category = route.includes('moreno-valley-brush-fire') ? 'Regional News' : sections[sectionOf(route)] ?? 'Local News';
    const photo = await choosePhoto(dist, route, main, metaValue('og:image'));
    const imageBytes = await renderCard({ headline, category, photo });
    const hash = createHash('sha256').update(imageBytes).digest('hex').slice(0, 12);
    const imagePath = `social-preview/${route.slice(1, -1)}.${hash}.jpg`;
    const target = path.join(dist, imagePath);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, imageBytes);
    const image = new URL('/' + imagePath, SITE_URL).href;
    const alt = `StayJustIn: ${headline}${photo ? '. ' + photo.label + '.' : '.'}`;
    // Edit only social meta tags, preserving every other byte of HTML.
    const edits = [{ start: head.sourceCodeLocation.endTag.startOffset, end: head.sourceCodeLocation.endTag.startOffset,
      value: metaBlock({ type, headline, description, canonical, image, alt }) }];
    for (const node of metas) {
      if (!socialNames.has((attr(node, 'property') ?? attr(node, 'name') ?? '').toLowerCase())) continue;
      const loc = node.sourceCodeLocation;
      if (loc) edits.push({ start: loc.startOffset, end: loc.endOffset, value: '' });
    }
    let updated = html;
    for (const edit of edits.sort((a, b) => b.start - a.start)) updated = updated.slice(0, edit.start) + edit.value + updated.slice(edit.end);
    await fs.writeFile(file, updated);
    results.push({ route, image, headline, photo: photo?.label ?? 'No verified relevant photograph' });
  }
  console.log(`Social previews generated: ${results.length} (${results.filter((r) => r.photo === 'No verified relevant photograph').length} headline-only).`);
  return results;
}
