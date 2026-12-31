import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const screenshotDir = process.env.SCREENSHOT_DIR || path.join(rootDir, 'tests', 'tmp', 'screenshots');
const downloadDir = path.join(rootDir, 'tests', 'tmp', 'downloads');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function startStaticServer() {
  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const rel = reqUrl.pathname === '/' ? '/index.html' : reqUrl.pathname;
    const filePath = path.join(distDir, rel);
    try {
      const data = await fs.readFile(filePath);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('Not Found');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
    this.consoleErrors = [];
    this.pageErrors = [];
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id) {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) entry.reject(new Error(`${msg.error.message} (${JSON.stringify(msg.error)})`));
          else entry.resolve(msg.result);
        }
      } else {
        if (msg.method === 'Runtime.exceptionThrown') {
          this.pageErrors.push(msg.params.exceptionDetails.text + ' ' + (msg.params.exceptionDetails.exception?.description || ''));
        }
        if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
          this.consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
        }
        this.events.push(msg);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Eval exception: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ''}`);
    }
    return res.result?.value;
  }

  async setViewport(width, height, mobile = false) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: mobile ? 2 : 1,
      mobile,
    });
    await sleep(120);
  }

  async screenshot(filename) {
    await fs.mkdir(screenshotDir, { recursive: true });
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const fullPath = path.join(screenshotDir, filename);
    await fs.writeFile(fullPath, Buffer.from(data, 'base64'));
    return fullPath;
  }

  async pressKey(key, code = key, windowsVirtualKeyCode = 0) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
    await sleep(80);
  }

  async dragMouse(fromX, fromY, toX, toY, steps = 10) {
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: fromX, y: fromY, button: 'left', clickCount: 1 });
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = fromX + (toX - fromX) * t;
      const y = fromY + (toY - fromY) * t;
      await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left' });
      await sleep(18);
    }
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: toX, y: toY, button: 'left', clickCount: 1 });
    await sleep(100);
  }

  async clickAt(x, y) {
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    await sleep(80);
  }

  async close() {
    if (this.ws) this.ws.close();
  }
}

async function launchChrome() {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'calm-chrome-'));
  const chrome = spawn('/usr/bin/google-chrome', [
    '--headless=new',
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ]);

  let wsEndpoint = null;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chrome startup timeout')), 15000);
    chrome.stderr.on('data', (chunk) => {
      const text = String(chunk);
      const m = text.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        wsEndpoint = m[1];
        resolve();
      }
    });
    chrome.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early with code ${code}`));
    });
  });

  const url = new URL(wsEndpoint);
  const targets = await fetch(`http://${url.host}/json/list`).then((r) => r.json());
  const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
  return { chrome, wsUrl: pageTarget.webSocketDebuggerUrl, userDataDir };
}

