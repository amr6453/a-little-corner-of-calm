# a little corner of calm

A personal, romantic standalone website ready for zero-config deployment on **Vercel**.

## Structure
- `public/index.html` — self-contained website (copied byte-for-byte into `dist/index.html` during build)
- `public/robots.txt` — disables search engine indexing (`Disallow: /`)
- `scripts/build.mjs` — copies `public/` into `dist/`
- `scripts/dev.mjs` — builds and serves `dist/` locally on `http://127.0.0.1:4173`
- `vercel.json` — Vercel build config (`npm run build` → `dist`) with security and `X-Robots-Tag: noindex, nofollow` headers

## Commands

```bash
npm run build   # Copies public/ into dist/
npm run dev     # Builds and serves locally on http://127.0.0.1:4173
```

## Deploying to Vercel

1. Connect this GitHub repository to [Vercel](https://vercel.com/new).
2. Vercel automatically reads `vercel.json`:
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
3. Deploy (subsequent pushes to `main` redeploy automatically).
