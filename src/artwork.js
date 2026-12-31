(function () {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  const HEART_PATHS = [
    // Slightly tilted hand-drawn heart
    'M16 26.2 C13.5 23.8 5.8 18.2 5.9 12 C6 7.9 9.5 6 12.6 7.2 C14.4 7.9 15.5 9.6 16.1 11.1 C16.9 9.4 18.2 7.5 20.1 7 C23.3 6.2 26.4 8.5 26.1 12.5 C25.7 18.5 18.3 23.9 16 26.2 Z',
    // Rounder tiny ink doodle heart
    'M16 25.4 C12.4 22.8 6.4 17.8 6.6 12.2 C6.8 8.3 9.8 6.6 12.8 7.5 C14.3 8 15.4 9.5 16 11.2 C16.6 9.5 17.8 7.9 19.6 7.4 C22.5 6.6 25.4 8.4 25.4 12.3 C25.4 17.9 19.4 22.9 16 25.4 Z',
    // Taller slender sketched heart
    'M16 27 C13.8 24 7 18.4 7.2 11.8 C7.3 7.6 10.3 5.9 13 7.1 C14.5 7.8 15.4 9.4 16 11.1 C16.7 9.4 17.7 7.8 19.2 7.1 C21.9 5.9 24.8 7.7 24.9 11.9 C25.1 18.4 18.2 24 16 27 Z',
  ];

  // Exactly five small white flowers positioned in calm viewport margins.
  const FLOWER_LAYOUTS = [
    { top: '9%', left: '6%', size: 42, rotate: -14, delay: '0s', duration: '9s', depth: 1.0 },
    { top: '12%', right: '7%', size: 38, rotate: 22, delay: '1.8s', duration: '10.5s', depth: 0.7 },
    { top: '52%', left: '4%', size: 34, rotate: 11, delay: '3.2s', duration: '11s', depth: 1.1 },
    { bottom: '12%', left: '10%', size: 40, rotate: -24, delay: '2.1s', duration: '9.6s', depth: 0.8 },
    { bottom: '14%', right: '8%', size: 44, rotate: 16, delay: '0.9s', duration: '10.2s', depth: 1.2 },
  ];

  // 16 tiny hand-drawn floating hearts in baby-pink margins and drift lanes.
  const HEART_LAYOUTS = [
    { left: '4%', top: '24%', size: 15, variant: 0, fill: true, opacity: 0.42, rot: -16, dur: '16s', delay: '-2s', depth: 0.8 },
    { left: '11%', top: '40%', size: 12, variant: 1, fill: false, opacity: 0.36, rot: 12, dur: '19s', delay: '-8s', depth: 1.2 },
    { left: '18%', top: '14%', size: 13, variant: 2, fill: true, opacity: 0.32, rot: -8, dur: '17s', delay: '-5s', depth: 0.6 },
    { left: '24%', top: '76%', size: 14, variant: 0, fill: false, opacity: 0.35, rot: 18, dur: '18s', delay: '-11s', depth: 1.0 },
    { left: '34%', top: '8%', size: 11, variant: 1, fill: true, opacity: 0.28, rot: -20, dur: '21s', delay: '-3s', depth: 0.5 },
    { left: '42%', top: '88%', size: 13, variant: 2, fill: true, opacity: 0.3, rot: 10, dur: '16.5s', delay: '-9s', depth: 0.9 },
    { left: '56%', top: '10%', size: 12, variant: 0, fill: false, opacity: 0.3, rot: -12, dur: '20s', delay: '-13s', depth: 0.7 },
    { left: '64%', top: '84%', size: 15, variant: 1, fill: true, opacity: 0.34, rot: 14, dur: '17.5s', delay: '-4s', depth: 1.1 },
    { left: '74%', top: '16%', size: 13, variant: 2, fill: true, opacity: 0.36, rot: -15, dur: '19.5s', delay: '-7s', depth: 0.8 },
    { left: '82%', top: '34%', size: 12, variant: 0, fill: false, opacity: 0.35, rot: 20, dur: '16s', delay: '-12s', depth: 1.3 },
    { left: '89%', top: '58%', size: 16, variant: 1, fill: true, opacity: 0.38, rot: -10, dur: '18.5s', delay: '-1s', depth: 0.9 },
    { left: '94%', top: '26%', size: 12, variant: 2, fill: false, opacity: 0.32, rot: 16, dur: '22s', delay: '-6s', depth: 0.6 },
    { left: '7%', top: '70%', size: 13, variant: 1, fill: true, opacity: 0.34, rot: -14, dur: '19s', delay: '-10s', depth: 1.0 },
    { left: '78%', top: '74%', size: 11, variant: 0, fill: false, opacity: 0.3, rot: 9, dur: '20.5s', delay: '-14s', depth: 0.7 },
    { left: '30%', top: '22%', size: 10, variant: 2, fill: true, opacity: 0.25, rot: 22, dur: '23s', delay: '-15s', depth: 0.5 },
    { left: '68%', top: '28%', size: 10, variant: 0, fill: true, opacity: 0.24, rot: -18, dur: '22.5s', delay: '-9s', depth: 0.6 },
  ];

  function createSvgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [key, val] of Object.entries(attrs)) {
        el.setAttribute(key, String(val));
      }
    }
    return el;
  }

  function renderAmbientLayer(container) {
    if (!container) return;
    container.textContent = '';

    // Hidden SVG sprite containing the single canonical white flower artwork reused 5 times.
    const sprite = createSvgEl('svg', {
      class: 'svg-sprite-defs',
      width: 0,
      height: 0,
      'aria-hidden': 'true',
      focusable: 'false',
    });
    const defs = createSvgEl('defs');
    const flowerSymbol = createSvgEl('symbol', {
      id: 'white-flower-art',
      viewBox: '0 0 64 64',
    });

    const petalGroup = createSvgEl('g', {
      fill: '#fffcf8',
      stroke: '#e5bcc8',
      'stroke-width': '1.25',
      'stroke-linejoin': 'round',
    });

    for (let i = 0; i < 5; i += 1) {
      const angle = i * 72;
      const petal = createSvgEl('path', {
        d: 'M32 30 C27.2 26 24.4 17.5 26.8 11.4 C28.5 7 35.5 7 37.2 11.4 C39.6 17.5 36.8 26 32 30 Z',
        transform: `rotate(${angle} 32 32)`,
      });
      petalGroup.appendChild(petal);
    }

    const veinGroup = createSvgEl('g', {
      stroke: '#f0d5dd',
      'stroke-width': '0.9',
      'stroke-linecap': 'round',
      fill: 'none',
    });
    for (let i = 0; i < 5; i += 1) {
      const angle = i * 72;
      veinGroup.appendChild(
        createSvgEl('path', {
          d: 'M32 27 L32 16',
          transform: `rotate(${angle} 32 32)`,
        })
      );
    }

    const centerOuter = createSvgEl('circle', {
      cx: 32,
      cy: 32,
      r: 6.4,
      fill: '#f4ddb2',
      stroke: '#dfb97e',
      'stroke-width': '1.1',
    });
    const centerInner = createSvgEl('circle', {
      cx: 32,
      cy: 32,
      r: 2.6,
      fill: '#e6be83',
      opacity: '0.65',
    });
    const pollenDot1 = createSvgEl('circle', { cx: 29.8, cy: 30.2, r: 0.85, fill: '#b88557' });
    const pollenDot2 = createSvgEl('circle', { cx: 34.4, cy: 30.8, r: 0.85, fill: '#b88557' });
    const pollenDot3 = createSvgEl('circle', { cx: 32, cy: 34.8, r: 0.85, fill: '#b88557' });

    flowerSymbol.append(
      petalGroup,
      veinGroup,
      centerOuter,
      centerInner,
      pollenDot1,
      pollenDot2,
      pollenDot3
    );
    defs.appendChild(flowerSymbol);
    sprite.appendChild(defs);
    container.appendChild(sprite);

    // Render floating hand-drawn hearts.
    const heartsDiv = document.createElement('div');
    heartsDiv.className = 'ambient-hearts';

    HEART_LAYOUTS.forEach((h) => {
      const wrap = document.createElement('span');
      wrap.className = 'ambient-heart';
      wrap.style.left = h.left;
      wrap.style.top = h.top;
      wrap.style.setProperty('--base-rot', `${h.rot}deg`);
      wrap.style.setProperty('--float-dur', h.dur);
      wrap.style.setProperty('--float-delay', h.delay);
      wrap.style.setProperty('--depth', String(h.depth));
      wrap.style.setProperty('--heart-opacity', String(h.opacity));

      const svg = createSvgEl('svg', {
        viewBox: '0 0 32 32',
        width: h.size,
        height: h.size,
        'aria-hidden': 'true',
      });
      const path = createSvgEl('path', {
        d: HEART_PATHS[h.variant],
        fill: h.fill ? '#ce829b' : 'none',
        stroke: '#ce829b',
        'stroke-width': h.fill ? '1.3' : '1.9',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      });
      svg.appendChild(path);
      wrap.appendChild(svg);
      heartsDiv.appendChild(wrap);
    });
    container.appendChild(heartsDiv);

    // Render exactly FIVE small white flowers reusing #white-flower-art.
    const flowersDiv = document.createElement('div');
    flowersDiv.className = 'ambient-flowers';
    FLOWER_LAYOUTS.forEach((f) => {
      const span = document.createElement('span');
      span.className = 'ambient-flower';
      if (f.top) span.style.top = f.top;
      if (f.bottom) span.style.bottom = f.bottom;
      if (f.left) span.style.left = f.left;
      if (f.right) span.style.right = f.right;
      span.style.setProperty('--base-rot', `${f.rotate}deg`);
      span.style.setProperty('--flower-dur', f.duration);
      span.style.setProperty('--flower-delay', f.delay);
      span.style.setProperty('--depth', String(f.depth));

      const svg = createSvgEl('svg', {
        viewBox: '0 0 64 64',
        width: f.size,
        height: f.size,
        'aria-hidden': 'true',
      });
      const use = createSvgEl('use', {
        href: '#white-flower-art',
      });
      svg.appendChild(use);
      span.appendChild(svg);
      flowersDiv.appendChild(span);
    });
    container.appendChild(flowersDiv);
  }

  function createPlaceholderMedia(index) {
    const holder = document.createElement('div');
    holder.className = 'polaroid-placeholder';

    const svg = createSvgEl('svg', {
      viewBox: '0 0 120 90',
      width: 92,
      height: 69,
      'aria-hidden': 'true',
    });

    svg.appendChild(
      createSvgEl('rect', {
        x: 16,
        y: 12,
        width: 88,
        height: 66,
        rx: 6,
        fill: '#fffcf8',
        stroke: '#e2b6c4',
        'stroke-width': '1.6',
        'stroke-dasharray': '4 4',
      })
    );
    svg.appendChild(
      createSvgEl('circle', {
        cx: 45,
        cy: 34,
        r: 7,
        fill: 'none',
        stroke: '#ce829b',
        'stroke-width': '1.5',
      })
    );
    svg.appendChild(
      createSvgEl('path', {
        d: 'M24 68 L47 45 L64 60 L77 48 L96 68',
        fill: 'none',
        stroke: '#ce829b',
        'stroke-width': '1.5',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      })
    );

    const text = document.createElement('span');
    text.className = 'placeholder-tag';
    text.textContent = index ? `photo placeholder ${index}` : 'photo placeholder';

    holder.append(svg, text);
    return holder;
  }

  window.CalmArtwork = {
    renderAmbientLayer,
    createPlaceholderMedia,
  };
})();