async function createTestImageFiles(cdp) {
  const tmpDir = path.join(rootDir, 'tests', 'tmp', 'fixtures');
  await fs.mkdir(tmpDir, { recursive: true });

  // Generate warm pastel romantic landscape photos via browser canvas (zero external deps).
  const dataUrls = await cdp.eval(`(() => {
    function makePhoto(bg1, bg2, accent, label) {
      const c = document.createElement('canvas');
      c.width = 1200; c.height = 800;
      const ctx = c.getContext('2d');
      const g = ctx.createLinearGradient(0, 0, 1200, 800);
      g.addColorStop(0, bg1); g.addColorStop(1, bg2);
      ctx.fillStyle = g; ctx.fillRect(0, 0, 1200, 800);
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.28;
      ctx.beginPath(); ctx.arc(340, 260, 160, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(880, 520, 220, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = '#fffcf8';
      ctx.font = 'italic 56px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText(label, 600, 415);
      return c.toDataURL('image/png');
    }
    function makeJpeg(bg1, bg2, label) {
      const c = document.createElement('canvas');
      c.width = 1800; c.height = 1200;
      const ctx = c.getContext('2d');
      const g = ctx.createLinearGradient(0, 0, 0, 1200);
      g.addColorStop(0, bg1); g.addColorStop(1, bg2);
      ctx.fillStyle = g; ctx.fillRect(0, 0, 1800, 1200);
      ctx.fillStyle = 'rgba(255,252,248,0.88)';
      ctx.font = 'italic 72px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText(label, 900, 620);
      return c.toDataURL('image/jpeg', 0.92);
    }
    return {
      png1: makePhoto('#f7d1dc', '#d99db1', '#fffcf8', 'coffee walk'),
      png2: makePhoto('#fce7d6', '#e6b8b8', '#fffcf8', 'sunset bench'),
      jpg3: makeJpeg('#d9c8d8', '#b88ca4', 'late night drive'),
    };
  })()`);

  const writeDataUrl = async (name, url) => {
    const base64 = url.split(',')[1];
    const file = path.join(tmpDir, name);
    await fs.writeFile(file, Buffer.from(base64, 'base64'));
    return file;
  };

  const f1 = await writeDataUrl('coffee_walk.png', dataUrls.png1);
  const f2 = await writeDataUrl('sunset_bench.png', dataUrls.png2);
  const f3 = await writeDataUrl('late_night_drive.jpg', dataUrls.jpg3);
  const invalid = path.join(tmpDir, 'notes.txt');
  await fs.writeFile(invalid, 'not an image');

  // Create a slightly oversized-dimension fake corrupted png
  const badPng = path.join(tmpDir, 'broken.png');
  await fs.writeFile(badPng, Buffer.from('not real png bytes'));

  return { f1, f2, f3, invalid, badPng };
}

async function waitForFile(dir, filename, timeoutMs = 6000) {
  const target = path.join(dir, filename);
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const stat = await fs.stat(target);
      if (stat.size > 1000) return target;
    } catch {}
    await sleep(100);
  }
  throw new Error(`Timed out waiting for downloaded file: ${filename}`);
}

