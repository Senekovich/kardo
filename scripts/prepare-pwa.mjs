import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const outDir = path.resolve(process.argv[2] || 'dist');
const indexPath = path.join(outDir, 'index.html');
const manifestPath = path.join(outDir, 'manifest.json');
const rawBase = (process.env.EXPO_BASE_URL || '').replace(/^\/+|\/+$/g, '');
const prefix = rawBase ? `/${rawBase}/` : './';

if (!fs.existsSync(indexPath)) {
  console.error(`Expected ${indexPath} to exist. Run expo export --platform web first.`);
  process.exit(1);
}

let html = fs.readFileSync(indexPath, 'utf8').replace('<html lang="en">', '<html lang="ja">');

if (!rawBase) {
  html = html
    .replace(/href="\/_expo\//g, 'href="./_expo/')
    .replace(/src="\/_expo\//g, 'src="./_expo/')
    .replace(/href="\/favicon\.ico"/g, 'href="./favicon.ico"');
}

const pwaHeadTags = `
  <meta name="application-name" content="Kardo" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="apple-mobile-web-app-title" content="Kardo" />
  <meta name="mobile-web-app-capable" content="yes" />
  <meta name="theme-color" content="#121316" media="(prefers-color-scheme: dark)" />
  <meta name="theme-color" content="#FAF7F2" media="(prefers-color-scheme: light)" />
  <link rel="manifest" href="${prefix}manifest.json" />
  <link rel="apple-touch-icon" sizes="192x192" href="${prefix}icon-192.png" />
  <link rel="apple-touch-icon" sizes="512x512" href="${prefix}icon-512.png" />
`;

if (!html.includes('rel="manifest"')) {
  html = html.replace('</head>', `${pwaHeadTags}</head>`);
}

html = html.replace(
  /<meta name="viewport"[^>]*>/i,
  '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />'
);

fs.writeFileSync(indexPath, html, 'utf8');
fs.writeFileSync(path.join(outDir, '404.html'), html, 'utf8');
fs.writeFileSync(path.join(outDir, '.nojekyll'), '', 'utf8');

if (fs.existsSync(manifestPath) && rawBase) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.start_url = `/${rawBase}/`;
  manifest.scope = `/${rawBase}/`;
  manifest.icons = (manifest.icons || []).map((icon) => ({
    ...icon,
    src: icon.src.replace(/^\.\//, `/${rawBase}/`),
  }));
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
}

const buildFiles = fs
  .readdirSync(outDir, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => path.relative(outDir, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
  .filter((file) => /^(_expo|assets)\//.test(file) || file.endsWith('.wasm'))
  .sort();
const buildHash = createHash('sha256').update(html).update(buildFiles.join()).digest('hex').slice(0, 12);
const swPath = path.join(outDir, 'sw.js');
const sw = fs
  .readFileSync(swPath, 'utf8')
  .replace("'kardo-pwa-dev'", `'kardo-pwa-${buildHash}'`)
  .replace('BUILD_FILES = []', `BUILD_FILES = ${JSON.stringify(buildFiles.map((file) => `./${file}`))}`);
fs.writeFileSync(swPath, sw, 'utf8');

console.log(`Prepared offline iOS PWA output in ${outDir} (base: ${prefix})`);
