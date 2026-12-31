/* Capture pristine HTML shell before any runtime DOM mutations for lossless exports */
const INITIAL_SHELL_HTML = '<!DOCTYPE html>\n' + document.documentElement.outerHTML;

(function () {
  'use strict';

  const MESSAGE_PLACEHOLDER = 'Your words belong here.\nPaste the message only you could write.';
  const DEFAULT_MEMORY_PLACEHOLDER = 'Write the story or inside joke behind this moment.';
  const MAX_BATCH_FILES = 40;
  const MAX_FILE_BYTES = 10 * 1024 * 1024;
  const MAX_IMAGE_EDGE = 1600;
  const ALLOWED_TYPES = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/avif',
  ]);
  const EXT_TO_MIME = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    avif: 'image/avif',
  };

  // Organic layered pile positions (top card at index 0).
  const STACK_POSES = [
    { rot: -1.4, x: 0, y: 0, scale: 1.0, z: 10 },
    { rot: 2.9, x: 10, y: 6, scale: 0.99, z: 9 },
    { rot: -3.2, x: -11, y: 10, scale: 0.98, z: 8 },
    { rot: 2.1, x: 13, y: -4, scale: 0.97, z: 7 },
    { rot: -2.2, x: -8, y: -5, scale: 0.96, z: 6 },
  ];

  // Parse embedded creator content payload safely.
  function loadInitialContent() {
    const dataEl = document.getElementById('wrapped-data');
    if (dataEl && dataEl.textContent) {
      try {
        const parsed = JSON.parse(dataEl.textContent);
        const memories = Array.isArray(parsed.memories) && parsed.memories.length > 0
          ? parsed.memories.map((m, idx) => ({
              id: typeof m.id === 'string' && m.id ? m.id : `memory-${idx + 1}`,
              isPlaceholder: typeof m.isPlaceholder === 'boolean' ? m.isPlaceholder : !m.src,
              src: typeof m.src === 'string' ? m.src : '',
              caption: typeof m.caption === 'string' ? m.caption : `Photo ${idx + 1} — add your caption`,
              memory: typeof m.memory === 'string' ? m.memory : '',
              date: typeof m.date === 'string' ? m.date : '',
              label: typeof m.label === 'string' ? m.label : '',
            }))
          : createDefaultPlaceholders();
        return {
          version: 1,
          readOnly: Boolean(parsed.readOnly),
          message: typeof parsed.message === 'string' ? parsed.message : '',
          memories,
        };
      } catch {
        // Fall through to clean editable placeholders
      }
    }
    return {
      version: 1,
      readOnly: false,
      message: '',
      memories: createDefaultPlaceholders(),
    };
  }

  function createDefaultPlaceholders() {
    return [1, 2, 3].map((n) => ({
      id: `placeholder-${n}`,
      isPlaceholder: true,
      src: '',
      caption: `Photo ${n} — add your caption`,
      memory: DEFAULT_MEMORY_PLACEHOLDER,
      date: '',
      label: '',
    }));
  }

  // Persisted creator content (only this is written into exported HTML)
  const contentState = loadInitialContent();

  // Ephemeral interface state (always resets when downloaded HTML is reopened)
  const systemReducedMotion = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false, addEventListener: null };

  const uiState = {
    activeSection: 'welcome',
    gatePassed: false,
    envelopeOpen: false,
    envelopeAnimating: false,
    stackOrder: contentState.memories.map((m) => m.id),
    activeMemoryId: null,
    isCycling: false,
    isModalTransitioning: false,
    isFlipped: false,
    isEditingMessage: false,
    isEditingMemory: false,
    isDirty: false,
    motionPaused: Boolean(systemReducedMotion.matches),
  };

  // DOM References
  const dom = {
    ambientLayer: document.getElementById('ambient-layer'),
    motionToggle: document.getElementById('motion-toggle'),
    sectionNav: document.getElementById('section-nav'),
    navLinks: Array.from(document.querySelectorAll('[data-nav]')),
    sections: {
      welcome: document.getElementById('section-welcome'),
      message: document.getElementById('section-message'),
      memories: document.getElementById('section-memories'),
    },
    // Welcome & prep modal
    welcomeStartBtn: document.getElementById('welcome-start-btn'),
    prepDialog: document.getElementById('prep-dialog'),
    prepCard: document.querySelector('#prep-dialog .prep-card'),
    prepCloseBtn: document.getElementById('prep-close-btn'),
    prepCancelBtn: document.getElementById('prep-cancel-btn'),
    prepCheckbox: document.getElementById('prep-checkbox'),
    prepConfirmBtn: document.getElementById('prep-confirm-btn'),
    // Envelope / message
    envelopeTrigger: document.getElementById('envelope-trigger'),
    letterContainer: document.getElementById('letter-container'),
    messageDisplay: document.getElementById('message-display'),
    messageEditor: document.getElementById('message-editor'),
    messageTextarea: document.getElementById('message-textarea'),
    messageDoneBtn: document.getElementById('message-done-btn'),
    messageCancelBtn: document.getElementById('message-cancel-btn'),
    editMessageBtn: document.getElementById('edit-message-btn'),
    toWrappedBtn: document.getElementById('to-wrapped-btn'),
    // Memories stack
    polaroidStack: document.getElementById('polaroid-stack'),
    stackCounter: document.getElementById('stack-counter'),
    nextCardBtn: document.getElementById('next-card-btn'),
    uploadPhotosBtn: document.getElementById('upload-photos-btn'),
    photoFileInput: document.getElementById('photo-file-input'),
    saveVersionBtn: document.getElementById('save-version-btn'),
    saveGiftBtn: document.getElementById('save-gift-btn'),
    uploadStatus: document.getElementById('upload-status'),
    // Memory popup
    memoryDialog: document.getElementById('memory-dialog'),
    memoryCard: document.querySelector('#memory-dialog .memory-card'),
    memoryCloseBtn: document.getElementById('memory-close-btn'),
    modalPolaroid: document.getElementById('modal-polaroid'),
    modalFaceFront: document.getElementById('modal-face-front'),
    modalFaceBack: document.getElementById('modal-face-back'),
    modalMedia: document.getElementById('modal-media'),
    modalPolaroidCaption: document.getElementById('modal-polaroid-caption'),
    modalBackDate: document.getElementById('modal-back-date'),
    modalBackCaption: document.getElementById('modal-back-caption'),
    modalBackMemory: document.getElementById('modal-back-memory'),
    memoryDetailsCol: document.getElementById('memory-details-col'),
    memoryReadView: document.getElementById('memory-read-view'),
    modalLabel: document.getElementById('modal-label'),
    modalDate: document.getElementById('modal-date'),
    modalTitle: document.getElementById('modal-title'),
    modalMemory: document.getElementById('modal-memory'),
    editMemoryBtn: document.getElementById('edit-memory-btn'),
    memoryEditorForm: document.getElementById('memory-editor-form'),
    editCaptionInput: document.getElementById('edit-caption-input'),
    editMemoryInput: document.getElementById('edit-memory-input'),
    editDateInput: document.getElementById('edit-date-input'),
    clearDateBtn: document.getElementById('clear-date-btn'),
    editLabelInput: document.getElementById('edit-label-input'),
    memorySaveBtn: document.getElementById('memory-save-btn'),
    memoryCancelBtn: document.getElementById('memory-cancel-btn'),
    memoryFrontBtn: document.getElementById('memory-front-btn'),
    memoryRemoveBtn: document.getElementById('memory-remove-btn'),
  };

  function isMotionReduced() {
    return uiState.motionPaused || Boolean(systemReducedMotion.matches);
  }

  function applyMotionPreference() {
    document.body.classList.toggle('motion-paused', uiState.motionPaused);
    dom.motionToggle.setAttribute('aria-pressed', String(uiState.motionPaused));
    dom.motionToggle.setAttribute(
      'aria-label',
      uiState.motionPaused ? 'Resume floating animations' : 'Pause floating animations'
    );
    const labelSpan = dom.motionToggle.querySelector('.motion-label');
    if (labelSpan) {
      labelSpan.textContent = uiState.motionPaused ? 'Resume motion' : 'Pause motion';
    }
    if (uiState.motionPaused) {
      document.documentElement.style.setProperty('--px', '0px');
      document.documentElement.style.setProperty('--py', '0px');
    }
  }

  // Smooth pointer parallax for ambient hearts & flowers
  function initPointerParallax() {
    let targetX = 0;
    let targetY = 0;
    let curX = 0;
    let curY = 0;
    let rafId = 0;

    function tick() {
      if (isMotionReduced()) {
        rafId = 0;
        return;
      }
      curX += (targetX - curX) * 0.08;
      curY += (targetY - curY) * 0.08;
      document.documentElement.style.setProperty('--px', `${curX.toFixed(2)}px`);
      document.documentElement.style.setProperty('--py', `${curY.toFixed(2)}px`);
      if (Math.abs(targetX - curX) > 0.05 || Math.abs(targetY - curY) > 0.05) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    }

    window.addEventListener(
      'pointermove',
      (e) => {
        if (isMotionReduced() || e.pointerType === 'touch') return;
        const nx = (e.clientX / Math.max(window.innerWidth, 1) - 0.5) * 2;
        const ny = (e.clientY / Math.max(window.innerHeight, 1) - 0.5) * 2;
        targetX = nx * 12;
        targetY = ny * 10;
        if (!rafId) rafId = requestAnimationFrame(tick);
      },
      { passive: true }
    );
  }

  // Section navigation
  function showSection(name) {
    if ((name === 'message' || name === 'memories') && !uiState.gatePassed) {
      openPrepDialog();
      return;
    }

    uiState.activeSection = name;
    for (const [key, sectionEl] of Object.entries(dom.sections)) {
      const active = key === name;
      sectionEl.hidden = !active;
      if (active) {
        sectionEl.classList.remove('section-enter');
        // Force reflow so enter animation replays cleanly
        void sectionEl.offsetWidth;
        if (!isMotionReduced()) {
          sectionEl.classList.add('section-enter');
        }
      }
    }

    // Keep Welcome minimal and protect the preparation gate
    const showNav = name !== 'welcome';
    dom.sectionNav.hidden = !showNav;
    dom.navLinks.forEach((btn) => {
      const isActive = btn.dataset.nav === name;
      btn.classList.toggle('is-active', isActive);
      if (isActive) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    });

    if (name === 'memories') {
      renderStack();
    }

    window.scrollTo({ top: 0, behavior: isMotionReduced() ? 'auto' : 'smooth' });
  }

  // ==========================================================================
  // Section 1: Preparation Gate Modal
  // ==========================================================================
  function resetPrepState() {
    dom.prepCheckbox.checked = false;
    dom.prepConfirmBtn.disabled = true;
  }

  function openPrepDialog() {
    resetPrepState();
    if (!dom.prepDialog.open) {
      dom.prepDialog.showModal();
    }
    // Keep focus clearly inside the modal
    requestAnimationFrame(() => {
      dom.prepCloseBtn.focus();
    });
  }

  function closePrepDialog({ restoreFocus = true } = {}) {
    if (dom.prepDialog.open) {
      dom.prepDialog.close();
    }
    resetPrepState();
    if (restoreFocus) {
      dom.welcomeStartBtn.focus();
    }
  }

  function initPrepModal() {
    dom.welcomeStartBtn.addEventListener('click', openPrepDialog);

    dom.prepCheckbox.addEventListener('change', () => {
      dom.prepConfirmBtn.disabled = !dom.prepCheckbox.checked;
    });

    // Double-validate acknowledgment in the click handler as well as disabled attribute
    dom.prepConfirmBtn.addEventListener('click', () => {
      if (!dom.prepCheckbox.checked) {
        dom.prepConfirmBtn.disabled = true;
        return;
      }
      uiState.gatePassed = true;
      closePrepDialog({ restoreFocus: false });
      showSection('message');
      requestAnimationFrame(() => {
        if (!uiState.envelopeOpen) {
          dom.envelopeTrigger.focus();
        } else {
          dom.messageDisplay.focus();
        }
      });
    });

    dom.prepCloseBtn.addEventListener('click', () => closePrepDialog());
    dom.prepCancelBtn.addEventListener('click', () => closePrepDialog());

    dom.prepDialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      closePrepDialog();
    });

    dom.prepDialog.addEventListener('click', (e) => {
      if (e.target === dom.prepDialog && dom.prepCard) {
        const rect = dom.prepCard.getBoundingClientRect();
        const inside =
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom;
        if (!inside) closePrepDialog();
      }
    });
  }

  // ==========================================================================
  // Section 2: Interactive Envelope & Message Personalization
  // ==========================================================================
  function renderMessage() {
    const hasCustomMessage = contentState.message.trim().length > 0;
    if (hasCustomMessage) {
      dom.messageDisplay.textContent = contentState.message;
      dom.messageDisplay.classList.remove('is-placeholder');
      dom.editMessageBtn.textContent = 'Edit your message';
    } else {
      dom.messageDisplay.textContent = MESSAGE_PLACEHOLDER;
      dom.messageDisplay.classList.add('is-placeholder');
      dom.editMessageBtn.textContent = 'Paste your message';
    }
  }

  function revealEnvelope() {
    if (uiState.envelopeOpen || uiState.envelopeAnimating) return;
    uiState.envelopeAnimating = true;
    dom.envelopeTrigger.setAttribute('aria-expanded', 'true');
    dom.envelopeTrigger.classList.add('is-opening');

    const delayMs = isMotionReduced() ? 20 : 680;
    window.setTimeout(() => {
      dom.envelopeTrigger.classList.remove('is-opening');
      dom.envelopeTrigger.classList.add('is-opened');
      dom.letterContainer.hidden = false;
      dom.letterContainer.removeAttribute('inert');
      dom.letterContainer.setAttribute('aria-hidden', 'false');
      if (!isMotionReduced()) {
        dom.letterContainer.classList.add('is-unfolding');
      }
      renderMessage();
      uiState.envelopeOpen = true;
      uiState.envelopeAnimating = false;
      requestAnimationFrame(() => {
        dom.messageDisplay.focus();
      });
    }, delayMs);
  }

  function openMessageEditor() {
    if (contentState.readOnly) return;
    uiState.isEditingMessage = true;
    dom.messageTextarea.value = contentState.message;
    dom.messageDisplay.hidden = true;
    dom.editMessageBtn.hidden = true;
    dom.messageEditor.hidden = false;
    requestAnimationFrame(() => dom.messageTextarea.focus());
  }

  function closeMessageEditor({ save = false } = {}) {
    if (save) {
      const raw = dom.messageTextarea.value;
      // Preserve exact words, punctuation, and paragraph breaks; treat whitespace-only as empty placeholder
      contentState.message = raw.trim().length > 0 ? raw : '';
      uiState.isDirty = true;
      renderMessage();
    }
    uiState.isEditingMessage = false;
    dom.messageEditor.hidden = true;
    dom.messageDisplay.hidden = false;
    dom.editMessageBtn.hidden = false;
    dom.editMessageBtn.focus();
  }

  function initMessageSection() {
    renderMessage();
    dom.envelopeTrigger.addEventListener('click', revealEnvelope);
    dom.editMessageBtn.addEventListener('click', openMessageEditor);
    dom.messageDoneBtn.addEventListener('click', () => closeMessageEditor({ save: true }));
    dom.messageCancelBtn.addEventListener('click', () => closeMessageEditor({ save: false }));
    dom.toWrappedBtn.addEventListener('click', () => showSection('memories'));
  }

  // ==========================================================================
  // Section 3: Polaroid Pile, Pointer Swipe & Expanded Memory Popup
  // ==========================================================================
  function getMemoryById(id) {
    return contentState.memories.find((m) => m.id === id) || null;
  }

  function getOrderedMemories() {
    const map = new Map(contentState.memories.map((m) => [m.id, m]));
    const ordered = [];
    for (const id of uiState.stackOrder) {
      const item = map.get(id);
      if (item) ordered.push(item);
    }
    // Safety sync in case any item was missed
    for (const m of contentState.memories) {
      if (!ordered.includes(m)) ordered.push(m);
    }
    return ordered;
  }

  function formatDisplayDate(isoDate) {
    if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '';
    const [y, mo, d] = isoDate.split('-').map(Number);
    const dt = new Date(y, mo - 1, d);
    if (Number.isNaN(dt.getTime())) return isoDate;
    return dt.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }

  function buildMediaElement(memory, indexForPlaceholder) {
    if (memory.src) {
      const img = document.createElement('img');
      img.className = 'polaroid-img';
      img.src = memory.src;
      img.alt = memory.caption ? memory.caption : `Memory photo ${indexForPlaceholder}`;
      img.draggable = false;
      return img;
    }
    return window.CalmArtwork.createPlaceholderMedia(indexForPlaceholder);
  }

  function updateStackCounter() {
    const total = uiState.stackOrder.length;
    if (total === 0) {
      dom.stackCounter.textContent = '0 of 0';
      return;
    }
    const topId = uiState.stackOrder[0];
    const originalIndex = contentState.memories.findIndex((m) => m.id === topId);
    const displayNum = originalIndex >= 0 ? originalIndex + 1 : 1;
    dom.stackCounter.textContent = `${displayNum} of ${total}`;
  }

  function renderStack({ focusTop = false } = {}) {
    dom.polaroidStack.textContent = '';
    const ordered = getOrderedMemories();
    updateStackCounter();

    const canCycle = ordered.length > 1;
    dom.nextCardBtn.disabled = !canCycle;

    // Render from back to front so DOM paint order matches z-index cleanly
    ordered.forEach((memory, pos) => {
      const pose = STACK_POSES[Math.min(pos, STACK_POSES.length - 1)];
      const originalIdx = contentState.memories.findIndex((m) => m.id === memory.id) + 1;

      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'polaroid-card';
      card.dataset.memoryId = memory.id;
      card.dataset.poseRot = String(pose.rot);
      card.style.setProperty('--card-rot', `${pose.rot}deg`);
      card.style.setProperty('--card-x', `${pose.x}px`);
      card.style.setProperty('--card-y', `${pose.y}px`);
      card.style.setProperty('--card-scale', String(pose.scale));
      card.style.zIndex = String(pose.z);

      if (pos === 0) {
        card.classList.add('is-top');
        card.setAttribute(
          'aria-label',
          `${memory.caption || 'Memory photo'}. Press Enter to open, or Left Arrow for next photo.`
        );
      } else if (pos < STACK_POSES.length) {
        card.setAttribute('aria-label', `Open ${memory.caption || 'memory photo'}`);
      } else {
        card.classList.add('is-hidden-layer');
        card.tabIndex = -1;
        card.setAttribute('aria-hidden', 'true');
      }

      const frame = document.createElement('div');
      frame.className = 'polaroid-frame';

      const media = document.createElement('div');
      media.className = 'polaroid-media';
      media.appendChild(buildMediaElement(memory, originalIdx));

      const caption = document.createElement('p');
      caption.className = 'polaroid-caption';
      caption.textContent = memory.caption || `Photo ${originalIdx} — add your caption`;

      frame.append(media, caption);
      card.appendChild(frame);

      attachCardInteractions(card, memory.id, pos === 0);
      dom.polaroidStack.appendChild(card);
    });

    if (focusTop) {
      const topCard = dom.polaroidStack.querySelector('.polaroid-card.is-top');
      if (topCard) topCard.focus();
    }
  }

  function attachCardInteractions(card, memoryId, isTop) {
    let pointerActive = false;
    let pointerId = null;
    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let lastDx = 0;
    let committedHorizontal = false;
    let suppressNextClick = false;
    let suppressTimer = 0;

    function clearDragVisuals() {
      card.classList.remove('is-dragging');
      card.style.removeProperty('--card-x');
      card.style.removeProperty('--card-y');
      card.style.removeProperty('--card-rot');
      const poseRot = Number(card.dataset.poseRot || 0);
      card.style.setProperty('--card-rot', `${poseRot}deg`);
      card.style.setProperty('--card-x', '0px');
      card.style.setProperty('--card-y', '0px');
    }

    if (isTop) {
      card.addEventListener('pointerdown', (e) => {
        if (uiState.isCycling || uiState.isModalTransitioning || dom.memoryDialog.open) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        pointerActive = true;
        pointerId = e.pointerId;
        startX = e.clientX;
        startY = e.clientY;
        startTime = performance.now();
        lastDx = 0;
        committedHorizontal = false;
      });

      card.addEventListener('pointermove', (e) => {
        if (!pointerActive || e.pointerId !== pointerId) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;

        if (!committedHorizontal) {
          // Let vertical scrolling proceed naturally
          if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
            pointerActive = false;
            return;
          }
          if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
            committedHorizontal = true;
            card.classList.add('is-dragging');
            try {
              card.setPointerCapture(e.pointerId);
            } catch {
              // Synthetic events may lack active pointer capture support
            }
          } else {
            return;
          }
        }

        lastDx = dx;
        const visualDx = dx < 0 ? dx : dx * 0.16;
        const baseRot = Number(card.dataset.poseRot || 0);
        const tilt = Math.max(-14, Math.min(4, visualDx * 0.045));
        card.style.setProperty('--card-x', `${visualDx}px`);
        card.style.setProperty('--card-rot', `${baseRot + tilt}deg`);
      });

      const finishPointer = (e) => {
        if (!pointerActive || e.pointerId !== pointerId) return;
        pointerActive = false;
        const dx = committedHorizontal ? lastDx : e.clientX - startX;
        const dt = Math.max(performance.now() - startTime, 1);
        const vx = dx / dt;
        const totalDist = Math.hypot(e.clientX - startX, e.clientY - startY);

        if (committedHorizontal || totalDist >= 10) {
          suppressNextClick = true;
          clearTimeout(suppressTimer);
          suppressTimer = window.setTimeout(() => {
            suppressNextClick = false;
          }, 400);
        }

        const shouldCycle =
          committedHorizontal &&
          uiState.stackOrder.length > 1 &&
          (dx < -65 || (vx < -0.42 && dx < -30));

        committedHorizontal = false;
        if (shouldCycle) {
          cycleStack({ focusTop: false, fromSwipe: true });
        } else {
          clearDragVisuals();
        }
      };

      card.addEventListener('pointerup', finishPointer);
      card.addEventListener('pointercancel', () => {
        if (!pointerActive) return;
        pointerActive = false;
        committedHorizontal = false;
        clearDragVisuals();
      });

      card.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          cycleStack({ focusTop: true });
        }
      });
    }

    card.addEventListener('click', (e) => {
      if (suppressNextClick) {
        e.preventDefault();
        e.stopPropagation();
        suppressNextClick = false;
        return;
      }
      if (uiState.isCycling || uiState.isModalTransitioning || dom.memoryDialog.open) return;
      openMemoryModal(memoryId, card);
    });
  }

  function cycleStack({ focusTop = false } = {}) {
    if (uiState.isCycling || uiState.isModalTransitioning || dom.memoryDialog.open) return;
    if (uiState.stackOrder.length <= 1) return;

    const topCard = dom.polaroidStack.querySelector('.polaroid-card.is-top');
    uiState.isCycling = true;

    const commitCycle = () => {
      const first = uiState.stackOrder.shift();
      uiState.stackOrder.push(first);
      renderStack({ focusTop });
      uiState.isCycling = false;
    };

    if (!topCard || isMotionReduced()) {
      commitCycle();
      return;
    }

    topCard.classList.remove('is-dragging');
    topCard.classList.add('is-cycling-out');
    topCard.style.setProperty('--card-x', '-115%');
    topCard.style.setProperty('--card-y', '24px');
    topCard.style.setProperty('--card-rot', '-14deg');

    window.setTimeout(commitCycle, 340);
  }

  function populateMemoryModal(memory) {
    const idx = contentState.memories.findIndex((m) => m.id === memory.id) + 1;

    dom.modalMedia.textContent = '';
    dom.modalMedia.appendChild(buildMediaElement(memory, idx));

    const captionText = memory.caption || `Photo ${idx} — add your caption`;
    dom.modalPolaroidCaption.textContent = captionText;
    dom.modalTitle.textContent = captionText;
    dom.modalBackCaption.textContent = captionText;

    // Optional label: hide completely when empty
    const labelText = (memory.label || '').trim();
    if (labelText) {
      dom.modalLabel.textContent = labelText;
      dom.modalLabel.hidden = false;
    } else {
      dom.modalLabel.textContent = '';
      dom.modalLabel.hidden = true;
    }

    // Optional date: never fabricate a date; show clearly marked placeholder when missing
    const formattedDate = formatDisplayDate(memory.date);
    if (formattedDate) {
      dom.modalDate.textContent = formattedDate;
      dom.modalDate.classList.remove('is-empty');
      dom.modalBackDate.textContent = formattedDate;
    } else {
      dom.modalDate.textContent = 'DATE NOT SET';
      dom.modalDate.classList.add('is-empty');
      dom.modalBackDate.textContent = 'DATE NOT SET';
    }

    const memoryText = memory.memory || '';
    const isCustomMemory =
      memoryText.trim().length > 0 && memoryText !== DEFAULT_MEMORY_PLACEHOLDER;

    const displayedMemory = memoryText.trim().length > 0
      ? memoryText
      : DEFAULT_MEMORY_PLACEHOLDER;

    dom.modalMemory.textContent = displayedMemory;
    dom.modalBackMemory.textContent = displayedMemory;
    dom.editMemoryBtn.textContent = isCustomMemory ? 'Edit this memory' : 'Write this memory';

    dom.memoryFrontBtn.hidden = uiState.stackOrder[0] === memory.id;
    dom.memoryRemoveBtn.hidden = contentState.memories.length <= 1;
  }

  function setFlippedState(flipped) {
    uiState.isFlipped = Boolean(flipped);
    dom.modalPolaroid.classList.toggle('is-flipped', uiState.isFlipped);
    dom.modalPolaroid.setAttribute('aria-pressed', String(uiState.isFlipped));
    if (uiState.isFlipped) {
      dom.modalFaceFront.setAttribute('aria-hidden', 'true');
      dom.modalFaceFront.setAttribute('inert', '');
      dom.modalFaceBack.setAttribute('aria-hidden', 'false');
      dom.modalFaceBack.removeAttribute('inert');
    } else {
      dom.modalFaceBack.setAttribute('aria-hidden', 'true');
      dom.modalFaceBack.setAttribute('inert', '');
      dom.modalFaceFront.setAttribute('aria-hidden', 'false');
      dom.modalFaceFront.removeAttribute('inert');
    }
  }

  function computeFlipTransform(fromRect, toRect, fromRotDeg, toRotDeg) {
    const fromCx = fromRect.left + fromRect.width / 2;
    const fromCy = fromRect.top + fromRect.height / 2;
    const toCx = toRect.left + toRect.width / 2;
    const toCy = toRect.top + toRect.height / 2;
    const dx = fromCx - toCx;
    const dy = fromCy - toCy;
    const sx = toRect.width > 0 ? fromRect.width / toRect.width : 1;
    const sy = toRect.height > 0 ? fromRect.height / toRect.height : 1;
    const s = Math.max(0.25, Math.min(2.5, (sx + sy) / 2));
    return `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${s.toFixed(3)}) rotate(${fromRotDeg}deg)`;
  }

  function openMemoryModal(memoryId, sourceCardEl) {
    if (uiState.isModalTransitioning || uiState.isCycling || dom.memoryDialog.open) return;
    const memory = getMemoryById(memoryId);
    if (!memory) return;

    uiState.isModalTransitioning = true;
    uiState.activeMemoryId = memoryId;
    uiState.isEditingMemory = false;

    const sourceRect = sourceCardEl ? sourceCardEl.getBoundingClientRect() : null;
    const sourceRot = sourceCardEl ? Number(sourceCardEl.dataset.poseRot || 0) : 0;

    dom.memoryReadView.hidden = false;
    dom.memoryEditorForm.hidden = true;
    setFlippedState(false);
    populateMemoryModal(memory);

    dom.memoryDialog.classList.remove('is-closing');
    dom.memoryDialog.showModal();

    if (sourceRect && !isMotionReduced() && dom.modalPolaroid.animate) {
      const targetRect = dom.modalPolaroid.getBoundingClientRect();
      const targetRot = window.innerWidth < 800 ? -1 : -1.8;
      const startTransform = computeFlipTransform(sourceRect, targetRect, sourceRot, targetRot);
      const endTransform = `translate3d(0, 0, 0) scale(1) rotate(${targetRot}deg)`;

      dom.memoryDetailsCol.style.opacity = '0';
      dom.memoryDetailsCol.style.transform = 'translateY(12px)';

      const anim = dom.modalPolaroid.animate(
        [{ transform: startTransform }, { transform: endTransform }],
        { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
      dom.memoryDetailsCol.animate(
        [
          { opacity: 0, transform: 'translateY(12px)' },
          { opacity: 1, transform: 'translateY(0)' },
        ],
        { duration: 360, delay: 90, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' }
      );

      anim.onfinish = () => {
        dom.memoryDetailsCol.style.opacity = '';
        dom.memoryDetailsCol.style.transform = '';
        uiState.isModalTransitioning = false;
        dom.memoryCloseBtn.focus();
      };
      anim.oncancel = () => {
        dom.memoryDetailsCol.style.opacity = '';
        dom.memoryDetailsCol.style.transform = '';
        uiState.isModalTransitioning = false;
      };
    } else {
      uiState.isModalTransitioning = false;
      requestAnimationFrame(() => dom.memoryCloseBtn.focus());
    }
  }

  function closeMemoryModal() {
    if (!dom.memoryDialog.open || uiState.isModalTransitioning) return;
    uiState.isModalTransitioning = true;

    const memoryId = uiState.activeMemoryId;
    const targetCard = dom.polaroidStack.querySelector(
      `.polaroid-card[data-memory-id="${CSS.escape(memoryId || '')}"]`
    );

    let closed = false;
    const finalizeClose = () => {
      if (closed) return;
      closed = true;
      dom.modalPolaroid.getAnimations().forEach((a) => a.cancel());
      dom.memoryDetailsCol.getAnimations().forEach((a) => a.cancel());
      dom.memoryDetailsCol.style.opacity = '';
      dom.memoryDetailsCol.style.transform = '';
      dom.memoryDialog.classList.remove('is-closing');
      dom.memoryDialog.close();
      uiState.isEditingMemory = false;
      uiState.isModalTransitioning = false;

      // Restore keyboard focus cleanly to the selected stack card
      const focusTarget =
        (targetCard && !targetCard.classList.contains('is-hidden-layer') ? targetCard : null) ||
        dom.polaroidStack.querySelector('.polaroid-card.is-top');
      if (focusTarget) focusTarget.focus();
    };

    if (isMotionReduced() || !targetCard || !dom.modalPolaroid.animate) {
      finalizeClose();
      return;
    }

    // Ensure card returns cleanly front-side-up
    if (uiState.isFlipped) {
      setFlippedState(false);
    }

    const fromRect = dom.modalPolaroid.getBoundingClientRect();
    const toRect = targetCard.getBoundingClientRect();
    const startRot = window.innerWidth < 800 ? -1 : -1.8;
    const endRot = Number(targetCard.dataset.poseRot || 0);
    const startTransform = `translate3d(0, 0, 0) scale(1) rotate(${startRot}deg)`;
    const endTransform = computeFlipTransform(toRect, fromRect, endRot, startRot);

    dom.memoryDialog.classList.add('is-closing');
    dom.memoryDetailsCol.animate(
      [{ opacity: 1 }, { opacity: 0 }],
      { duration: 180, easing: 'ease', fill: 'forwards' }
    );
    const anim = dom.modalPolaroid.animate(
      [{ transform: startTransform }, { transform: endTransform }],
      { duration: 300, easing: 'cubic-bezier(0.32, 0, 0.2, 1)', fill: 'forwards' }
    );
    anim.onfinish = finalizeClose;
    anim.oncancel = finalizeClose;
    window.setTimeout(finalizeClose, 420);
  }

  function openMemoryEditor() {
    if (contentState.readOnly) return;
    const memory = getMemoryById(uiState.activeMemoryId);
    if (!memory) return;
    uiState.isEditingMemory = true;
    dom.editCaptionInput.value = memory.caption || '';
    dom.editMemoryInput.value = memory.memory === DEFAULT_MEMORY_PLACEHOLDER ? '' : (memory.memory || '');
    dom.editDateInput.value = memory.date || '';
    dom.editLabelInput.value = memory.label || '';
    dom.memoryReadView.hidden = true;
    dom.memoryEditorForm.hidden = false;
    requestAnimationFrame(() => dom.editCaptionInput.focus());
  }

  function closeMemoryEditor() {
    uiState.isEditingMemory = false;
    dom.memoryEditorForm.hidden = true;
    dom.memoryReadView.hidden = false;
    dom.editMemoryBtn.focus();
  }

  function initMemoriesSection() {
    dom.nextCardBtn.addEventListener('click', () => cycleStack({ focusTop: false }));
    dom.memoryCloseBtn.addEventListener('click', closeMemoryModal);

    dom.memoryDialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      if (uiState.isEditingMemory) {
        closeMemoryEditor();
      } else {
        closeMemoryModal();
      }
    });

    dom.memoryDialog.addEventListener('click', (e) => {
      if (e.target === dom.memoryDialog && dom.memoryCard) {
        const rect = dom.memoryCard.getBoundingClientRect();
        const inside =
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom;
        if (!inside) closeMemoryModal();
      }
    });

    // Tap-to-flip on expanded Polaroid
    dom.modalPolaroid.addEventListener('click', () => {
      if (uiState.isModalTransitioning) return;
      setFlippedState(!uiState.isFlipped);
    });
    dom.modalPolaroid.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (!uiState.isModalTransitioning) {
          setFlippedState(!uiState.isFlipped);
        }
      }
    });

    dom.editMemoryBtn.addEventListener('click', openMemoryEditor);
    dom.memoryCancelBtn.addEventListener('click', closeMemoryEditor);
    dom.clearDateBtn.addEventListener('click', () => {
      dom.editDateInput.value = '';
      dom.editDateInput.focus();
    });

    dom.memoryEditorForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const memory = getMemoryById(uiState.activeMemoryId);
      if (!memory) return;

      // Preserve creator's exact wording without altering punctuation/line breaks
      const nextCaption = dom.editCaptionInput.value;
      const nextMemory = dom.editMemoryInput.value;
      const nextDate = dom.editDateInput.value.trim();
      const nextLabel = dom.editLabelInput.value;

      memory.caption = nextCaption.trim().length > 0 ? nextCaption : memory.caption;
      memory.memory = nextMemory.trim().length > 0 ? nextMemory : '';
      memory.date = /^\d{4}-\d{2}-\d{2}$/.test(nextDate) ? nextDate : '';
      memory.label = nextLabel.trim().length > 0 ? nextLabel : '';

      uiState.isDirty = true;
      populateMemoryModal(memory);
      renderStack();
      closeMemoryEditor();
    });

    dom.memoryFrontBtn.addEventListener('click', () => {
      const id = uiState.activeMemoryId;
      const idx = uiState.stackOrder.indexOf(id);
      if (idx > 0) {
        uiState.stackOrder.splice(idx, 1);
        uiState.stackOrder.unshift(id);
        renderStack();
        dom.memoryFrontBtn.hidden = true;
        uiState.isDirty = true;
      }
    });

    dom.memoryRemoveBtn.addEventListener('click', () => {
      if (contentState.memories.length <= 1) return;
      const id = uiState.activeMemoryId;
      contentState.memories = contentState.memories.filter((m) => m.id !== id);
      uiState.stackOrder = uiState.stackOrder.filter((itemId) => itemId !== id);
      uiState.isDirty = true;
      renderStack();
      closeMemoryModal();
    });

    // Photo uploads
    dom.uploadPhotosBtn.addEventListener('click', () => {
      if (contentState.readOnly) return;
      dom.photoFileInput.click();
    });
    dom.photoFileInput.addEventListener('change', handlePhotoUpload);

    // Save exports
    dom.saveVersionBtn.addEventListener('click', () => downloadPersonalizedHtml({ readOnly: false }));
    dom.saveGiftBtn.addEventListener('click', () => downloadPersonalizedHtml({ readOnly: true }));

    renderStack();
  }

  // ==========================================================================
  // Photo Upload Pipeline (validation + readability check + smart compression)
  // ==========================================================================
  function inferMimeType(file) {
    if (ALLOWED_TYPES.has(file.type)) return file.type;
    const ext = (file.name || '').split('.').pop().toLowerCase();
    return EXT_TO_MIME[ext] || '';
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Could not read file'));
      reader.readAsDataURL(file);
    });
  }

  function verifyAndOptimizeImage(file, mime) {
    return new Promise((resolve, reject) => {
      const objUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = async () => {
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        if (!w || !h) {
          URL.revokeObjectURL(objUrl);
          reject(new Error('Image has zero dimensions'));
          return;
        }
        try {
          // Keep animated GIFs raw so frames are preserved.
          if (mime === 'image/gif') {
            URL.revokeObjectURL(objUrl);
            const raw = await fileToDataUrl(file);
            resolve(raw);
            return;
          }

          // Keep small PNGs untouched so transparency and crispness remain intact.
          if (mime === 'image/png' && w <= MAX_IMAGE_EDGE && h <= MAX_IMAGE_EDGE && file.size <= 600 * 1024) {
            URL.revokeObjectURL(objUrl);
            const raw = await fileToDataUrl(file);
            resolve(raw);
            return;
          }

          const longest = Math.max(w, h);
          const scale = longest > MAX_IMAGE_EDGE ? MAX_IMAGE_EDGE / longest : 1;
          const targetW = Math.max(1, Math.round(w * scale));
          const targetH = Math.max(1, Math.round(h * scale));

          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, targetW, targetH);

          let outMime = 'image/jpeg';
          if (mime === 'image/png') outMime = 'image/png';
          else if (mime === 'image/webp') outMime = 'image/webp';

          const dataUrl = outMime === 'image/png'
            ? canvas.toDataURL('image/png')
            : canvas.toDataURL(outMime, 0.86);

          URL.revokeObjectURL(objUrl);
          resolve(dataUrl);
        } catch (err) {
          URL.revokeObjectURL(objUrl);
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        reject(new Error('Unreadable or corrupted image'));
      };
      img.src = objUrl;
    });
  }

  function captionFromFilename(filename, fallbackIndex) {
    const base = (filename || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    return base || `Memory ${fallbackIndex}`;
  }

  async function handlePhotoUpload(e) {
    const rawFiles = Array.from(e.target.files || []);
    dom.photoFileInput.value = '';
    if (rawFiles.length === 0) return;

    const excessCount = Math.max(0, rawFiles.length - MAX_BATCH_FILES);
    const batch = rawFiles.slice(0, MAX_BATCH_FILES);

    dom.uploadStatus.textContent = `Checking ${batch.length} photo${batch.length === 1 ? '' : 's'}…`;

    const accepted = [];
    const skipped = [];

    for (const file of batch) {
      const mime = inferMimeType(file);
      if (!mime) {
        skipped.push(`${file.name} (unsupported format)`);
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        skipped.push(`${file.name} (over 10 MB)`);
        continue;
      }
      try {
        const src = await verifyAndOptimizeImage(file, mime);
        accepted.push({
          id: `photo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          isPlaceholder: false,
          src,
          caption: captionFromFilename(file.name, accepted.length + 1),
          memory: '',
          date: '',
          label: '',
        });
      } catch {
        skipped.push(`${file.name} (could not decode)`);
      }
    }

    if (accepted.length > 0) {
      const hasOnlyPlaceholders = contentState.memories.every(
        (m) => m.isPlaceholder && !m.src
      );
      if (hasOnlyPlaceholders) {
        // First real upload replaces initial placeholder cards
        contentState.memories = accepted;
        uiState.stackOrder = accepted.map((m) => m.id);
      } else {
        // Subsequent uploads append to the collection
        contentState.memories.push(...accepted);
        uiState.stackOrder.push(...accepted.map((m) => m.id));
      }
      uiState.isDirty = true;
      renderStack();
    }

    const parts = [];
    if (accepted.length > 0) {
      parts.push(`Added ${accepted.length} photo${accepted.length === 1 ? '' : 's'}.`);
    }
    if (excessCount > 0) {
      parts.push(`Skipped ${excessCount} extra file${excessCount === 1 ? '' : 's'} (max ${MAX_BATCH_FILES} per batch).`);
    }
    if (skipped.length > 0) {
      const preview = skipped.slice(0, 3).join(', ');
      const more = skipped.length > 3 ? ` and ${skipped.length - 3} more` : '';
      parts.push(`Skipped ${skipped.length}: ${preview}${more}.`);
    }
    if (parts.length === 0) {
      parts.push('No photos were added.');
    } else if (accepted.length > 0) {
      parts.push('Click “Save your version” to keep everything in one HTML file.');
    }
    dom.uploadStatus.textContent = parts.join(' ');
  }

  // ==========================================================================
  // Standalone Self-Contained HTML Exporter
  // ==========================================================================
  function serializeJsonForScriptTag(obj) {
    return JSON.stringify(obj, null, 2)
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  }

  function buildExportHtml({ readOnly = false } = {}) {
    const payload = {
      version: 1,
      readOnly: Boolean(readOnly),
      message: contentState.message,
      memories: getOrderedMemories().map((m) => ({
        id: m.id,
        isPlaceholder: Boolean(m.isPlaceholder && !m.src),
        src: m.src || '',
        caption: m.caption || '',
        memory: m.memory || '',
        date: m.date || '',
        label: m.label || '',
      })),
    };

    const safeJson = serializeJsonForScriptTag(payload);
    const pattern = /(<script\b[^>]*id=["']wrapped-data["'][^>]*>)([\s\S]*?)(<\/script>)/i;
    if (!pattern.test(INITIAL_SHELL_HTML)) {
      throw new Error('Could not locate embedded wrapped-data container.');
    }

    // Callback replacer avoids interpreting `$` tokens inside creator messages.
    return INITIAL_SHELL_HTML.replace(pattern, (_m, openTag, _oldJson, closeTag) => {
      return `${openTag}\n${safeJson}\n  ${closeTag}`;
    });
  }

  function downloadPersonalizedHtml({ readOnly = false } = {}) {
    try {
      const html = buildExportHtml({ readOnly });
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = readOnly ? 'our-little-wrapped-gift.html' : 'our-little-wrapped.html';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);

      if (!readOnly) {
        uiState.isDirty = false;
        dom.uploadStatus.textContent = 'Downloaded our-little-wrapped.html — reopens fresh at the welcome page.';
      } else {
        dom.uploadStatus.textContent = 'Downloaded our-little-wrapped-gift.html (read-only copy without edit buttons).';
      }
    } catch {
      dom.uploadStatus.textContent = 'Could not generate the downloadable HTML file. Please try again.';
    }
  }

  // Expose minimal read-only inspection hook for automated verification
  window.__CALM_DEBUG__ = {
    getState: () => ({
      activeSection: uiState.activeSection,
      gatePassed: uiState.gatePassed,
      envelopeOpen: uiState.envelopeOpen,
      isFlipped: uiState.isFlipped,
      stackOrder: [...uiState.stackOrder],
      readOnly: contentState.readOnly,
      memoryCount: contentState.memories.length,
    }),
  };

  // ==========================================================================
  // Boot
  // ==========================================================================
  function init() {
    if (contentState.readOnly) {
      document.body.classList.add('is-read-only');
    }

    window.CalmArtwork.renderAmbientLayer(dom.ambientLayer);
    applyMotionPreference();
    initPointerParallax();

    dom.motionToggle.addEventListener('click', () => {
      uiState.motionPaused = !uiState.motionPaused;
      applyMotionPreference();
    });

    if (systemReducedMotion.addEventListener) {
      systemReducedMotion.addEventListener('change', (e) => {
        uiState.motionPaused = e.matches;
        applyMotionPreference();
      });
    }

    dom.navLinks.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.nav;
        if (target === 'welcome') {
          showSection('welcome');
        } else if (target === 'message' || target === 'memories') {
          showSection(target);
        }
      });
    });

    initPrepModal();
    initMessageSection();
    initMemoriesSection();

    window.addEventListener('beforeunload', (e) => {
      if (uiState.isDirty && !contentState.readOnly) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  init();
})();