async function runTests() {
  await fs.rm(downloadDir, { recursive: true, force: true });
  await fs.mkdir(downloadDir, { recursive: true });

  const { server, baseUrl } = await startStaticServer();
  const { chrome, wsUrl, userDataDir } = await launchChrome();
  const cdp = new CDPClient(wsUrl);
  const results = [];
  const check = (name, cond, detail = '') => {
    assert.ok(cond, `${name}${detail ? ` — ${detail}` : ''}`);
    results.push(`PASS: ${name}`);
  };

  try {
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('DOM.enable');
    await cdp.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: downloadDir,
      eventsEnabled: true,
    });

    await cdp.setViewport(1440, 900, false);
    await cdp.send('Page.navigate', { url: baseUrl });
    await sleep(500);

    // 1. Welcome & Ambient Elements
    const welcome = await cdp.eval(`(() => {
      const flowers = document.querySelectorAll('.ambient-flower');
      const flowerUses = [...flowers].map(f => f.querySelector('use')?.getAttribute('href'));
      const hearts = document.querySelectorAll('.ambient-heart').length;
      const rootBg = getComputedStyle(document.documentElement).getPropertyValue('--bg-baby-pink').trim();
      const navHidden = document.getElementById('section-nav').hidden;
      const h1 = document.getElementById('welcome-headline').textContent;
      const btn = document.getElementById('welcome-start-btn').textContent;
      const footer = document.querySelector('#section-welcome .site-footer').textContent;
      const overflow = document.documentElement.scrollWidth <= window.innerWidth;
      return { flowerCount: flowers.length, flowerUses, hearts, rootBg, navHidden, h1, btn, footer, overflow };
    })()`);

    check('Welcome exact headline', welcome.h1 === "you're not anyone—never were, never will be.", welcome.h1);
    check('Welcome Start? label', welcome.btn === 'Start?', welcome.btn);
    check('Welcome footer text', welcome.footer === 'a little corner of calm', welcome.footer);
    check('Welcome hides section nav (gate protection)', welcome.navHidden === true);
    check('Exact count of 5 white flowers', welcome.flowerCount === 5, String(welcome.flowerCount));
    check('All 5 flowers reuse #white-flower-art', welcome.flowerUses.every((h) => h === '#white-flower-art'));
    check('Floating hearts present', welcome.hearts >= 12, String(welcome.hearts));
    check('Baby pink palette token exact', welcome.rootBg.toLowerCase() === '#fbe4ea', welcome.rootBg);
    check('No desktop overflow on welcome', welcome.overflow === true);

    await cdp.screenshot('01-welcome-desktop.png');

    // Toggle motion pause & resume
    const pauseCheck = await cdp.eval(`(() => {
      const btn = document.getElementById('motion-toggle');
      btn.click();
      const paused = document.body.classList.contains('motion-paused') && btn.getAttribute('aria-pressed') === 'true';
      btn.click();
      const resumed = !document.body.classList.contains('motion-paused') && btn.getAttribute('aria-pressed') === 'false';
      return { paused, resumed };
    })()`);
    check('Motion pause/resume toggle works', pauseCheck.paused && pauseCheck.resumed);

    // 2. Preparation Modal Gate Rules
    await cdp.eval(`document.getElementById('welcome-start-btn').click()`);
    await sleep(300);

    const prepState = await cdp.eval(`(() => {
      const d = document.getElementById('prep-dialog');
      const items = [...d.querySelectorAll('.prep-item-title')].map(el => el.textContent.trim());
      const sub = d.querySelector('.prep-item-sub').textContent.trim();
      const link = document.getElementById('prep-spotify-link');
      const cb = document.getElementById('prep-checkbox');
      const confirm = document.getElementById('prep-confirm-btn');
      const ackLabel = d.querySelector('.prep-ack span').textContent.trim();
      return {
        open: d.open,
        items,
        sub,
        href: link.getAttribute('href'),
        target: link.getAttribute('target'),
        checked: cb.checked,
        disabled: confirm.disabled,
        ackLabel,
      };
    })()`);

    check('Prep modal opens with 4 requirements', prepState.open && prepState.items.length === 4);
    check('Prep Spotify subtitle exact', prepState.sub === 'K. — Cigarettes After Sex', prepState.sub);
    check('Prep Spotify link exact & new tab', prepState.href === 'https://open.spotify.com/search/K.%20Cigarettes%20After%20Sex' && prepState.target === '_blank');
    check('Prep acknowledgment text exact', prepState.ackLabel === 'I’ve read and followed the policy.', prepState.ackLabel);
    check('Prep checkbox unchecked & Start disabled initially', !prepState.checked && prepState.disabled);

    await cdp.screenshot('02-prep-modal-desktop.png');

    // Check -> enables Start; Uncheck -> disables Start; Close via Escape -> resets & stays on Welcome
    const toggleAndEsc = await cdp.eval(`(() => {
      const cb = document.getElementById('prep-checkbox');
      const confirm = document.getElementById('prep-confirm-btn');
      cb.click();
      const enabledAfterCheck = !confirm.disabled;
      cb.click();
      const disabledAfterUncheck = confirm.disabled;
      cb.click(); // leave checked before closing via X
      return { enabledAfterCheck, disabledAfterUncheck };
    })()`);
    check('Checkbox enables and re-disables Start', toggleAndEsc.enabledAfterCheck && toggleAndEsc.disabledAfterUncheck);

    await cdp.pressKey('Escape', 'Escape', 27);
    await sleep(150);
    const afterEsc = await cdp.eval(`({
      dialogOpen: document.getElementById('prep-dialog').open,
      section: window.__CALM_DEBUG__.getState().activeSection,
      focusedId: document.activeElement?.id,
    })`);
    check('Escape closes prep modal without entering & restores focus', !afterEsc.dialogOpen && afterEsc.section === 'welcome' && afterEsc.focusedId === 'welcome-start-btn');

    // Reopen -> verify checkbox reset to unchecked!
    await cdp.eval(`document.getElementById('welcome-start-btn').click()`);
    await sleep(150);
    const resetCheck = await cdp.eval(`({
      checked: document.getElementById('prep-checkbox').checked,
      disabled: document.getElementById('prep-confirm-btn').disabled,
    })`);
    check('Checkbox resets on reopening prep modal', !resetCheck.checked && resetCheck.disabled);

    // Try clicking disabled Start via JS click handler guard
    await cdp.eval(`document.getElementById('prep-confirm-btn').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    check('Click handler guard blocks unchecked entry', (await cdp.eval(`window.__CALM_DEBUG__.getState().activeSection`)) === 'welcome');

    // Close via Not yet & backdrop click
    await cdp.eval(`document.getElementById('prep-cancel-btn').click()`);
    await sleep(100);
    check('Not yet keeps user on Welcome', !(await cdp.eval(`document.getElementById('prep-dialog').open`)) && (await cdp.eval(`window.__CALM_DEBUG__.getState().activeSection`)) === 'welcome');

    await cdp.eval(`document.getElementById('welcome-start-btn').click()`);
    await sleep(150);
    await cdp.clickAt(40, 40);
    await sleep(150);
    check('Backdrop click closes prep modal without entering', !(await cdp.eval(`document.getElementById('prep-dialog').open`)));

    // Now acknowledge and enter Section 2!
    await cdp.eval(`document.getElementById('welcome-start-btn').click()`);
    await sleep(150);
    await cdp.eval(`document.getElementById('prep-checkbox').click(); document.getElementById('prep-confirm-btn').click();`);
    await sleep(450);

    const envClosed = await cdp.eval(`(() => {
      const letter = document.getElementById('letter-container');
      return {
        section: window.__CALM_DEBUG__.getState().activeSection,
        heading: document.getElementById('message-heading').textContent,
        hidden: letter.hidden,
        inert: letter.hasAttribute('inert'),
        ariaHidden: letter.getAttribute('aria-hidden'),
        flowers: document.querySelectorAll('.ambient-flower').length,
      };
    })()`);
    check('Entered Section 2 with exact heading', envClosed.section === 'message' && envClosed.heading === 'a little note, from me.');
    check('Message paper concealed and inert before opening', envClosed.hidden && envClosed.inert && envClosed.ariaHidden === 'true');
    check('Exact 5 white flowers remain in Section 2', envClosed.flowers === 5);

    await cdp.screenshot('03-envelope-closed.png');

    // Open envelope
    await cdp.eval(`document.getElementById('envelope-trigger').click()`);
    await sleep(900);

    const envOpen = await cdp.eval(`(() => {
      const letter = document.getElementById('letter-container');
      return {
        envelopeOpen: window.__CALM_DEBUG__.getState().envelopeOpen,
        hidden: letter.hidden,
        inert: letter.hasAttribute('inert'),
        text: document.getElementById('message-display').textContent,
        btnText: document.getElementById('edit-message-btn').textContent,
      };
    })()`);
    check('Envelope opened & revealed placeholder text', envOpen.envelopeOpen && !envOpen.hidden && !envOpen.inert && envOpen.text === 'Your words belong here.\nPaste the message only you could write.');
    check('Edit button says Paste your message initially', envOpen.btnText === 'Paste your message');

    // Edit long multi-paragraph message with tricky characters (`</script>`, `$&`, blank lines)
    const trickyMessage = [
      'My dearest,',
      '',
      'Here is a test with </script> and $& and "quotes" and \'apostrophes\'.',
      '',
      ...Array.from({ length: 14 }, (_, i) => `Paragraph ${i + 1}: Every quiet minute beside you feels like coming home, soft and unhurried.`),
    ].join('\n');

    await cdp.eval(`(() => {
      document.getElementById('edit-message-btn').click();
      document.getElementById('message-textarea').value = ${JSON.stringify(trickyMessage)};
      document.getElementById('message-done-btn').click();
    })()`);
    await sleep(250);

    const savedMsgCheck = await cdp.eval(`({
      text: document.getElementById('message-display').textContent,
      btnText: document.getElementById('edit-message-btn').textContent,
      docScrolls: document.documentElement.scrollHeight > window.innerHeight,
    })`);
    check('Long custom message rendered verbatim', savedMsgCheck.text === trickyMessage);
    check('Edit button updates to Edit your message', savedMsgCheck.btnText === 'Edit your message');
    check('Long message scrolls naturally with page', savedMsgCheck.docScrolls === true);

    await cdp.screenshot('04-envelope-open.png');

    // 3. Navigate to Section 3 & back to verify envelope stays open during session
    await cdp.eval(`document.getElementById('to-wrapped-btn').click()`);
    await sleep(450);

    const stackMetricsDesktop = await cdp.eval(`(() => {
      const top = document.querySelector('.polaroid-card.is-top');
      const rect = top.getBoundingClientRect();
      return {
        section: window.__CALM_DEBUG__.getState().activeSection,
        heading: document.getElementById('memories-heading').textContent,
        flowers: document.querySelectorAll('.ambient-flower').length,
        ratio: rect.width / window.innerWidth,
        width: rect.width,
        innerWidth: window.innerWidth,
        overflow: document.documentElement.scrollWidth <= window.innerWidth,
        counter: document.getElementById('stack-counter').textContent,
        topId: top.dataset.memoryId,
      };
    })()`);
    check('Section 3 heading exact', stackMetricsDesktop.heading === 'our little wrapped.');
    check('Exact 5 white flowers remain in Section 3', stackMetricsDesktop.flowers === 5);
    check('Desktop active Polaroid >= 75% viewport width', stackMetricsDesktop.ratio >= 0.75, `${(stackMetricsDesktop.ratio * 100).toFixed(1)}%`);
    check('No desktop horizontal overflow on Memories', stackMetricsDesktop.overflow === true);

    await cdp.screenshot('05-memories-stack-desktop.png');

    // Return to Section 2 briefly -> confirm envelope stayed open
    await cdp.eval(`document.querySelector('[data-nav="message"]').click()`);
    await sleep(200);
    check('Envelope remains open across section navigation', (await cdp.eval(`window.__CALM_DEBUG__.getState().envelopeOpen && !document.getElementById('letter-container').hidden`)) === true);

    // Back to Memories
    await cdp.eval(`document.querySelector('[data-nav="memories"]').click()`);
    await sleep(300);

    // Test left-swipe cycling WITHOUT opening popup!
    const topBox = await cdp.eval(`(() => {
      const r = document.querySelector('.polaroid-card.is-top').getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, id: document.querySelector('.polaroid-card.is-top').dataset.memoryId };
    })()`);
    await cdp.dragMouse(topBox.cx, topBox.cy, topBox.cx - 190, topBox.cy + 4, 12);
    await sleep(500);
    const afterSwipe = await cdp.eval(`({
      dialogOpen: document.getElementById('memory-dialog').open,
      topId: document.querySelector('.polaroid-card.is-top').dataset.memoryId,
      counter: document.getElementById('stack-counter').textContent,
    })`);
    check('Left swipe cycles top card without opening popup', !afterSwipe.dialogOpen && afterSwipe.topId !== topBox.id, `${topBox.id} -> ${afterSwipe.topId}`);

    // Test Next button & ArrowLeft keyboard cycling
    await cdp.eval(`document.getElementById('next-card-btn').click()`);
    await sleep(450);
    const afterNext = await cdp.eval(`document.querySelector('.polaroid-card.is-top').dataset.memoryId`);
    check('Next button cycles stack', afterNext !== afterSwipe.topId);

    await cdp.eval(`document.querySelector('.polaroid-card.is-top').focus()`);
    await cdp.pressKey('ArrowLeft', 'ArrowLeft', 37);
    await sleep(450);
    const afterArrow = await cdp.eval(`document.querySelector('.polaroid-card.is-top').dataset.memoryId`);
    check('ArrowLeft cycles back to first card', afterArrow === topBox.id);

    // Check Tablet (768x1024) & Mobile (390x844) responsiveness
    await cdp.setViewport(768, 1024, false);
    const tabletMetrics = await cdp.eval(`(() => {
      const r = document.querySelector('.polaroid-card.is-top').getBoundingClientRect();
      return { ratio: r.width / window.innerWidth, overflow: document.documentElement.scrollWidth <= window.innerWidth };
    })()`);
    check('Tablet Polaroid >= 75vw & no overflow', tabletMetrics.ratio >= 0.75 && tabletMetrics.overflow, `${(tabletMetrics.ratio * 100).toFixed(1)}%`);

    await cdp.setViewport(390, 844, true);
    const mobileMetrics = await cdp.eval(`(() => {
      const r = document.querySelector('.polaroid-card.is-top').getBoundingClientRect();
      return { ratio: r.width / window.innerWidth, overflow: document.documentElement.scrollWidth <= window.innerWidth };
    })()`);
    check('Mobile Polaroid >= 75vw & no overflow', mobileMetrics.ratio >= 0.75 && mobileMetrics.overflow, `${(mobileMetrics.ratio * 100).toFixed(1)}%`);
    await cdp.screenshot('09-memories-stack-mobile.png');

    // Switch back to Welcome briefly for mobile Welcome screenshot
    await cdp.eval(`document.querySelector('[data-nav="welcome"]').click()`);
    await sleep(250);
    check('No mobile overflow on Welcome', await cdp.eval(`document.documentElement.scrollWidth <= window.innerWidth`));
    await cdp.screenshot('08-welcome-mobile.png');

    // Back to Memories & open popup on Desktop
    await cdp.eval(`document.querySelector('[data-nav="memories"]').click()`);
    await sleep(250);
    await cdp.setViewport(1440, 900, false);
    await sleep(200);

    // Upload real PNG + JPEG images + invalid files
    const fixtures = await createTestImageFiles(cdp);
    const docNode = await cdp.send('DOM.getDocument');
    const fileInputNode = await cdp.send('DOM.querySelector', {
      nodeId: docNode.root.nodeId,
      selector: '#photo-file-input',
    });
    await cdp.send('DOM.setFileInputFiles', {
      nodeId: fileInputNode.nodeId,
      files: [fixtures.f1, fixtures.f2, fixtures.invalid, fixtures.badPng],
    });
    await sleep(900);

    const afterUpload1 = await cdp.eval(`({
      count: window.__CALM_DEBUG__.getState().memoryCount,
      status: document.getElementById('upload-status').textContent,
      hasRealImg: !!document.querySelector('.polaroid-card.is-top img.polaroid-img'),
    })`);
    check('First photo batch replaces placeholders & skips invalid files', afterUpload1.count === 2 && afterUpload1.hasRealImg && afterUpload1.status.includes('Skipped 2'), afterUpload1.status);

    // Second upload appends instead of replacing
    await cdp.send('DOM.setFileInputFiles', {
      nodeId: fileInputNode.nodeId,
      files: [fixtures.f3],
    });
    await sleep(900);
    const afterUpload2 = await cdp.eval(`window.__CALM_DEBUG__.getState().memoryCount`);
    check('Second photo batch appends', afterUpload2 === 3, String(afterUpload2));

    // Refresh desktop stack screenshot with real photos!
    await cdp.screenshot('05-memories-stack-desktop.png');

    // Open top card via click -> verify popup, empty label hidden, date placeholder, tap-to-flip, editing
    await cdp.eval(`document.querySelector('.polaroid-card.is-top').click()`);
    await sleep(550);

    const popupInitial = await cdp.eval(`({
      open: document.getElementById('memory-dialog').open,
      labelHidden: document.getElementById('modal-label').hidden,
      dateText: document.getElementById('modal-date').textContent,
      title: document.getElementById('modal-title').textContent,
      backInert: document.getElementById('modal-face-back').hasAttribute('inert'),
      frontInert: document.getElementById('modal-face-front').hasAttribute('inert'),
      editBtn: document.getElementById('edit-memory-btn').textContent,
    })`);
    check('Expanded memory popup opens', popupInitial.open);
    check('Empty optional label is hidden', popupInitial.labelHidden === true);
    check('Empty date shows placeholder (never fabricated)', popupInitial.dateText === 'DATE NOT SET', popupInitial.dateText);
    check('Inactive back face is inert initially', popupInitial.backInert && !popupInitial.frontInert);

    // Edit memory metadata verbatim
    await cdp.eval(`(() => {
      document.getElementById('edit-memory-btn').click();
      document.getElementById('edit-caption-input').value = 'Our first quiet coffee';
      document.getElementById('edit-memory-input').value = 'You laughed so softly I forgot what I was going to say.\\nStill my favorite morning.';
      document.getElementById('edit-date-input').value = '2026-04-14';
      document.getElementById('edit-label-input').value = 'a tiny favorite';
      document.getElementById('memory-save-btn').click();
    })()`);
    await sleep(250);

    const popupEdited = await cdp.eval(`({
      labelHidden: document.getElementById('modal-label').hidden,
      labelText: document.getElementById('modal-label').textContent,
      dateText: document.getElementById('modal-date').textContent,
      title: document.getElementById('modal-title').textContent,
      body: document.getElementById('modal-memory').textContent,
      editBtn: document.getElementById('edit-memory-btn').textContent,
      stackCaption: document.querySelector('.polaroid-card.is-top .polaroid-caption').textContent,
    })`);
    check('Edited memory label/date/title/body reflected cleanly', !popupEdited.labelHidden && popupEdited.labelText === 'a tiny favorite' && popupEdited.dateText.toUpperCase().includes('APR 14, 2026') && popupEdited.title === 'Our first quiet coffee' && popupEdited.stackCaption === 'Our first quiet coffee' && popupEdited.editBtn === 'Edit this memory', JSON.stringify(popupEdited));

    await cdp.screenshot('06-memory-popup-front.png');

    // Test Tap-to-Flip
    await cdp.eval(`document.getElementById('modal-polaroid').click()`);
    await sleep(750);
    const flippedState = await cdp.eval(`({
      isFlipped: window.__CALM_DEBUG__.getState().isFlipped,
      frontInert: document.getElementById('modal-face-front').hasAttribute('inert'),
      backInert: document.getElementById('modal-face-back').hasAttribute('inert'),
      backCaption: document.getElementById('modal-back-caption').textContent,
    })`);
    check('Tap-to-flip flips card & toggles inert faces', flippedState.isFlipped && flippedState.frontInert && !flippedState.backInert && flippedState.backCaption === 'Our first quiet coffee');

    await cdp.screenshot('07-memory-popup-back.png');

    // Mobile popup screenshot
    await cdp.setViewport(390, 844, true);
    await cdp.eval(`document.getElementById('modal-polaroid').click()`); // flip back to front
    await sleep(700);
    await cdp.screenshot('10-memory-popup-mobile.png');
    check('No horizontal overflow inside mobile memory popup', await cdp.eval(`document.documentElement.scrollWidth <= window.innerWidth`));

    // Close via Escape & verify focus restored
    await cdp.setViewport(1440, 900, false);
    await sleep(150);
    await cdp.pressKey('Escape', 'Escape', 27);
    await sleep(650);
    const afterClosePopup = await cdp.eval(`({
      open: document.getElementById('memory-dialog').open,
      focusedIsTop: document.activeElement?.classList.contains('is-top'),
      activeTag: document.activeElement?.tagName,
      activeId: document.activeElement?.id,
      activeClass: document.activeElement?.className,
    })`);
    check('Escape closes memory popup smoothly & restores focus', !afterClosePopup.open && afterClosePopup.focusedIsTop, JSON.stringify(afterClosePopup));

    // 4. Download standalone our-little-wrapped.html and verify round-trip over file://
    await cdp.eval(`document.getElementById('save-version-btn').click()`);
    const exportedPath = await waitForFile(downloadDir, 'our-little-wrapped.html');

    await cdp.eval(`document.getElementById('save-gift-btn').click()`);
    const giftPath = await waitForFile(downloadDir, 'our-little-wrapped-gift.html');

    check('Standalone HTML exports created', Boolean(exportedPath && giftPath));

    // Reopen editable export directly via file://
    await cdp.send('Page.navigate', { url: pathToFileURL(exportedPath).href });
    await sleep(500);

    const reopened = await cdp.eval(`({
      section: window.__CALM_DEBUG__.getState().activeSection,
      envelopeOpen: window.__CALM_DEBUG__.getState().envelopeOpen,
      gatePassed: window.__CALM_DEBUG__.getState().gatePassed,
      memoryCount: window.__CALM_DEBUG__.getState().memoryCount,
      readOnly: window.__CALM_DEBUG__.getState().readOnly,
    })`);
    check('Downloaded file starts fresh at Welcome with closed envelope', reopened.section === 'welcome' && !reopened.gatePassed && !reopened.envelopeOpen && reopened.memoryCount === 3 && !reopened.readOnly);

    // Pass gate in reopened file -> verify checkbox unchecked initially, message preserved verbatim, envelope closed!
    await cdp.eval(`document.getElementById('welcome-start-btn').click()`);
    await sleep(150);
    check('Downloaded file gate checkbox unchecked initially', !(await cdp.eval(`document.getElementById('prep-checkbox').checked`)));
    await cdp.eval(`document.getElementById('prep-checkbox').click(); document.getElementById('prep-confirm-btn').click();`);
    await sleep(300);
    check('Downloaded file envelope starts closed', (await cdp.eval(`document.getElementById('letter-container').hidden`)) === true);
    await cdp.eval(`document.getElementById('envelope-trigger').click()`);
    await sleep(800);
    const preservedMsg = await cdp.eval(`document.getElementById('message-display').textContent`);
    check('Downloaded file preserves exact custom message (incl. </script> and $&)', preservedMsg === trickyMessage);

    await cdp.eval(`document.getElementById('to-wrapped-btn').click()`);
    await sleep(300);
    const preservedMem = await cdp.eval(`(() => {
      document.querySelector('.polaroid-card.is-top').click();
      return {
        hasImg: !!document.querySelector('#modal-media img.polaroid-img'),
        title: document.getElementById('modal-title').textContent,
        date: document.getElementById('modal-date').textContent,
        label: document.getElementById('modal-label').textContent,
        body: document.getElementById('modal-memory').textContent,
      };
    })()`);
    check('Downloaded file preserves photo, caption, date, label & memory', preservedMem.hasImg && preservedMem.title === 'Our first quiet coffee' && preservedMem.date.toUpperCase().includes('APR 14, 2026') && preservedMem.label === 'a tiny favorite' && preservedMem.body.startsWith('You laughed so softly'));

    // Reopen read-only gift copy via file://
    await cdp.send('Page.navigate', { url: pathToFileURL(giftPath).href });
    await sleep(400);
    const giftCheck = await cdp.eval(`({
      readOnly: window.__CALM_DEBUG__.getState().readOnly,
      hasClass: document.body.classList.contains('is-read-only'),
      uploadDisplay: getComputedStyle(document.getElementById('upload-photos-btn').parentElement).display,
    })`);
    check('Read-only gift copy hides creator controls', giftCheck.readOnly && giftCheck.hasClass && giftCheck.uploadDisplay === 'none');

    // Reduced-motion emulation check
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    await cdp.send('Page.navigate', { url: baseUrl });
    await sleep(300);
    check('Reduced motion preference defaults motionPaused true', await cdp.eval(`document.body.classList.contains('motion-paused')`));

    // Verify 0 uncaught JS errors or console errors
    check('Zero uncaught page errors', cdp.pageErrors.length === 0, cdp.pageErrors.join(' | '));
    check('Zero console errors', cdp.consoleErrors.length === 0, cdp.consoleErrors.join(' | '));

    console.log('\n' + results.join('\n'));
    console.log(`\nALL ${results.length} ACCEPTANCE CHECKS PASSED!`);
    console.log(`Screenshots saved to: ${screenshotDir}`);
  } finally {
    await cdp.close();
    chrome.kill('SIGKILL');
    server.close();
    await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  }
}

runTests().catch((err) => {
  console.error('\nTEST FAILURE:', err.message);
  process.exit(1);
});
