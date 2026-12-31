# a little corner of calm

A personal, romantic three-section website designed to feel soft, intimate, and tactile — ready for zero-config deployment on **Vercel** and capable of exporting a self-contained standalone copy (`our-little-wrapped.html`).

## Sections
1. **Welcome & Preparation Gate** — Minimal baby-pink entry page with exact headline, `Start?`, footer, floating hand-drawn hearts, five white flowers, and a gated four-step preparation modal (with Spotify link for *K. — Cigarettes After Sex* and explicit acknowledgment checkbox).
2. **Happy Message (Interactive Envelope)** — Closed keyboard-accessible envelope that opens smoothly to reveal and unfold the creator's exact message with natural scrolling and inline editing.
3. **Memories / Wrapped** — Stacked vintage Polaroid pile with left-swipe/keyboard cycling, smooth FLIP transition into an expanded cream memory popup with tap-to-flip reverse side, inline memory/date/label editing, multi-photo uploads (up to 40 photos, 10 MB each, with smart client-side compression), and standalone HTML download.

## Development

```bash
npm run build   # Compiles src/ into single self-contained dist/index.html
npm run dev     # Builds and serves locally on http://127.0.0.1:4173
npm test        # Runs automated Chromium acceptance checks
```

## Deploying to Vercel

1. Push this repository to GitHub.
2. Open [Vercel](https://vercel.com/new) and import the repository.
3. Vercel automatically reads `vercel.json`:
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
4. Click **Deploy**.

Search engine indexing is disabled by default via `<meta name="robots" content="noindex, nofollow">`, `robots.txt`, and `X-Robots-Tag: noindex, nofollow`.

## Personalizing Content

- Edit the heartfelt message directly inside the open envelope using **Paste your message** / **Edit your message**.
- Upload photos in **our little wrapped.** using **Upload photos** (JPEG, PNG, WebP, GIF, AVIF; up to 40 per batch, 10 MB per file).
- Edit each Polaroid's caption, story, optional date (`YYYY-MM-DD`), and optional label inside its expanded popup.
- Click **Save your version** to download an editable standalone `our-little-wrapped.html`, or **Save gift copy (read-only)** to download a clean recipient copy without edit controls.
- To publish your personalized version on Vercel, replace `dist` output or update the default JSON inside `<script id="wrapped-data">` in `src/index.html` and push.
