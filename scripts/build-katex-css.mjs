// Regenerates src/core/renderer/katexCss.generated.ts after a KaTeX upgrade.
// Cards render in an isolated document, so the fonts have to travel inside the stylesheet.
import fs from 'node:fs';
import path from 'node:path';

const dist = path.resolve('node_modules/katex/dist');
const css = fs
  .readFileSync(path.join(dist, 'katex.min.css'), 'utf8')
  .replace(/src:url\((fonts\/[^)]+\.woff2)\)[^;}]*/g, (_match, file) => {
    const font = fs.readFileSync(path.join(dist, file)).toString('base64');
    return `src:url(data:font/woff2;base64,${font}) format("woff2")`;
  });

if (css.includes('url(fonts/')) throw new Error('A KaTeX font was not inlined.');

fs.writeFileSync('src/core/renderer/katexCss.generated.ts', `export const KATEX_CSS = ${JSON.stringify(css)};\n`);
