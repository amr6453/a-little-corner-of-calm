import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'src');
const publicDir = path.join(rootDir, 'public');
const distDir = path.join(rootDir, 'dist');

async function copyDir(from, to) {
  await fs.mkdir(to, { recursive: true });
  const entries = await fs.readdir(from, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(from, entry.name);
    const dstPath = path.join(to, entry.name);
    if (entry.isDirectory()) {
      await copyDir(srcPath, dstPath);
    } else {
      await fs.copyFile(srcPath, dstPath);
    }
  }
}

async function build() {
  const [template, css, artworkJs, appJs] = await Promise.all([
    fs.readFile(path.join(srcDir, 'index.html'), 'utf8'),
    fs.readFile(path.join(srcDir, 'styles.css'), 'utf8'),
    fs.readFile(path.join(srcDir, 'artwork.js'), 'utf8'),
    fs.readFile(path.join(srcDir, 'app.js'), 'utf8'),
  ]);

  const placeholders = [
    ['/*__INLINE_CSS__*/', css],
    ['/*__INLINE_ARTWORK_JS__*/', artworkJs],
    ['/*__INLINE_APP_JS__*/', appJs],
  ];

  let html = template;
  for (const [marker, content] of placeholders) {
    if (!html.includes(marker)) {
      throw new Error(`Missing build marker in src/index.html: ${marker}`);
    }
    // Use callback replacer so special `$` patterns in JS/CSS are never expanded.
    html = html.replace(marker, () => content);
  }

  // Ensure no inline script tag prematurely terminates via literal `</script>`.
  const scriptEndSafetyCheck = html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/gi) || [];
  for (const block of scriptEndSafetyCheck) {
    if (!block.startsWith('<script id="wrapped-data"')) {
      const inner = block.replace(/^<script\b[^>]*>/i, '').replace(/<\/script>$/i, '');
      if (/<\/script/i.test(inner)) {
        throw new Error('Found unescaped </script sequence inside an inline script block.');
      }
    }
  }

  await fs.rm(distDir, { recursive: true, force: true });
  await fs.mkdir(distDir, { recursive: true });
  await fs.writeFile(path.join(distDir, 'index.html'), html, 'utf8');

  try {
    await copyDir(publicDir, distDir);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  // Verify standalone readiness: no local <script src> or <link rel="stylesheet" href> except Google Fonts.
  const localAssetRefs = [];
  for (const match of html.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)) {
    localAssetRefs.push(match[1]);
  }
  for (const match of html.matchAll(/<link[^>]+rel=["']stylesheet["'][^>]+href=["']([^"']+)["']/gi)) {
    if (!match[1].startsWith('https://fonts.googleapis.com')) {
      localAssetRefs.push(match[1]);
    }
  }
  if (localAssetRefs.length > 0) {
    throw new Error(`Unexpected external/local asset dependencies: ${localAssetRefs.join(', ')}`);
  }

  const bytes = Buffer.byteLength(html, 'utf8');
  console.log(`Built dist/index.html (${(bytes / 1024).toFixed(1)} KB)`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
